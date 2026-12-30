import { useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  writeBatch,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import {
  ArrowRight,
  Briefcase,
  Check,
  MessageSquare,
  Phone,
  PlaySquare,
  Plus,
  Search,
  Send,
  UserPlus,
  Users,
  Video,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  clampString,
  db,
  formatFriendlyError,
  handleFirestoreError,
  LIMITS,
  OperationType,
  pairId,
} from '../lib/firebase';
import type {
  CallMode,
  ChatMessage,
  Conversation,
  Friendship,
  Profile,
} from '../types/app';

interface ChatViewProps {
  profiles: Profile[];
  friendships: Friendship[];
  conversations: Conversation[];
  activeConversationId: string;
  onSelectConversation: (id: string) => void;
  onStartCall: (friend: Profile, mode: CallMode) => void;
  onOpenSharedJob: (jobId: string) => void;
  onOpenSharedVideo: (videoId: string) => void;
  onJoinSharedCall: (roomCode: string) => void;
  onRequireAuth: () => void;
  hasMoreProfiles?: boolean;
  loadingProfiles?: boolean;
  onLoadMoreProfiles?: () => void;
  onRefreshProfiles?: () => void;
}

const MESSAGES_PAGE_SIZE = 30;

export function ChatView({
  profiles,
  friendships,
  conversations,
  activeConversationId,
  onSelectConversation,
  onStartCall,
  onOpenSharedJob,
  onOpenSharedVideo,
  onJoinSharedCall,
  onRequireAuth,
  hasMoreProfiles = false,
  loadingProfiles = false,
  onLoadMoreProfiles,
  onRefreshProfiles,
}: ChatViewProps) {
  const { user, profile, authReady } = useAuth();
  const [sidebarMode, setSidebarMode] = useState<'chats' | 'friends'>('chats');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [olderMessages, setOlderMessages] = useState<ChatMessage[]>([]);
  const [hasMoreMessages, setHasMoreMessages] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyUid, setBusyUid] = useState<string | null>(null);
  const [failedAvatars, setFailedAvatars] = useState<Set<string>>(new Set());
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [groupMemberQuery, setGroupMemberQuery] = useState('');
  const [selectedGroupUids, setSelectedGroupUids] = useState<string[]>([]);
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [groupError, setGroupError] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const oldestDocRef = useRef<QueryDocumentSnapshot | null>(null);
  const loungeExistsRef = useRef(false);
  const shouldScrollToBottomRef = useRef(true);

  // Subscribe to newest page of messages for the active conversation (reversed for display)
  useEffect(() => {
    setOlderMessages([]);
    setHasMoreMessages(false);
    oldestDocRef.current = null;
    shouldScrollToBottomRef.current = true;

    if (!authReady || !user || !activeConversationId) {
      setMessages([]);
      return;
    }
    const path = `conversations/${activeConversationId}/messages`;
    const q = query(
      collection(db, path),
      orderBy('createdAt', 'desc'),
      limit(MESSAGES_PAGE_SIZE)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        if (activeConversationId === 'community-lounge' && snap.docs.length > 0) {
          loungeExistsRef.current = true;
        }
        const docsDesc = snap.docs;
        if (olderMessages.length === 0) {
          oldestDocRef.current = docsDesc.length > 0 ? docsDesc[docsDesc.length - 1] : null;
          setHasMoreMessages(docsDesc.length === MESSAGES_PAGE_SIZE);
        }
        const listAsc = [...docsDesc]
          .reverse()
          .map((d) => ({ id: d.id, ...(d.data() as Omit<ChatMessage, 'id'>) }));
        setMessages(listAsc);
      },
      (err) => {
        // Silently treat uncreated lounge as empty until first message creates it
        if (activeConversationId === 'community-lounge') {
          setMessages([]);
          return;
        }
        try {
          handleFirestoreError(err, OperationType.LIST, path);
        } catch (wrapped) {
          setError(formatFriendlyError(wrapped));
        }
      }
    );
    return unsub;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeConversationId, authReady, user]);

  const handleLoadEarlierMessages = async () => {
    if (!user || !activeConversationId || !oldestDocRef.current || loadingOlder) return;
    setLoadingOlder(true);
    shouldScrollToBottomRef.current = false;
    try {
      const path = `conversations/${activeConversationId}/messages`;
      const snap = await getDocs(
        query(
          collection(db, path),
          orderBy('createdAt', 'desc'),
          startAfter(oldestDocRef.current),
          limit(MESSAGES_PAGE_SIZE)
        )
      );
      const docsDesc = snap.docs;
      oldestDocRef.current = docsDesc.length > 0 ? docsDesc[docsDesc.length - 1] : null;
      setHasMoreMessages(docsDesc.length === MESSAGES_PAGE_SIZE);
      const olderAsc = [...docsDesc]
        .reverse()
        .map((d) => ({ id: d.id, ...(d.data() as Omit<ChatMessage, 'id'>) }));
      setOlderMessages((prev) => {
        const seen = new Set(prev.map((m) => m.id));
        return [...olderAsc.filter((m) => !seen.has(m.id)), ...prev];
      });
    } catch {
      setError('Could not load earlier messages.');
    } finally {
      setLoadingOlder(false);
    }
  };

  const displayedMessages = useMemo(() => {
    if (olderMessages.length === 0) return messages;
    const liveIds = new Set(messages.map((m) => m.id));
    return [...olderMessages.filter((m) => !liveIds.has(m.id)), ...messages];
  }, [messages, olderMessages]);

  useEffect(() => {
    if (shouldScrollToBottomRef.current) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length]);

  const otherProfiles = useMemo(
    () => profiles.filter((p) => p.uid !== user?.uid),
    [profiles, user?.uid]
  );

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredFriends = useMemo(() => {
    if (!normalizedQuery) return otherProfiles;
    return otherProfiles.filter((member) =>
      `${member.displayName} ${member.location || ''} ${member.headline || ''} ${member.availability}`
        .toLowerCase()
        .includes(normalizedQuery)
    );
  }, [normalizedQuery, otherProfiles]);

  const threadConversations = useMemo(
    () => conversations.filter((c) => c.id !== 'community-lounge'),
    [conversations]
  );

  const hasGroupConversation = useMemo(
    () => threadConversations.some((c) => c.kind === 'group'),
    [threadConversations]
  );

  const filteredConversations = useMemo(() => {
    if (!normalizedQuery) return threadConversations;
    return threadConversations.filter((conv) => {
      if (conv.kind === 'group') {
        const memberNames = conv.participantIds
          .map((id) => profiles.find((p) => p.uid === id)?.displayName || '')
          .join(' ');
        const haystack = `${conv.title} group ${memberNames} ${conv.lastMessageText || ''}`.toLowerCase();
        return haystack.includes(normalizedQuery);
      }
      const otherId = conv.participantIds.find((id) => id !== user?.uid);
      const other = profiles.find((p) => p.uid === otherId);
      const haystack = `${other?.displayName || ''} ${conv.title} ${conv.lastMessageText || ''}`.toLowerCase();
      return haystack.includes(normalizedQuery);
    });
  }, [normalizedQuery, profiles, threadConversations, user?.uid]);

  const filteredGroupCandidates = useMemo(() => {
    const q = groupMemberQuery.trim().toLowerCase();
    if (!q) return otherProfiles;
    return otherProfiles.filter((member) =>
      `${member.displayName} ${member.location || ''} ${member.headline || ''}`
        .toLowerCase()
        .includes(q)
    );
  }, [groupMemberQuery, otherProfiles]);

  const showLounge =
    !normalizedQuery || 'community lounge'.includes(normalizedQuery);

  const friendshipMap = useMemo(() => {
    const map = new Map<string, Friendship>();
    if (!user) return map;
    for (const f of friendships) {
      const otherId = f.requesterId === user.uid ? f.recipientId : f.requesterId;
      map.set(otherId, f);
    }
    return map;
  }, [friendships, user]);

  const activeConversation = useMemo(() => {
    if (activeConversationId === 'community-lounge') {
      return (
        conversations.find((c) => c.id === 'community-lounge') || {
          id: 'community-lounge',
          title: 'Community Lounge',
          kind: 'lounge' as const,
          participantIds: [],
          lastMessageText: 'Say hello to everyone on vidjob.',
          lastMessageSender: '',
        }
      );
    }
    return conversations.find((c) => c.id === activeConversationId) || null;
  }, [activeConversationId, conversations]);

  const activeDirectFriend = useMemo(() => {
    if (!user || !activeConversation || activeConversation.kind !== 'direct') return null;
    const friendUid = activeConversation.participantIds.find((id) => id !== user.uid);
    return profiles.find((p) => p.uid === friendUid) || null;
  }, [activeConversation, profiles, user]);

  const activeGroupSubtitle = useMemo(() => {
    if (!user || !activeConversation || activeConversation.kind !== 'group') return null;
    const count = activeConversation.participantIds.length;
    const names = activeConversation.participantIds
      .map((id) => (id === user.uid ? 'You' : profiles.find((p) => p.uid === id)?.displayName))
      .filter((name): name is string => Boolean(name));
    if (names.length === 0) return `${count} members`;
    return `${count} members · ${names.join(', ')}`;
  }, [activeConversation, profiles, user]);

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    if (!draft.trim()) return;
    setSending(true);
    setError(null);
    const senderName = clampString(
      profile?.displayName || user.displayName || 'vidjob Member',
      LIMITS.displayName
    );
    const cleanText = clampString(draft, LIMITS.messageText);
    const lastText = clampString(cleanText, LIMITS.lastMessageText);
    shouldScrollToBottomRef.current = true;

    try {
      const convRef = doc(db, 'conversations', activeConversationId);
      const msgRef = doc(collection(db, 'conversations', activeConversationId, 'messages'));
      const batch = writeBatch(db);

      const knownLounge =
        loungeExistsRef.current || conversations.some((c) => c.id === 'community-lounge');
      if (activeConversationId === 'community-lounge' && !knownLounge) {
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
        conversationId: activeConversationId,
        senderId: user.uid,
        senderName,
        text: cleanText,
        shareType: 'none',
        shareRefId: '',
        shareTitle: '',
        shareSubtitle: '',
        createdAt: serverTimestamp(),
      });

      await batch.commit();
      setDraft('');
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.WRITE, `conversations/${activeConversationId}`);
      } catch (wrapped) {
        setError(formatFriendlyError(wrapped));
      }
    } finally {
      setSending(false);
    }
  };

  const handleAddFriend = async (target: Profile) => {
    if (!user) {
      onRequireAuth();
      return;
    }
    setBusyUid(target.uid);
    setError(null);
    const fId = pairId(user.uid, target.uid);
    try {
      await setDoc(doc(db, 'friendships', fId), {
        requesterId: user.uid,
        requesterName: clampString(
          profile?.displayName || user.displayName || 'vidjob Member',
          LIMITS.displayName
        ),
        recipientId: target.uid,
        recipientName: clampString(target.displayName, LIMITS.displayName),
        participantIds: [user.uid, target.uid].sort(),
        status: 'pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.CREATE, `friendships/${fId}`);
      } catch (wrapped) {
        setError(formatFriendlyError(wrapped));
      }
    } finally {
      setBusyUid(null);
    }
  };

  const handleRespondFriend = async (f: Friendship, status: 'accepted' | 'declined') => {
    if (!user) return;
    setBusyUid(f.requesterId === user.uid ? f.recipientId : f.requesterId);
    setError(null);
    try {
      await updateDoc(doc(db, 'friendships', f.id), {
        status,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `friendships/${f.id}`);
      } catch (wrapped) {
        setError(formatFriendlyError(wrapped));
      }
    } finally {
      setBusyUid(null);
    }
  };

  const handleOpenDirectChat = async (friend: Profile) => {
    if (!user) {
      onRequireAuth();
      return;
    }
    setBusyUid(friend.uid);
    setError(null);
    const convId = `dm_${pairId(user.uid, friend.uid)}`;
    try {
      const ref = doc(db, 'conversations', convId);
      const snap = await getDoc(ref);
      if (!snap.exists()) {
        await setDoc(ref, {
          title: clampString(friend.displayName, LIMITS.conversationTitle),
          kind: 'direct',
          participantIds: [user.uid, friend.uid].sort(),
          lastMessageText: '',
          lastMessageSender: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      onSelectConversation(convId);
      setSidebarMode('chats');
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.WRITE, `conversations/${convId}`);
      } catch (wrapped) {
        setError(formatFriendlyError(wrapped));
      }
    } finally {
      setBusyUid(null);
    }
  };

  const openGroupModal = () => {
    if (!user) {
      onRequireAuth();
      return;
    }
    setGroupName('');
    setGroupMemberQuery('');
    setSelectedGroupUids([]);
    setGroupError(null);
    setGroupModalOpen(true);
  };

  const toggleGroupMember = (uid: string) => {
    setGroupError(null);
    setSelectedGroupUids((prev) => {
      if (prev.includes(uid)) {
        return prev.filter((id) => id !== uid);
      }
      if (prev.length >= 9) {
        setGroupError('Group chats can include up to 10 members.');
        return prev;
      }
      return [...prev, uid];
    });
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    const cleanTitle = clampString(groupName, LIMITS.conversationTitle);
    if (!cleanTitle) {
      setGroupError('Please enter a group name.');
      return;
    }
    if (selectedGroupUids.length < 1) {
      setGroupError('Select at least 1 other member to start a group chat.');
      return;
    }

    const participantIds = Array.from(new Set([user.uid, ...selectedGroupUids])).slice(0, 10);
    if (participantIds.length < 2) {
      setGroupError('Select at least 1 other member to start a group chat.');
      return;
    }

    setCreatingGroup(true);
    setGroupError(null);
    const groupId = `grp_${doc(collection(db, 'conversations')).id}`;
    const creatorName = clampString(
      profile?.displayName || user.displayName || 'vidjob Member',
      LIMITS.displayName
    );
    const introText = clampString(
      `Created group "${cleanTitle}" with ${participantIds.length} members.`,
      LIMITS.messageText
    );

    try {
      const batch = writeBatch(db);
      const convRef = doc(db, 'conversations', groupId);
      const msgRef = doc(collection(db, 'conversations', groupId, 'messages'));

      batch.set(convRef, {
        title: cleanTitle,
        kind: 'group',
        participantIds,
        lastMessageText: clampString(introText, LIMITS.lastMessageText),
        lastMessageSender: creatorName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.set(msgRef, {
        conversationId: groupId,
        senderId: user.uid,
        senderName: creatorName,
        text: introText,
        shareType: 'none',
        shareRefId: '',
        shareTitle: '',
        shareSubtitle: '',
        createdAt: serverTimestamp(),
      });

      await batch.commit();
      setGroupModalOpen(false);
      setGroupName('');
      setGroupMemberQuery('');
      setSelectedGroupUids([]);
      setSearchQuery('');
      setSearchOpen(false);
      onSelectConversation(groupId);
      setSidebarMode('chats');
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.CREATE, `conversations/${groupId}`);
      } catch (wrapped) {
        setGroupError(formatFriendlyError(wrapped));
      }
    } finally {
      setCreatingGroup(false);
    }
  };

  if (!user) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 md:p-12">
        <div className="max-w-lg">
          <h2 className="font-display text-2xl font-semibold text-slate-900">
            Message friends in real time
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            Sign in with Google to add friends, join the shared Community Lounge, share videos and job leads straight into chat, and launch instant video or audio calls.
          </p>
          <button
            type="button"
            onClick={onRequireAuth}
            className="mt-5 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-700"
          >
            Sign in with Google
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-1 min-h-0 flex-col gap-3">
      {error && (
        <div className="flex items-center justify-between rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} className="text-xs font-medium underline">
            Dismiss
          </button>
        </div>
      )}

      <div className="grid flex-1 min-h-0 grid-cols-1 overflow-hidden rounded-xl border border-slate-200 bg-white lg:grid-cols-12">
        {/* Left pane: conversations & friends directory */}
        <div className="flex min-h-0 flex-col border-b border-slate-200 lg:col-span-4 lg:border-b-0 lg:border-r">
          <div className="p-3 border-b border-slate-100">
            {searchOpen ? (
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                    aria-hidden="true"
                  />
                  <input
                    ref={searchInputRef}
                    autoFocus
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        setSearchOpen(false);
                      }
                    }}
                    placeholder="Search friends or chats..."
                    aria-label="Search friends or chats"
                    className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-8 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        searchInputRef.current?.focus();
                      }}
                      aria-label="Clear search"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setSearchOpen(false)}
                  className="rounded-lg bg-slate-100 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-200 whitespace-nowrap shrink-0"
                >
                  Done
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <div className="grid flex-1 grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1">
                  <button
                    type="button"
                    onClick={() => setSidebarMode('chats')}
                    className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      sidebarMode === 'chats'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Chats</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSidebarMode('friends')}
                    className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      sidebarMode === 'friends'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Users className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Friends</span>
                  </button>
                </div>
                <button
                  type="button"
                  onClick={openGroupModal}
                  aria-label="New group chat"
                  title="New group chat"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => setSearchOpen(true)}
                  aria-label="Search friends"
                  title="Search friends"
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition-colors ${
                    searchQuery
                      ? 'border-blue-600 bg-blue-600 text-white'
                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  <Search className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            )}
          </div>

          {sidebarMode === 'chats' ? (
            <div className="flex-1 divide-y divide-slate-100 overflow-y-auto">
              {showLounge && (
                <button
                  type="button"
                  onClick={() => onSelectConversation('community-lounge')}
                  className={`flex w-full items-start gap-3 p-4 text-left transition-colors ${
                    activeConversationId === 'community-lounge'
                      ? 'bg-blue-50/70'
                      : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-900 text-xs font-semibold text-white">
                    CL
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-slate-900 truncate">
                      Community Lounge
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500 truncate">
                      Shared channel for all vidjob members
                    </p>
                  </div>
                </button>
              )}

              {!normalizedQuery && !hasGroupConversation && (
                <button
                  type="button"
                  onClick={openGroupModal}
                  className="flex w-full items-start gap-3 p-4 text-left transition-colors hover:bg-slate-50"
                >
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-indigo-50 text-indigo-700">
                    <Plus className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-slate-900 truncate">
                      New group chat
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500 truncate">
                      Create a room for up to 10 friends
                    </p>
                  </div>
                </button>
              )}

              {filteredConversations.map((conv) => {
                const isGroup = conv.kind === 'group';
                const otherId = !isGroup
                  ? conv.participantIds.find((id) => id !== user.uid)
                  : undefined;
                const other = otherId ? profiles.find((p) => p.uid === otherId) : undefined;
                const label = isGroup ? conv.title : other?.displayName || conv.title;
                const initials = label
                  .split(' ')
                  .filter(Boolean)
                  .slice(0, 2)
                  .map((s) => s[0]?.toUpperCase())
                  .join('');
                const preview = isGroup
                  ? conv.lastMessageText
                    ? conv.lastMessageSender
                      ? `${conv.lastMessageSender}: ${conv.lastMessageText}`
                      : conv.lastMessageText
                    : `${conv.participantIds.length} members`
                  : conv.lastMessageText || 'Start a conversation';
                return (
                  <button
                    key={conv.id}
                    type="button"
                    onClick={() => onSelectConversation(conv.id)}
                    className={`flex w-full items-start gap-3 p-4 text-left transition-colors ${
                      activeConversationId === conv.id
                        ? 'bg-blue-50/70'
                        : 'hover:bg-slate-50'
                    }`}
                  >
                    {isGroup ? (
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-indigo-700">
                        <Users className="h-4 w-4" aria-hidden="true" />
                      </div>
                    ) : (
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-blue-100 text-xs font-semibold text-blue-800">
                        {initials || 'DM'}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-slate-900 truncate">
                        {label}
                        {isGroup && (
                          <span className="ml-1.5 text-xs font-normal text-slate-400 tabular-nums">
                            · {conv.participantIds.length}
                          </span>
                        )}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500 truncate">{preview}</p>
                    </div>
                  </button>
                );
              })}

              {normalizedQuery && filteredFriends.length > 0 && (
                <div className="p-3 space-y-2 bg-slate-50/60">
                  <p className="px-1 text-xs font-medium text-slate-500">
                    Matching friends
                  </p>
                  {filteredFriends.map((member) => (
                    <button
                      key={`match-${member.uid}`}
                      type="button"
                      disabled={busyUid === member.uid}
                      onClick={() => handleOpenDirectChat(member)}
                      className="flex w-full items-center gap-3 rounded-lg bg-white p-2.5 text-left transition-colors hover:bg-blue-50/70"
                    >
                      {member.photoURL && !failedAvatars.has(member.uid) ? (
                        <img
                          src={member.photoURL}
                          alt={member.displayName}
                          referrerPolicy="no-referrer"
                          onError={() =>
                            setFailedAvatars((prev) => new Set(prev).add(member.uid))
                          }
                          className="h-8 w-8 rounded-full object-cover bg-slate-100 shrink-0"
                        />
                      ) : (
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-200 text-xs font-semibold text-slate-700">
                          {member.displayName[0]?.toUpperCase() || 'M'}
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-slate-900 truncate">
                          {member.displayName}
                        </p>
                        <p className="text-xs text-slate-500 truncate">
                          {member.availability} · {member.location || 'Remote'}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              )}

              {normalizedQuery &&
                !showLounge &&
                filteredConversations.length === 0 &&
                filteredFriends.length === 0 && (
                  <div className="p-6 text-center space-y-2">
                    <p className="text-sm text-slate-600">
                      No friends or chats found for "{searchQuery.trim()}".
                    </p>
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="text-xs font-medium text-blue-600 hover:text-blue-700"
                    >
                      Clear search
                    </button>
                  </div>
                )}
            </div>
          ) : (
            <div className="flex-1 divide-y divide-slate-100 overflow-y-auto">
              {filteredFriends.length === 0 ? (
                <div className="p-6 text-sm text-slate-500 space-y-2">
                  <p>
                    {normalizedQuery
                      ? `No friends found for "${searchQuery.trim()}".`
                      : 'No other members have signed in yet. Open vidjob in another browser session or invite a friend to sign in with Google to connect and call.'}
                  </p>
                  {normalizedQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="text-xs font-medium text-blue-600 hover:text-blue-700"
                    >
                      Clear search
                    </button>
                  )}
                </div>
              ) : (
                filteredFriends.map((member) => {
                  const rel = friendshipMap.get(member.uid);
                  const incomingReq =
                    rel && rel.status === 'pending' && rel.recipientId === user.uid;
                  const outgoingReq =
                    rel && rel.status === 'pending' && rel.requesterId === user.uid;
                  const isFriend = rel?.status === 'accepted';
                  const isBusy = busyUid === member.uid;

                  return (
                    <div key={member.uid} className="p-4 space-y-2.5">
                      <div className="flex items-start gap-3">
                        {member.photoURL && !failedAvatars.has(member.uid) ? (
                          <img
                            src={member.photoURL}
                            alt={member.displayName}
                            referrerPolicy="no-referrer"
                            onError={() =>
                              setFailedAvatars((prev) => new Set(prev).add(member.uid))
                            }
                            className="h-9 w-9 rounded-full object-cover bg-slate-100 shrink-0"
                          />
                        ) : (
                          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-200 text-xs font-semibold text-slate-700">
                            {member.displayName[0]?.toUpperCase() || 'M'}
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold text-slate-900 truncate">
                            {member.displayName}
                          </p>
                          <p className="text-xs text-slate-500 truncate">
                            {member.availability} · {member.location || 'Remote'}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleOpenDirectChat(member)}
                          className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          Message
                        </button>
                        <button
                          type="button"
                          onClick={() => onStartCall(member, 'video')}
                          className="rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          Call
                        </button>
                        {isFriend ? (
                          <span className="text-xs font-medium text-emerald-700">Friends</span>
                        ) : incomingReq && rel ? (
                          <>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleRespondFriend(rel, 'accepted')}
                              className="flex items-center gap-1 rounded-md bg-blue-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
                            >
                              <Check className="h-3 w-3" />
                              <span>Accept</span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleRespondFriend(rel, 'declined')}
                              className="flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1.5 text-xs text-slate-600 hover:bg-slate-50"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </>
                        ) : outgoingReq ? (
                          <span className="text-xs text-slate-500">Request sent</span>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleAddFriend(member)}
                            className="flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                          >
                            <UserPlus className="h-3 w-3" />
                            <span>Add friend</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
              {(onRefreshProfiles || hasMoreProfiles) && (
                <div className="flex items-center justify-between gap-2 p-3">
                  {onRefreshProfiles && (
                    <button
                      type="button"
                      disabled={loadingProfiles}
                      onClick={onRefreshProfiles}
                      className="text-xs font-medium text-slate-600 hover:text-slate-900 disabled:opacity-50"
                    >
                      {loadingProfiles ? 'Refreshing...' : 'Refresh list'}
                    </button>
                  )}
                  {hasMoreProfiles && onLoadMoreProfiles && (
                    <button
                      type="button"
                      disabled={loadingProfiles}
                      onClick={onLoadMoreProfiles}
                      className="rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      Load more
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right pane: message thread */}
        <div className="flex min-h-0 flex-1 flex-col lg:col-span-8">
          <div className="flex items-center justify-between gap-4 border-b border-slate-100 px-5 py-3.5">
            <div className="min-w-0">
              <h2 className="font-display text-base font-semibold text-slate-900 truncate">
                {activeDirectFriend?.displayName ||
                  activeConversation?.title ||
                  'Community Lounge'}
              </h2>
              <p className="text-xs text-slate-500 truncate">
                {activeDirectFriend
                  ? `${activeDirectFriend.availability} · ${activeDirectFriend.headline || 'Direct conversation'}`
                  : activeGroupSubtitle
                    ? activeGroupSubtitle
                    : 'Real-time thread for videos, calls, and job leads'}
              </p>
            </div>

            {activeDirectFriend && (
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onStartCall(activeDirectFriend, 'audio')}
                  aria-label="Start audio call"
                  className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Audio</span>
                </button>
                <button
                  type="button"
                  onClick={() => onStartCall(activeDirectFriend, 'video')}
                  aria-label="Start video call"
                  className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap"
                >
                  <Video className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Video call</span>
                </button>
              </div>
            )}
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto bg-[#F8FAFC] p-5 min-h-0">
            {hasMoreMessages && (
              <div className="flex justify-center">
                <button
                  type="button"
                  disabled={loadingOlder}
                  onClick={() => void handleLoadEarlierMessages()}
                  className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                >
                  {loadingOlder ? 'Loading...' : 'Load earlier messages'}
                </button>
              </div>
            )}
            {displayedMessages.length === 0 ? (
              <div className="py-12 text-center">
                <p className="text-sm text-slate-500">
                  No messages yet. Say hello or share a job or video here.
                </p>
              </div>
            ) : (
              displayedMessages.map((msg) => {
                const mine = msg.senderId === user.uid;
                return (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}
                  >
                    <p className="mb-1 text-[11px] font-medium text-slate-500">
                      {mine ? 'You' : msg.senderName}
                    </p>
                    <div
                      className={`max-w-md rounded-xl px-4 py-2.5 text-sm leading-relaxed ${
                        mine
                          ? 'bg-blue-600 text-white'
                          : 'border border-slate-200 bg-white text-slate-900'
                      }`}
                    >
                      <p className="whitespace-pre-wrap break-words">{msg.text}</p>
                      {msg.shareType !== 'none' && (
                        <button
                          type="button"
                          onClick={() => {
                            if (msg.shareType === 'job') onOpenSharedJob(msg.shareRefId);
                            if (msg.shareType === 'video') onOpenSharedVideo(msg.shareRefId);
                            if (msg.shareType === 'call') onJoinSharedCall(msg.shareRefId);
                          }}
                          className={`mt-2.5 flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left transition-colors ${
                            mine
                              ? 'border-blue-500 bg-blue-700/60 text-white hover:bg-blue-700'
                              : 'border-slate-200 bg-slate-50 text-slate-900 hover:bg-slate-100'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            {msg.shareType === 'job' && (
                              <Briefcase className="h-4 w-4 shrink-0" aria-hidden="true" />
                            )}
                            {msg.shareType === 'video' && (
                              <PlaySquare className="h-4 w-4 shrink-0" aria-hidden="true" />
                            )}
                            {msg.shareType === 'call' && (
                              <Video className="h-4 w-4 shrink-0" aria-hidden="true" />
                            )}
                            <div className="min-w-0">
                              <p className="truncate text-xs font-semibold">{msg.shareTitle}</p>
                              <p
                                className={`truncate text-[11px] ${
                                  mine ? 'text-blue-100' : 'text-slate-500'
                                }`}
                              >
                                {msg.shareSubtitle}
                              </p>
                            </div>
                          </div>
                          <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
            <div ref={messagesEndRef} />
          </div>

          <form
            onSubmit={handleSendMessage}
            className="flex items-center gap-2 border-t border-slate-100 bg-white p-3"
          >
            <input
              type="text"
              maxLength={LIMITS.messageText}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Write a message..."
              aria-label="Chat message"
              className="flex-1 rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
            <button
              type="submit"
              disabled={sending || !draft.trim()}
              className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              <span>Send</span>
            </button>
          </form>
        </div>
      </div>

      {groupModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
          onClick={() => !creatingGroup && setGroupModalOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="create-group-title"
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[85vh] w-full max-w-md flex-col overflow-hidden rounded-xl border border-slate-200 bg-white"
          >
            <div className="flex items-start justify-between gap-4 border-b border-slate-100 p-5">
              <div>
                <h2
                  id="create-group-title"
                  className="font-display text-lg font-semibold text-slate-900"
                >
                  New group chat
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Private room for up to 10 vidjob members.
                </p>
              </div>
              <button
                type="button"
                disabled={creatingGroup}
                onClick={() => setGroupModalOpen(false)}
                aria-label="Close new group dialog"
                className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <form
              onSubmit={handleCreateGroup}
              className="flex min-h-0 flex-1 flex-col overflow-hidden p-5 gap-4"
            >
              <div>
                <label
                  htmlFor="group-name-input"
                  className="block text-xs font-medium text-slate-700"
                >
                  Group name
                </label>
                <input
                  id="group-name-input"
                  autoFocus
                  required
                  type="text"
                  maxLength={LIMITS.conversationTitle}
                  value={groupName}
                  onChange={(e) => {
                    setGroupName(e.target.value);
                    if (groupError) setGroupError(null);
                  }}
                  placeholder="e.g. Design team, Job leads, Weekend crew"
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                />
              </div>

              <div className="flex min-h-0 flex-1 flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="group-member-search"
                    className="text-xs font-medium text-slate-700"
                  >
                    Select members
                  </label>
                  <span className="text-xs text-slate-500 tabular-nums">
                    {selectedGroupUids.length}/9 selected · {selectedGroupUids.length + 1} total
                  </span>
                </div>

                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                    aria-hidden="true"
                  />
                  <input
                    id="group-member-search"
                    type="search"
                    value={groupMemberQuery}
                    onChange={(e) => setGroupMemberQuery(e.target.value)}
                    placeholder="Filter friends..."
                    className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>

                <div className="min-h-[140px] flex-1 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100">
                  {filteredGroupCandidates.length === 0 ? (
                    <div className="p-4 text-center text-xs text-slate-500 space-y-2">
                      <p>
                        {otherProfiles.length === 0
                          ? 'No other members have signed in yet. Invite a friend to sign in with Google to start a group chat.'
                          : `No members match "${groupMemberQuery.trim()}".`}
                      </p>
                      {otherProfiles.length === 0 && onRefreshProfiles && (
                        <button
                          type="button"
                          disabled={loadingProfiles}
                          onClick={onRefreshProfiles}
                          className="font-medium text-blue-600 hover:text-blue-700 disabled:opacity-50"
                        >
                          {loadingProfiles ? 'Refreshing...' : 'Refresh list'}
                        </button>
                      )}
                    </div>
                  ) : (
                    filteredGroupCandidates.map((member) => {
                      const selected = selectedGroupUids.includes(member.uid);
                      return (
                        <button
                          key={`grp-pick-${member.uid}`}
                          type="button"
                          onClick={() => toggleGroupMember(member.uid)}
                          className={`flex w-full items-center gap-3 px-3 py-2.5 text-left transition-colors ${
                            selected ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                          }`}
                        >
                          {member.photoURL && !failedAvatars.has(member.uid) ? (
                            <img
                              src={member.photoURL}
                              alt={member.displayName}
                              referrerPolicy="no-referrer"
                              onError={() =>
                                setFailedAvatars((prev) => new Set(prev).add(member.uid))
                              }
                              className="h-8 w-8 shrink-0 rounded-full object-cover bg-slate-100"
                            />
                          ) : (
                            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-200 text-xs font-semibold text-slate-700">
                              {member.displayName[0]?.toUpperCase() || 'M'}
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium text-slate-900 truncate">
                              {member.displayName}
                            </p>
                            <p className="text-xs text-slate-500 truncate">
                              {member.availability} · {member.location || 'Remote'}
                            </p>
                          </div>
                          <span
                            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors ${
                              selected
                                ? 'border-blue-600 bg-blue-600 text-white'
                                : 'border-slate-300 bg-white'
                            }`}
                          >
                            {selected && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                          </span>
                        </button>
                      );
                    })
                  )}
                  {hasMoreProfiles && onLoadMoreProfiles && (
                    <div className="p-2.5 text-center">
                      <button
                        type="button"
                        disabled={loadingProfiles}
                        onClick={onLoadMoreProfiles}
                        className="text-xs font-medium text-blue-600 hover:text-blue-700 disabled:opacity-50"
                      >
                        {loadingProfiles ? 'Loading...' : 'Load more members'}
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {groupError && (
                <p className="text-xs font-medium text-red-600">{groupError}</p>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={creatingGroup}
                  onClick={() => setGroupModalOpen(false)}
                  className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingGroup || !groupName.trim() || selectedGroupUids.length < 1}
                  className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
                >
                  <Users className="h-4 w-4" aria-hidden="true" />
                  <span>{creatingGroup ? 'Creating...' : 'Create group'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
