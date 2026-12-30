import { useCallback, useEffect, useRef, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  startAfter,
  where,
  writeBatch,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { X } from 'lucide-react';
import { CallsView } from './components/CallsView';
import { ChatView } from './components/ChatView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { JobsView } from './components/JobsView';
import { LaunchSplash } from './components/LaunchSplash';
import { OfflineIndicator } from './components/OfflineIndicator';
import { ProfileView } from './components/ProfileView';
import { ShareModal } from './components/ShareModal';
import { Sidebar } from './components/Sidebar';
import { WatchView } from './components/WatchView';
import { AuthProvider, useAuth } from './context/AuthContext';
import {
  clampString,
  db,
  formatFriendlyError,
  handleFirestoreError,
  isMissingIndexError,
  LIMITS,
  OperationType,
} from './lib/firebase';
import {
  TabId,
  type CallMode,
  type CallSession,
  type Conversation,
  type Friendship,
  type Profile,
  type SharePayload,
} from './types/app';

const PROFILES_PAGE_SIZE = 20;

function HarborWorkspace() {
  const { user, profile, authReady, authBusy, authError, signInWithGoogle, clearAuthError } =
    useAuth();
  const [activeTab, setActiveTab] = useState<TabId>(TabId.JOBS);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [profilesLoaded, setProfilesLoaded] = useState(false);
  const [loadingProfiles, setLoadingProfiles] = useState(false);
  const [hasMoreProfiles, setHasMoreProfiles] = useState(false);
  const profilesCursorRef = useRef<QueryDocumentSnapshot | null>(null);

  const [friendships, setFriendships] = useState<Friendship[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [incomingCalls, setIncomingCalls] = useState<CallSession[]>([]);

  const [activeConversationId, setActiveConversationId] = useState<string>('community-lounge');
  const [sharePayload, setSharePayload] = useState<SharePayload | null>(null);
  const [callLaunchTarget, setCallLaunchTarget] = useState<{
    friend: Profile | null;
    mode: CallMode;
    roomCode?: string;
  } | null>(null);
  const [focusJobId, setFocusJobId] = useState<string | null>(null);
  const [focusVideoId, setFocusVideoId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [showSplash, setShowSplash] = useState(true);
  const loungeExistsRef = useRef(false);

  const handleSplashComplete = useCallback(() => {
    setShowSplash(false);
  }, []);

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => {
      setToast((prev) => (prev === message ? null : prev));
    }, 3200);
  }, []);

  // Reset per-user cached state on sign-out or account change
  useEffect(() => {
    setProfiles([]);
    setProfilesLoaded(false);
    setHasMoreProfiles(false);
    profilesCursorRef.current = null;
    loungeExistsRef.current = false;
    setFriendships([]);
    setConversations([]);
    setIncomingCalls([]);
  }, [user?.uid]);

  // Paginated, on-demand public directory loader (only fetches when Chat or Calls is opened)
  const loadProfiles = useCallback(
    async (reset = false) => {
      if (!authReady || !user) return;
      setLoadingProfiles(true);
      try {
        const cursor = reset ? null : profilesCursorRef.current;
        const q = cursor
          ? query(
              collection(db, 'profiles'),
              where('visibility', '==', 'public'),
              startAfter(cursor),
              limit(PROFILES_PAGE_SIZE)
            )
          : query(
              collection(db, 'profiles'),
              where('visibility', '==', 'public'),
              limit(PROFILES_PAGE_SIZE)
            );
        const snap = await getDocs(q);
        const page = snap.docs.map((d) => d.data() as Profile);
        profilesCursorRef.current =
          snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
        setHasMoreProfiles(snap.docs.length === PROFILES_PAGE_SIZE);
        setProfiles((prev) => {
          if (reset) return page;
          const existing = new Set(prev.map((p) => p.uid));
          return [...prev, ...page.filter((p) => !existing.has(p.uid))];
        });
        setProfilesLoaded(true);
      } catch {
        // Keep existing directory state on transient failures
      } finally {
        setLoadingProfiles(false);
      }
    },
    [authReady, user]
  );

  // Trigger initial directory load only when the user visits Chat or Calls
  useEffect(() => {
    if (!authReady || !user || profilesLoaded || loadingProfiles) return;
    if (activeTab === TabId.CHAT || activeTab === TabId.CALLS) {
      void loadProfiles(true);
    }
  }, [activeTab, authReady, loadProfiles, loadingProfiles, profilesLoaded, user]);

  // Lightweight live listener strictly for this user's pending/accepted friendships (for sidebar badge)
  useEffect(() => {
    if (!authReady || !user) return;
    const unsubFriends = onSnapshot(
      query(
        collection(db, 'friendships'),
        where('participantIds', 'array-contains', user.uid),
        limit(30)
      ),
      (snap) => {
        setFriendships(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Friendship, 'id'>) }))
        );
      },
      () => {}
    );
    return unsubFriends;
  }, [authReady, user]);

  // Subscribe to user's conversations only when Chat tab or Share modal is open
  useEffect(() => {
    if (!authReady || !user) return;
    if (activeTab !== TabId.CHAT && !sharePayload) return;

    const unsubConvs = onSnapshot(
      query(
        collection(db, 'conversations'),
        where('participantIds', 'array-contains', user.uid),
        limit(30)
      ),
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<Conversation, 'id'>),
        }));
        if (list.some((c) => c.id === 'community-lounge')) {
          loungeExistsRef.current = true;
        }
        setConversations(list);
      },
      () => {}
    );
    return unsubConvs;
  }, [activeTab, authReady, sharePayload, user]);

  // Narrowed listener strictly for incoming ringing calls addressed to this user
  useEffect(() => {
    if (!authReady || !user) return;
    let activeUnsub: (() => void) | null = null;
    let cancelled = false;

    const attachFallback = () => {
      if (cancelled) return;
      activeUnsub = onSnapshot(
        query(
          collection(db, 'calls'),
          where('participantIds', 'array-contains', user.uid),
          limit(15)
        ),
        (snap) => {
          setIncomingCalls(
            snap.docs
              .map((d) => ({ id: d.id, ...(d.data() as Omit<CallSession, 'id'>) }))
              .filter((c) => c.status === 'ringing' && c.calleeId === user.uid)
          );
        },
        () => {}
      );
    };

    activeUnsub = onSnapshot(
      query(
        collection(db, 'calls'),
        where('calleeId', '==', user.uid),
        where('status', '==', 'ringing'),
        limit(10)
      ),
      (snap) => {
        setIncomingCalls(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<CallSession, 'id'>) }))
        );
      },
      (err) => {
        if (isMissingIndexError(err)) {
          attachFallback();
        }
      }
    );

    return () => {
      cancelled = true;
      if (activeUnsub) activeUnsub();
    };
  }, [authReady, user]);

  const pendingRequestsCount = user
    ? friendships.filter((f) => f.status === 'pending' && f.recipientId === user.uid).length
    : 0;

  const handleConfirmShare = async (
    conversationId: string,
    note: string,
    payload: SharePayload
  ) => {
    if (!user) {
      void signInWithGoogle();
      return;
    }
    const senderName = clampString(
      profile?.displayName || user.displayName || 'vidjob Member',
      LIMITS.displayName
    );
    const cleanText = clampString(note, LIMITS.messageText);
    const lastText = clampString(cleanText, LIMITS.lastMessageText);

    try {
      const convRef = doc(db, 'conversations', conversationId);
      const msgRef = doc(collection(db, 'conversations', conversationId, 'messages'));
      const batch = writeBatch(db);

      if (conversationId === 'community-lounge' && !loungeExistsRef.current) {
        const snap = await getDoc(convRef);
        if (!snap.exists()) {
          batch.set(convRef, {
            title: 'Community Lounge',
            kind: 'lounge',
            participantIds: [user.uid],
            lastMessageText: lastText,
            lastMessageSender: senderName,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.update(convRef, {
            lastMessageText: lastText,
            lastMessageSender: senderName,
            updatedAt: serverTimestamp(),
          });
        }
        loungeExistsRef.current = true;
      } else {
        batch.update(convRef, {
          lastMessageText: lastText,
          lastMessageSender: senderName,
          updatedAt: serverTimestamp(),
        });
      }

      batch.set(msgRef, {
        conversationId,
        senderId: user.uid,
        senderName,
        text: cleanText,
        shareType: payload.shareType,
        shareRefId: clampString(payload.shareRefId, LIMITS.id),
        shareTitle: clampString(payload.shareTitle, LIMITS.shareTitle),
        shareSubtitle: clampString(payload.shareSubtitle, LIMITS.shareSubtitle),
        createdAt: serverTimestamp(),
      });

      await batch.commit();
      setActiveConversationId(conversationId);
      showToast(`Shared ${payload.shareType} to chat.`);
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.WRITE, `conversations/${conversationId}`);
      } catch (wrapped) {
        throw new Error(formatFriendlyError(wrapped));
      }
    }
  };

  const handleStartCall = (friend: Profile, mode: CallMode) => {
    setCallLaunchTarget({ friend, mode });
    setActiveTab(TabId.CALLS);
  };

  const handleJoinSharedCall = (roomCode: string) => {
    setCallLaunchTarget({ friend: null, mode: 'video', roomCode });
    setActiveTab(TabId.CALLS);
  };

  const handleOpenSharedJob = (jobId: string) => {
    setFocusJobId(jobId);
    setActiveTab(TabId.JOBS);
  };

  const handleOpenSharedVideo = (videoId: string) => {
    setFocusVideoId(videoId);
    setActiveTab(TabId.WATCH);
  };

  const handleRequireAuth = () => {
    void signInWithGoogle();
  };

  return (
    <div className="flex min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        user={user}
        profile={profile}
        authBusy={authBusy}
        onSignIn={handleRequireAuth}
        pendingRequestsCount={pendingRequestsCount}
        incomingCallsCount={incomingCalls.length}
      />

      <div
        className={`flex min-w-0 flex-1 flex-col ${
          activeTab === TabId.WATCH
            ? 'h-screen overflow-hidden pb-14 lg:pb-0'
            : activeTab === TabId.CHAT
              ? 'h-screen overflow-hidden pb-14 lg:pb-0'
              : 'min-h-screen pb-14 lg:pb-0'
        }`}
      >
        <main
          className={
            activeTab === TabId.WATCH
              ? 'relative flex-1 w-full overflow-hidden bg-black'
              : activeTab === TabId.CHAT
                ? 'flex flex-1 flex-col w-full overflow-hidden p-2 sm:p-3 lg:p-4'
                : activeTab === TabId.CALLS
                  ? 'mx-auto w-full max-w-[1520px] flex-1 p-2 sm:p-4 lg:p-5 space-y-5'
                  : 'mx-auto w-full max-w-[1320px] flex-1 p-4 sm:p-6 lg:p-8 space-y-5'
          }
        >
          {authError && (
            <div className="flex items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700">
              <span>{authError}</span>
              <button
                type="button"
                onClick={clearAuthError}
                aria-label="Dismiss authentication message"
                className="text-red-500 hover:text-red-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {incomingCalls.length > 0 && activeTab !== TabId.CALLS && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-blue-200 bg-blue-50 px-4 py-3">
              <p className="text-sm font-medium text-blue-900">
                Incoming {incomingCalls[0].mode} call from {incomingCalls[0].callerName}
              </p>
              <button
                type="button"
                onClick={() => handleJoinSharedCall(incomingCalls[0].roomCode)}
                className="rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap"
              >
                Answer call
              </button>
            </div>
          )}

          {activeTab === TabId.WATCH && (
            <WatchView
              onShare={(payload) => setSharePayload(payload)}
              onRequireAuth={handleRequireAuth}
              focusVideoId={focusVideoId}
            />
          )}

          {activeTab === TabId.CHAT && (
            <ChatView
              profiles={profiles}
              friendships={friendships}
              conversations={conversations}
              activeConversationId={activeConversationId}
              onSelectConversation={setActiveConversationId}
              onStartCall={handleStartCall}
              onOpenSharedJob={handleOpenSharedJob}
              onOpenSharedVideo={handleOpenSharedVideo}
              onJoinSharedCall={handleJoinSharedCall}
              onRequireAuth={handleRequireAuth}
              hasMoreProfiles={hasMoreProfiles}
              loadingProfiles={loadingProfiles}
              onLoadMoreProfiles={() => void loadProfiles(false)}
              onRefreshProfiles={() => void loadProfiles(true)}
            />
          )}

          {activeTab === TabId.CALLS && (
            <CallsView
              profiles={profiles}
              incomingCalls={incomingCalls}
              launchTarget={callLaunchTarget}
              onClearLaunchTarget={() => setCallLaunchTarget(null)}
              onShare={(payload) => setSharePayload(payload)}
              onRequireAuth={handleRequireAuth}
              hasMoreProfiles={hasMoreProfiles}
              loadingProfiles={loadingProfiles}
              onLoadMoreProfiles={() => void loadProfiles(false)}
            />
          )}

          {activeTab === TabId.JOBS && (
            <JobsView
              onShare={(payload) => setSharePayload(payload)}
              onRequireAuth={handleRequireAuth}
              focusJobId={focusJobId}
            />
          )}

          {activeTab === TabId.PROFILE && <ProfileView />}
        </main>
      </div>

      {sharePayload && (
        <ShareModal
          payload={sharePayload}
          conversations={conversations}
          onClose={() => setSharePayload(null)}
          onConfirm={handleConfirmShare}
        />
      )}

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 right-4 z-50 rounded-lg border border-slate-200 bg-slate-900 px-4 py-2.5 text-xs font-medium text-white shadow-sm lg:bottom-6 lg:right-6"
        >
          {toast}
        </div>
      )}

      <OfflineIndicator />

      {showSplash && <LaunchSplash onComplete={handleSplashComplete} />}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <HarborWorkspace />
      </AuthProvider>
    </ErrorBoundary>
  );
}
