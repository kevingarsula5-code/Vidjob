import { useCallback, useEffect, useRef, useState } from 'react';
import {
  addDoc,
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
  where,
  writeBatch,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import {
  Copy,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Minus,
  Phone,
  PhoneOff,
  Plus,
  Share2,
  Trash2,
  UserPlus,
  Video,
  VideoOff,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { HERO_CALL_IMAGE } from '../data/seedData';
import {
  clampString,
  db,
  formatFriendlyError,
  generateRoomCode,
  handleFirestoreError,
  isMissingIndexError,
  LIMITS,
  OperationType,
  sanitizeId,
} from '../lib/firebase';
import type { CallMode, CallSession, Profile, SharePayload } from '../types/app';

const ICE_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

const CALLS_PAGE_SIZE = 12;
const MIN_ROOM_SLOTS = 2;
const MAX_ROOM_SLOTS = 12;

function getGridClass(slotCount: number, fullscreen: boolean): string {
  if (!fullscreen) {
    if (slotCount <= 2) return 'grid-cols-1 md:grid-cols-2';
    if (slotCount <= 4) return 'grid-cols-2';
    if (slotCount <= 6) return 'grid-cols-2 lg:grid-cols-3';
    if (slotCount <= 9) return 'grid-cols-2 md:grid-cols-3';
    return 'grid-cols-2 md:grid-cols-3 lg:grid-cols-4';
  }
  if (slotCount <= 1) return 'grid-cols-1 grid-rows-1';
  if (slotCount === 2) return 'grid-cols-1 grid-rows-2 md:grid-cols-2 md:grid-rows-1';
  if (slotCount <= 4) return 'grid-cols-2 grid-rows-2';
  if (slotCount <= 6) return 'grid-cols-2 grid-rows-3 lg:grid-cols-3 lg:grid-rows-2';
  if (slotCount <= 9) return 'grid-cols-2 grid-rows-5 sm:grid-cols-3 sm:grid-rows-3';
  return 'grid-cols-2 grid-rows-6 sm:grid-cols-3 sm:grid-rows-4 lg:grid-cols-4 lg:grid-rows-3';
}

interface CallsViewProps {
  profiles: Profile[];
  incomingCalls: CallSession[];
  launchTarget: { friend: Profile | null; mode: CallMode; roomCode?: string } | null;
  onClearLaunchTarget: () => void;
  onShare: (payload: SharePayload) => void;
  onRequireAuth: () => void;
  hasMoreProfiles?: boolean;
  loadingProfiles?: boolean;
  onLoadMoreProfiles?: () => void;
}

export function CallsView({
  profiles,
  incomingCalls,
  launchTarget,
  onClearLaunchTarget,
  onShare,
  onRequireAuth,
  hasMoreProfiles = false,
  loadingProfiles = false,
  onLoadMoreProfiles,
}: CallsViewProps) {
  const { user, profile } = useAuth();
  const [recentCalls, setRecentCalls] = useState<CallSession[]>([]);
  const [hasMoreCalls, setHasMoreCalls] = useState(false);
  const [loadingCalls, setLoadingCalls] = useState(false);
  const callsCursorRef = useRef<QueryDocumentSnapshot | null>(null);
  const callsUseIndexRef = useRef(true);

  const [activeCallId, setActiveCallId] = useState<string | null>(null);
  const [activeCallDoc, setActiveCallDoc] = useState<CallSession | null>(null);
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [callMode, setCallMode] = useState<CallMode>('video');
  const [micMuted, setMicMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);
  const [mediaNotice, setMediaNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [starting, setStarting] = useState(false);
  const [isRoomFullscreen, setIsRoomFullscreen] = useState(true);
  const [slotCount, setSlotCount] = useState(4);
  const [assignedSlots, setAssignedSlots] = useState<Record<number, Profile>>({});
  const [pickingSlotIndex, setPickingSlotIndex] = useState<number | null>(null);
  const [hasRemoteStream, setHasRemoteStream] = useState(false);
  const [videoFit, setVideoFit] = useState<'cover' | 'contain'>('cover');
  const [failedAvatars, setFailedAvatars] = useState<Set<string>>(new Set());
  const [deletingCallId, setDeletingCallId] = useState<string | null>(null);
  const [clearingHistory, setClearingHistory] = useState(false);
  const [confirmClearHistory, setConfirmClearHistory] = useState(false);

  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const remoteDescAppliedRef = useRef(false);
  const addedCandidatesRef = useRef<Set<string>>(new Set());

  const loadCallHistory = useCallback(
    async (reset = false) => {
      if (!user) {
        setRecentCalls([]);
        return;
      }
      setLoadingCalls(true);
      const runQuery = async (indexed: boolean) => {
        const cursor = reset ? null : callsCursorRef.current;
        if (indexed) {
          return getDocs(
            cursor
              ? query(
                  collection(db, 'calls'),
                  where('participantIds', 'array-contains', user.uid),
                  orderBy('createdAt', 'desc'),
                  startAfter(cursor),
                  limit(CALLS_PAGE_SIZE)
                )
              : query(
                  collection(db, 'calls'),
                  where('participantIds', 'array-contains', user.uid),
                  orderBy('createdAt', 'desc'),
                  limit(CALLS_PAGE_SIZE)
                )
          );
        }
        return getDocs(
          cursor
            ? query(
                collection(db, 'calls'),
                where('participantIds', 'array-contains', user.uid),
                startAfter(cursor),
                limit(CALLS_PAGE_SIZE)
              )
            : query(
                collection(db, 'calls'),
                where('participantIds', 'array-contains', user.uid),
                limit(CALLS_PAGE_SIZE)
              )
        );
      };

      try {
        let snap;
        try {
          snap = await runQuery(callsUseIndexRef.current);
        } catch (err) {
          if (callsUseIndexRef.current && isMissingIndexError(err)) {
            callsUseIndexRef.current = false;
            snap = await runQuery(false);
          } else {
            throw err;
          }
        }
        const page = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<CallSession, 'id'>),
        }));
        callsCursorRef.current = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
        setHasMoreCalls(snap.docs.length === CALLS_PAGE_SIZE);
        setRecentCalls((prev) => {
          if (reset) return page;
          const seen = new Set(prev.map((c) => c.id));
          return [...prev, ...page.filter((c) => !seen.has(c.id))];
        });
      } catch {
        // Ignore transient call history errors
      } finally {
        setLoadingCalls(false);
      }
    },
    [user]
  );

  useEffect(() => {
    void loadCallHistory(true);
  }, [loadCallHistory]);

  const cleanupMediaAndPeer = useCallback(() => {
    if (pcRef.current) {
      pcRef.current.onicecandidate = null;
      pcRef.current.ontrack = null;
      pcRef.current.close();
      pcRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((track) => track.stop());
      localStreamRef.current = null;
    }
    if (localVideoRef.current) localVideoRef.current.srcObject = null;
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = null;
    remoteStreamRef.current = null;
    setHasRemoteStream(false);
    remoteDescAppliedRef.current = false;
    addedCandidatesRef.current.clear();
  }, []);

  useEffect(() => {
    return () => cleanupMediaAndPeer();
  }, [cleanupMediaAndPeer]);

  // Call duration timer
  useEffect(() => {
    if (!activeCallId || activeCallDoc?.status === 'ended') {
      setElapsedSeconds(0);
      return;
    }
    const timer = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [activeCallDoc?.status, activeCallId]);

  const acquireLocalStream = useCallback(async (mode: CallMode) => {
    setMediaNotice(null);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setMediaNotice('Camera and microphone access are unavailable in this browser.');
      return null;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: mode === 'video',
      });
      localStreamRef.current = stream;
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = stream;
      }
      return stream;
    } catch {
      try {
        const audioOnly = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        localStreamRef.current = audioOnly;
        setCamOff(true);
        setMediaNotice('Camera unavailable — continuing with audio.');
        return audioOnly;
      } catch {
        setCamOff(true);
        setMicMuted(true);
        setMediaNotice('No camera or microphone detected — call signaling room is still active.');
        return null;
      }
    }
  }, []);

  const createPeerConnection = useCallback(
    (callId: string, role: 'caller' | 'callee', stream: MediaStream | null) => {
      const pc = new RTCPeerConnection(ICE_SERVERS);
      pcRef.current = pc;

      if (stream) {
        stream.getTracks().forEach((track) => pc.addTrack(track, stream));
      }

      pc.ontrack = (event) => {
        if (event.streams[0]) {
          remoteStreamRef.current = event.streams[0];
          setHasRemoteStream(true);
          if (remoteVideoRef.current) {
            remoteVideoRef.current.srcObject = event.streams[0];
          }
        }
      };

      pc.onicecandidate = (event) => {
        if (!event.candidate || !user) return;
        void addDoc(collection(db, 'calls', callId, 'candidates'), {
          senderId: user.uid,
          role,
          candidate: clampString(event.candidate.candidate || 'candidate', LIMITS.candidate),
          sdpMid: clampString(event.candidate.sdpMid || '', 64),
          sdpMLineIndex: Math.min(Math.max(event.candidate.sdpMLineIndex ?? 0, 0), 100),
          createdAt: serverTimestamp(),
        }).catch(() => {
          // Ignore late ICE candidates after hangup
        });
      };

      return pc;
    },
    [user]
  );

  // Sync active call doc + ICE candidates
  useEffect(() => {
    if (!activeCallId || !user) {
      setActiveCallDoc(null);
      return;
    }
    const callRef = doc(db, 'calls', activeCallId);
    const unsubCall = onSnapshot(
      callRef,
      (snap) => {
        if (!snap.exists()) return;
        const data = { id: snap.id, ...(snap.data() as Omit<CallSession, 'id'>) };
        setActiveCallDoc(data);

        if (data.status === 'ended') {
          cleanupMediaAndPeer();
          return;
        }

        // Caller applies incoming answer SDP once
        if (
          data.callerId === user.uid &&
          data.answerSdp &&
          pcRef.current &&
          !remoteDescAppliedRef.current &&
          !pcRef.current.currentRemoteDescription
        ) {
          remoteDescAppliedRef.current = true;
          void pcRef.current
            .setRemoteDescription(
              new RTCSessionDescription({
                type: (data.answerType || 'answer') as RTCSdpType,
                sdp: data.answerSdp,
              })
            )
            .catch(() => {
              remoteDescAppliedRef.current = false;
            });
        }
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.GET, `calls/${activeCallId}`);
        } catch (wrapped) {
          setError(formatFriendlyError(wrapped));
        }
      }
    );

    const candQuery = query(
      collection(db, 'calls', activeCallId, 'candidates'),
      where('senderId', '!=', user.uid),
      limit(100)
    );
    const unsubCand = onSnapshot(
      candQuery,
      (snap) => {
        for (const change of snap.docChanges()) {
          if (change.type !== 'added' || addedCandidatesRef.current.has(change.doc.id)) {
            continue;
          }
          addedCandidatesRef.current.add(change.doc.id);
          const c = change.doc.data();
          if (pcRef.current && pcRef.current.remoteDescription) {
            void pcRef.current
              .addIceCandidate(
                new RTCIceCandidate({
                  candidate: c.candidate,
                  sdpMid: c.sdpMid || null,
                  sdpMLineIndex: typeof c.sdpMLineIndex === 'number' ? c.sdpMLineIndex : 0,
                })
              )
              .catch(() => {});
          }
        }
      },
      () => {
        // Wait until user is recorded in participantIds
      }
    );

    return () => {
      unsubCall();
      unsubCand();
    };
  }, [activeCallId, cleanupMediaAndPeer, user]);

  const startCall = useCallback(
    async (callee: Profile | null, mode: CallMode) => {
      if (!user) {
        onRequireAuth();
        return;
      }
      cleanupMediaAndPeer();
      setStarting(true);
      setError(null);
      setCallMode(mode);
      setCamOff(mode === 'audio');
      setMicMuted(false);
      setIsRoomFullscreen(true);
      setSlotCount(callee ? 2 : 4);
      setAssignedSlots({});
      setPickingSlotIndex(null);

      const roomCode = generateRoomCode();
      const callId = sanitizeId(roomCode);

      try {
        const stream = await acquireLocalStream(mode);
        const pc = createPeerConnection(callId, 'caller', stream);
        const offer = await pc.createOffer({
          offerToReceiveAudio: true,
          offerToReceiveVideo: mode === 'video',
        });
        await pc.setLocalDescription(offer);

        const participantIds = callee ? [user.uid, callee.uid].sort() : [user.uid];
        await setDoc(doc(db, 'calls', callId), {
          roomCode,
          callerId: user.uid,
          callerName: clampString(
            profile?.displayName || user.displayName || 'vidjob Member',
            LIMITS.displayName
          ),
          calleeId: callee ? callee.uid : '',
          calleeName: callee ? clampString(callee.displayName, LIMITS.displayName) : '',
          mode,
          status: 'ringing',
          participantIds,
          offerSdp: clampString(offer.sdp || '', LIMITS.sdp),
          offerType: clampString(offer.type || 'offer', 16),
          answerSdp: '',
          answerType: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        setActiveCallId(callId);
      } catch (err) {
        cleanupMediaAndPeer();
        try {
          handleFirestoreError(err, OperationType.CREATE, `calls/${callId}`);
        } catch (wrapped) {
          setError(formatFriendlyError(wrapped));
        }
      } finally {
        setStarting(false);
      }
    },
    [acquireLocalStream, cleanupMediaAndPeer, createPeerConnection, onRequireAuth, profile?.displayName, user]
  );

  const joinCallByCode = useCallback(
    async (rawCode: string) => {
      if (!user) {
        onRequireAuth();
        return;
      }
      const callId = sanitizeId(rawCode);
      if (callId.length < 4) {
        setError('Enter a valid room code (at least 4 characters).');
        return;
      }
      cleanupMediaAndPeer();
      setStarting(true);
      setError(null);
      setIsRoomFullscreen(true);
      setSlotCount(2);
      setAssignedSlots({});
      setPickingSlotIndex(null);

      try {
        const callRef = doc(db, 'calls', callId);
        const snap = await getDoc(callRef);
        if (!snap.exists()) {
          setError(`No active call room found for "${callId}".`);
          return;
        }
        const data = snap.data() as Omit<CallSession, 'id'>;
        if (data.status === 'ended') {
          setError('That call has already ended.');
          return;
        }

        setCallMode(data.mode);
        setCamOff(data.mode === 'audio');
        const stream = await acquireLocalStream(data.mode);
        const pc = createPeerConnection(callId, 'callee', stream);

        if (data.offerSdp) {
          remoteDescAppliedRef.current = true;
          await pc.setRemoteDescription(
            new RTCSessionDescription({
              type: (data.offerType || 'offer') as RTCSdpType,
              sdp: data.offerSdp,
            })
          );
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);

          const participants = Array.from(new Set([data.callerId, user.uid])).slice(0, 2);
          await updateDoc(callRef, {
            calleeId: user.uid,
            calleeName: clampString(
              profile?.displayName || user.displayName || 'vidjob Member',
              LIMITS.displayName
            ),
            participantIds: participants,
            answerSdp: clampString(answer.sdp || '', LIMITS.sdp),
            answerType: clampString(answer.type || 'answer', 16),
            status: 'active',
            updatedAt: serverTimestamp(),
          });
        }
        setActiveCallId(callId);
        setJoinCodeInput('');
      } catch (err) {
        cleanupMediaAndPeer();
        try {
          handleFirestoreError(err, OperationType.UPDATE, `calls/${callId}`);
        } catch (wrapped) {
          setError(formatFriendlyError(wrapped));
        }
      } finally {
        setStarting(false);
      }
    },
    [acquireLocalStream, cleanupMediaAndPeer, createPeerConnection, onRequireAuth, profile?.displayName, user]
  );

  // Triggered when another view (e.g. Chat) launches a call
  useEffect(() => {
    if (!launchTarget) return;
    if (launchTarget.roomCode) {
      void joinCallByCode(launchTarget.roomCode);
    } else {
      void startCall(launchTarget.friend, launchTarget.mode);
    }
    onClearLaunchTarget();
  }, [joinCallByCode, launchTarget, onClearLaunchTarget, startCall]);

  const handleHangUp = async () => {
    const id = activeCallId;
    cleanupMediaAndPeer();
    setActiveCallId(null);
    setAssignedSlots({});
    setPickingSlotIndex(null);
    setIsRoomFullscreen(true);
    if (!id || !user || !activeCallDoc || activeCallDoc.status === 'ended') return;
    try {
      await updateDoc(doc(db, 'calls', id), {
        status: 'ended',
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Call may already be ended by peer
    } finally {
      void loadCallHistory(true);
    }
  };

  const handleDeleteCall = async (call: CallSession) => {
    if (!user) return;
    if (call.id === activeCallId) {
      setError('Leave the active call before deleting it from history.');
      return;
    }
    setDeletingCallId(call.id);
    setError(null);
    try {
      const batch = writeBatch(db);
      try {
        const candSnap = await getDocs(
          query(collection(db, 'calls', call.id, 'candidates'), limit(100))
        );
        candSnap.docs.forEach((d) => batch.delete(d.ref));
      } catch {
        // Proceed with deleting the call document even if candidates are unavailable
      }
      batch.delete(doc(db, 'calls', call.id));
      await batch.commit();
      setRecentCalls((prev) => prev.filter((item) => item.id !== call.id));
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.DELETE, `calls/${call.id}`);
      } catch (wrapped) {
        setError(formatFriendlyError(wrapped));
      }
    } finally {
      setDeletingCallId(null);
    }
  };

  const handleClearCallHistory = async () => {
    if (!user) return;
    const targets = recentCalls.filter((c) => c.id !== activeCallId);
    if (targets.length === 0) {
      setConfirmClearHistory(false);
      return;
    }
    setClearingHistory(true);
    setError(null);
    try {
      const batch = writeBatch(db);
      targets.forEach((c) => batch.delete(doc(db, 'calls', c.id)));
      await batch.commit();
      const deletedIds = new Set(targets.map((c) => c.id));
      setRecentCalls((prev) => prev.filter((c) => !deletedIds.has(c.id)));
      setConfirmClearHistory(false);
      if (hasMoreCalls) {
        void loadCallHistory(true);
      }
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.DELETE, 'calls');
      } catch (wrapped) {
        setError(formatFriendlyError(wrapped));
      }
    } finally {
      setClearingHistory(false);
    }
  };

  const handleAddSlot = () => {
    setSlotCount((prev) => Math.min(prev + 1, MAX_ROOM_SLOTS));
  };

  const handleRemoveLastSlot = () => {
    setSlotCount((prev) => {
      if (prev <= MIN_ROOM_SLOTS) return prev;
      const next = prev - 1;
      setAssignedSlots((curr) => {
        if (!(next in curr)) return curr;
        const copy = { ...curr };
        delete copy[next];
        return copy;
      });
      setPickingSlotIndex((curr) => (curr === next ? null : curr));
      return next;
    });
  };

  const handleRemoveSlotAt = (index: number) => {
    if (index < MIN_ROOM_SLOTS) return;
    setSlotCount((prev) => {
      if (prev <= MIN_ROOM_SLOTS) return prev;
      setAssignedSlots((curr) => {
        const nextMap: Record<number, Profile> = {};
        Object.entries(curr).forEach(([k, v]) => {
          const num = Number(k);
          if (num < index) nextMap[num] = v;
          if (num > index) nextMap[num - 1] = v;
        });
        return nextMap;
      });
      setPickingSlotIndex(null);
      return prev - 1;
    });
  };

  const toggleMic = () => {
    const next = !micMuted;
    setMicMuted(next);
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !next;
    });
  };

  const toggleCam = () => {
    const next = !camOff;
    setCamOff(next);
    localStreamRef.current?.getVideoTracks().forEach((t) => {
      t.enabled = !next;
    });
  };

  const handleCopyCode = async () => {
    if (!activeCallDoc?.roomCode) return;
    try {
      await navigator.clipboard.writeText(activeCallDoc.roomCode);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // Clipboard API unavailable
    }
  };

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60)
      .toString()
      .padStart(2, '0');
    const s = (sec % 60).toString().padStart(2, '0');
    return `${m}:${s}`;
  };

  const visibleIncomingCalls = incomingCalls.filter((c) => c.id !== activeCallId);
  const friendProfiles = profiles.filter((p) => p.uid !== user?.uid);
  const isRoomActive = Boolean(starting || (activeCallId && activeCallDoc?.status !== 'ended'));
  const extraSlotIndices = Array.from(
    { length: Math.max(0, slotCount - 2) },
    (_, i) => i + 2
  );

  // Keep video elements bound to live streams across fullscreen/slot layout transitions
  useEffect(() => {
    if (localVideoRef.current && localStreamRef.current && localVideoRef.current.srcObject !== localStreamRef.current) {
      localVideoRef.current.srcObject = localStreamRef.current;
    }
    if (remoteVideoRef.current && remoteStreamRef.current && remoteVideoRef.current.srcObject !== remoteStreamRef.current) {
      remoteVideoRef.current.srcObject = remoteStreamRef.current;
    }
  }, [activeCallDoc?.status, activeCallId, camOff, hasRemoteStream, isRoomFullscreen, slotCount, starting]);

  // Lock background page scroll while video room is in full-screen mode
  useEffect(() => {
    if (!isRoomActive || !isRoomFullscreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isRoomActive, isRoomFullscreen]);

  const openRoomInvite = (member?: Profile) => {
    const code = activeCallDoc?.roomCode;
    if (!code) return;
    onShare({
      shareType: 'call',
      shareRefId: code,
      shareTitle: `Join call ${code}`,
      shareSubtitle: `${callMode === 'video' ? 'Video' : 'Audio'} room invite · ${slotCount} slots`,
      defaultMessage: member
        ? `Hey ${member.displayName}, join my ${callMode} video room: ${code}`
        : `Hop into my ${callMode} video room: ${code}`,
    });
  };

  return (
    <div className="space-y-6">
      {error && (
        <div className="flex items-center justify-between rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700">
          <span>{error}</span>
          <button type="button" onClick={() => setError(null)} className="text-xs font-medium underline">
            Dismiss
          </button>
        </div>
      )}

      {/* Active Call Room (Full-screen by default, minimizable) */}
      {isRoomActive ? (
        <div
          className={
            isRoomFullscreen
              ? 'fixed inset-0 z-50 flex h-[100dvh] w-screen flex-col bg-[#0B0F19] text-white'
              : 'flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-[#0B0F19] text-white'
          }
        >
          {/* Compact single-row Room Header */}
          <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-white/10 bg-[#070A12] px-3 sm:px-4">
            <div className="flex min-w-0 items-center gap-2 text-xs sm:text-sm">
              <h2 className="font-display font-semibold text-white truncate">
                {activeCallDoc?.calleeName ||
                  (activeCallDoc?.roomCode ? `Room ${activeCallDoc.roomCode}` : 'New video room')}
              </h2>
              <span className="hidden sm:inline text-slate-500">·</span>
              <span className="hidden sm:inline text-xs text-slate-400 truncate">
                {starting
                  ? 'Starting...'
                  : activeCallDoc?.status === 'active'
                    ? 'Connected'
                    : 'Waiting'}
              </span>
              <span className="text-slate-500">·</span>
              <span className="font-mono text-xs text-slate-300 tabular-nums shrink-0">
                {formatTimer(elapsedSeconds)}
              </span>
              <span className="hidden md:inline text-slate-500">·</span>
              <span className="hidden md:inline text-xs text-slate-400 tabular-nums shrink-0">
                {slotCount} slots
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {activeCallDoc?.roomCode && (
                <>
                  <button
                    type="button"
                    onClick={handleCopyCode}
                    className="flex h-7 items-center gap-1 rounded-md border border-white/15 bg-white/5 px-2 text-xs font-medium text-white hover:bg-white/10 whitespace-nowrap"
                  >
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    <span className="hidden sm:inline">
                      {copiedCode ? 'Copied' : activeCallDoc.roomCode}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openRoomInvite()}
                    className="flex h-7 items-center gap-1 rounded-md border border-white/15 bg-white/5 px-2 text-xs font-medium text-white hover:bg-white/10 whitespace-nowrap"
                  >
                    <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span className="hidden sm:inline">Invite</span>
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setVideoFit((prev) => (prev === 'cover' ? 'contain' : 'cover'))}
                title={videoFit === 'cover' ? 'Show full camera frame' : 'Fill slot'}
                className="flex h-7 items-center rounded-md border border-white/15 bg-white/5 px-2 text-[11px] font-medium text-slate-200 hover:bg-white/10 whitespace-nowrap"
              >
                {videoFit === 'cover' ? 'Fit' : 'Fill'}
              </button>
              <button
                type="button"
                onClick={() => setIsRoomFullscreen((prev) => !prev)}
                aria-label={isRoomFullscreen ? 'Minimize video room' : 'Expand video room'}
                title={isRoomFullscreen ? 'Minimize' : 'Full screen'}
                className="flex h-7 w-7 items-center justify-center rounded-md border border-white/15 bg-white/5 text-white hover:bg-white/10 shrink-0"
              >
                {isRoomFullscreen ? (
                  <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </button>
            </div>
          </div>

          {/* Dynamic Multi-Slot Team Grid — fills remaining viewport with minimal padding */}
          <div
            className={`grid min-h-0 flex-1 gap-1.5 sm:gap-2 p-1.5 sm:p-2 ${getGridClass(slotCount, isRoomFullscreen)} ${
              isRoomFullscreen ? 'overflow-hidden' : 'min-h-[62vh]'
            }`}
          >
            {/* Slot 1: Local participant (You) */}
            <div
              className={`relative min-h-0 min-w-0 overflow-hidden rounded-lg border border-white/10 bg-[#111827] ${
                isRoomFullscreen ? 'h-full w-full' : 'aspect-video'
              }`}
            >
              <video
                ref={localVideoRef}
                autoPlay
                muted
                playsInline
                className={`h-full w-full -scale-x-100 ${
                  videoFit === 'cover' ? 'object-cover object-[50%_22%]' : 'object-contain bg-black'
                } ${camOff ? 'hidden' : ''}`}
              />
              {camOff && (
                <div className="flex h-full w-full flex-col items-center justify-center text-slate-400">
                  <div className={`flex items-center justify-center rounded-full bg-slate-800 font-semibold text-white ${slotCount >= 7 ? 'h-10 w-10 text-sm' : 'h-16 w-16 text-xl'}`}>
                    {(profile?.displayName || user?.displayName || 'Y')[0]?.toUpperCase()}
                  </div>
                  <p className="mt-1.5 text-xs">Camera off</p>
                </div>
              )}
              <div className="absolute bottom-2 left-2 flex items-center gap-1 rounded-md bg-black/60 px-2 py-0.5 text-xs font-medium text-white backdrop-blur-sm">
                {micMuted && <MicOff className="h-3 w-3 text-amber-400" aria-hidden="true" />}
                <span>You</span>
              </div>
            </div>

            {/* Slot 2: Connected remote peer slot */}
            <div
              className={`relative min-h-0 min-w-0 overflow-hidden rounded-lg border border-white/10 bg-[#111827] ${
                isRoomFullscreen ? 'h-full w-full' : 'aspect-video'
              }`}
            >
              <video
                ref={remoteVideoRef}
                autoPlay
                playsInline
                className={`h-full w-full ${
                  videoFit === 'cover' ? 'object-cover object-[50%_22%]' : 'object-contain bg-black'
                } ${activeCallDoc?.status === 'active' ? '' : 'hidden'}`}
              />
              {activeCallDoc?.status !== 'active' && (
                <div className="flex h-full w-full flex-col items-center justify-center px-4 text-center">
                  <div className="flex h-12 w-12 items-center justify-center rounded-full bg-white/5 text-slate-300">
                    <Phone className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <p className="mt-3 text-sm font-medium text-slate-100">
                    {activeCallDoc?.calleeName
                      ? `Waiting for ${activeCallDoc.calleeName}`
                      : 'Open team slot 2'}
                  </p>
                  {activeCallDoc?.roomCode && (
                    <p className="mt-1 font-mono text-xs text-slate-400">
                      {activeCallDoc.roomCode}
                    </p>
                  )}
                  {activeCallDoc?.roomCode && (
                    <button
                      type="button"
                      onClick={() => openRoomInvite()}
                      className="mt-3 flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/10 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/15"
                    >
                      <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Send invite</span>
                    </button>
                  )}
                </div>
              )}
              {activeCallDoc?.status === 'active' && (
                <div className="absolute bottom-2.5 left-3 rounded-md bg-black/55 px-2 py-1 text-xs font-medium text-white backdrop-blur-sm">
                  {activeCallDoc.callerId === user?.uid
                    ? activeCallDoc.calleeName
                    : activeCallDoc.callerName}
                </div>
              )}
            </div>

            {/* Extra Team Slots (Slots 3..12) */}
            {extraSlotIndices.map((slotIndex) => {
              const member = assignedSlots[slotIndex];
              const isPicking = pickingSlotIndex === slotIndex;
              const assignedElsewhere = new Set(
                Object.entries(assignedSlots)
                  .filter(([k]) => Number(k) !== slotIndex)
                  .map(([, v]) => v.uid)
              );

              return (
                <div
                  key={`team-slot-${slotIndex}`}
                  className={`relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border border-white/10 bg-[#111827] ${
                    isRoomFullscreen ? 'h-full w-full' : 'aspect-video'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleRemoveSlotAt(slotIndex)}
                    aria-label={`Remove slot ${slotIndex + 1}`}
                    title="Remove slot"
                    className="absolute right-1.5 top-1.5 z-10 flex h-6 w-6 items-center justify-center rounded-md bg-black/45 text-slate-300 transition-colors hover:bg-white/15 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>

                  {isPicking ? (
                    <div className="flex h-full flex-col p-3">
                      <div className="flex items-center justify-between pr-8 mb-2">
                        <p className="text-xs font-medium text-slate-200">
                          Assign teammate
                        </p>
                        <button
                          type="button"
                          onClick={() => setPickingSlotIndex(null)}
                          className="text-[11px] text-slate-400 hover:text-white"
                        >
                          Cancel
                        </button>
                      </div>
                      <div className="flex-1 space-y-1 overflow-y-auto pr-1">
                        {friendProfiles.length === 0 ? (
                          <p className="py-4 text-center text-xs text-slate-400">
                            No teammates available yet. Invite via chat room code.
                          </p>
                        ) : (
                          friendProfiles.map((candidate) => {
                            const taken = assignedElsewhere.has(candidate.uid);
                            return (
                              <button
                                key={`slot-${slotIndex}-${candidate.uid}`}
                                type="button"
                                disabled={taken}
                                onClick={() => {
                                  setAssignedSlots((prev) => ({
                                    ...prev,
                                    [slotIndex]: candidate,
                                  }));
                                  setPickingSlotIndex(null);
                                }}
                                className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-white/10 disabled:opacity-40"
                              >
                                {candidate.photoURL && !failedAvatars.has(candidate.uid) ? (
                                  <img
                                    src={candidate.photoURL}
                                    alt={candidate.displayName}
                                    referrerPolicy="no-referrer"
                                    onError={() =>
                                      setFailedAvatars((prev) => new Set(prev).add(candidate.uid))
                                    }
                                    className="h-7 w-7 shrink-0 rounded-full object-cover bg-slate-800"
                                  />
                                ) : (
                                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-700 text-[11px] font-semibold text-white">
                                    {candidate.displayName[0]?.toUpperCase() || 'M'}
                                  </div>
                                )}
                                <div className="min-w-0 flex-1">
                                  <p className="text-xs font-medium text-white truncate">
                                    {candidate.displayName}
                                  </p>
                                  <p className="text-[11px] text-slate-400 truncate">
                                    {taken ? 'In another slot' : candidate.availability}
                                  </p>
                                </div>
                              </button>
                            );
                          })
                        )}
                      </div>
                    </div>
                  ) : member ? (
                    <div className="flex h-full flex-col items-center justify-center px-4 text-center">
                      {member.photoURL && !failedAvatars.has(member.uid) ? (
                        <img
                          src={member.photoURL}
                          alt={member.displayName}
                          referrerPolicy="no-referrer"
                          onError={() =>
                            setFailedAvatars((prev) => new Set(prev).add(member.uid))
                          }
                          className="h-14 w-14 rounded-full object-cover bg-slate-800"
                        />
                      ) : (
                        <div className="flex h-14 w-14 items-center justify-center rounded-full bg-blue-600/30 text-lg font-semibold text-blue-200">
                          {member.displayName[0]?.toUpperCase() || 'M'}
                        </div>
                      )}
                      <p className="mt-2.5 text-sm font-medium text-white truncate max-w-full">
                        {member.displayName}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-400">
                        Waiting to join slot {slotIndex + 1}
                      </p>
                      <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                        {activeCallDoc?.roomCode && (
                          <button
                            type="button"
                            onClick={() => openRoomInvite(member)}
                            className="flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
                          >
                            <Share2 className="h-3 w-3" aria-hidden="true" />
                            <span>Invite</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setAssignedSlots((prev) => {
                              const copy = { ...prev };
                              delete copy[slotIndex];
                              return copy;
                            })
                          }
                          className="rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-white/10"
                        >
                          Clear
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className={`flex h-full flex-col items-center justify-center text-center ${slotCount >= 7 ? 'px-2 py-1' : 'px-3 py-2'}`}>
                      <div className={`flex items-center justify-center rounded-full bg-white/5 text-slate-400 ${slotCount >= 7 ? 'h-8 w-8' : 'h-10 w-10'}`}>
                        <UserPlus className={slotCount >= 7 ? 'h-4 w-4' : 'h-5 w-5'} aria-hidden="true" />
                      </div>
                      <p className={`font-medium text-slate-200 ${slotCount >= 7 ? 'mt-1.5 text-xs' : 'mt-2 text-sm'}`}>
                        Slot {slotIndex + 1}
                      </p>
                      <div className={`flex flex-wrap items-center justify-center gap-1.5 ${slotCount >= 7 ? 'mt-1.5' : 'mt-2.5'}`}>
                        <button
                          type="button"
                          onClick={() => setPickingSlotIndex(slotIndex)}
                          className={`rounded-md border border-white/15 bg-white/10 font-medium text-white hover:bg-white/15 ${slotCount >= 7 ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1.5 text-xs'}`}
                        >
                          Add teammate
                        </button>
                        {activeCallDoc?.roomCode && slotCount < 10 && (
                          <button
                            type="button"
                            onClick={() => openRoomInvite()}
                            className="rounded-md border border-white/10 bg-white/5 px-2 py-1.5 text-xs text-slate-300 hover:bg-white/10"
                          >
                            Invite
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  <div className="absolute bottom-2 left-2 rounded-md bg-black/55 px-2 py-0.5 text-[11px] text-slate-300">
                    Slot {slotIndex + 1}
                  </div>
                </div>
              );
            })}
          </div>

          {mediaNotice && (
            <p className="px-4 pb-2 text-center text-xs text-amber-300">{mediaNotice}</p>
          )}

          {/* Compact Room Control Dock */}
          <div className="flex shrink-0 flex-wrap items-center justify-center gap-2 border-t border-white/10 bg-[#070A12] px-3 py-2">
            <button
              type="button"
              onClick={toggleMic}
              aria-label={micMuted ? 'Unmute microphone' : 'Mute microphone'}
              className={`flex h-9 items-center gap-1.5 rounded-lg px-3 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap ${
                micMuted
                  ? 'bg-amber-600 text-white hover:bg-amber-700'
                  : 'bg-white/10 text-white hover:bg-white/20'
              }`}
            >
              {micMuted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              <span className="hidden sm:inline">{micMuted ? 'Unmute' : 'Mute'}</span>
            </button>

            <button
              type="button"
              onClick={toggleCam}
              aria-label={camOff ? 'Turn camera on' : 'Turn camera off'}
              className={`flex h-9 items-center gap-1.5 rounded-lg px-3 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap ${
                camOff
                  ? 'bg-amber-600 text-white hover:bg-amber-700'
                  : 'bg-white/10 text-white hover:bg-white/20'
              }`}
            >
              {camOff ? <VideoOff className="h-4 w-4" /> : <Video className="h-4 w-4" />}
              <span className="hidden sm:inline">{camOff ? 'Start video' : 'Stop video'}</span>
            </button>

            <div className="flex h-9 items-center rounded-lg border border-white/15 bg-white/5 overflow-hidden">
              <button
                type="button"
                disabled={slotCount <= MIN_ROOM_SLOTS}
                onClick={handleRemoveLastSlot}
                aria-label="Remove slot"
                title="Remove slot"
                className="flex h-full items-center justify-center px-2.5 text-white hover:bg-white/10 disabled:opacity-35"
              >
                <Minus className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                disabled={slotCount >= MAX_ROOM_SLOTS}
                onClick={handleAddSlot}
                className="flex h-full items-center gap-1.5 border-l border-white/10 px-2.5 text-xs sm:text-sm font-medium text-white hover:bg-white/10 disabled:opacity-40 whitespace-nowrap"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>
                  Add slot{' '}
                  <span className="text-[11px] text-slate-400 tabular-nums">
                    {slotCount}/{MAX_ROOM_SLOTS}
                  </span>
                </span>
              </button>
            </div>

            <button
              type="button"
              onClick={handleHangUp}
              className="flex h-9 items-center gap-1.5 rounded-lg bg-red-600 px-3.5 text-xs sm:text-sm font-medium text-white transition-colors hover:bg-red-700 whitespace-nowrap"
            >
              <PhoneOff className="h-4 w-4" aria-hidden="true" />
              <span>Leave</span>
            </button>
          </div>
        </div>
      ) : (
        /* Launch / Join Call Split Hero */
        <div className="grid grid-cols-1 gap-6 overflow-hidden rounded-xl border border-slate-200 bg-white lg:grid-cols-12">
          <div className="flex flex-col justify-center p-6 md:p-8 lg:col-span-6 space-y-5">
            <div>
              <h2 className="font-display text-2xl font-semibold text-slate-900 text-balance">
                Start a video or voice call with friends
              </h2>
              <p className="mt-2 max-w-[52ch] text-sm leading-relaxed text-slate-600">
                Create an instant WebRTC room and share the code in chat, or call a friend directly from your directory.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={starting}
                onClick={() => startCall(null, 'video')}
                className="flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap"
              >
                <Video className="h-4 w-4" aria-hidden="true" />
                <span>{starting ? 'Starting...' : 'New video room'}</span>
              </button>
              <button
                type="button"
                disabled={starting}
                onClick={() => startCall(null, 'audio')}
                className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-5 py-2.5 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
              >
                <Phone className="h-4 w-4" aria-hidden="true" />
                <span>Audio only</span>
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void joinCallByCode(joinCodeInput);
              }}
              className="flex max-w-sm items-center gap-2 pt-2 border-t border-slate-100"
            >
              <input
                type="text"
                value={joinCodeInput}
                onChange={(e) => setJoinCodeInput(e.target.value)}
                placeholder="Enter room code (e.g. room-AB12CD)"
                aria-label="Room code"
                className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-mono text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
              <button
                type="submit"
                disabled={!joinCodeInput.trim() || starting}
                className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
              >
                Join
              </button>
            </form>
          </div>

          <div className="aspect-video lg:col-span-6 lg:aspect-auto lg:min-h-[300px]">
            <img
              src={HERO_CALL_IMAGE}
              alt="Friend smiling on a bright laptop video call"
              referrerPolicy="no-referrer"
              className="h-full w-full object-cover"
            />
          </div>
        </div>
      )}

      {/* Incoming Calls */}
      {visibleIncomingCalls.length > 0 && (
        <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 space-y-3">
          <h3 className="font-display text-sm font-semibold text-blue-900">
            Incoming calls
          </h3>
          {visibleIncomingCalls.map((call) => (
            <div
              key={call.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-blue-100 bg-white p-3"
            >
              <div>
                <p className="text-sm font-semibold text-slate-900">{call.callerName}</p>
                <p className="text-xs text-slate-500">
                  {call.mode === 'video' ? 'Video call' : 'Audio call'} · {call.roomCode}
                </p>
              </div>
              <button
                type="button"
                onClick={() => joinCallByCode(call.roomCode)}
                className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 whitespace-nowrap"
              >
                Answer
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Friend Quick-Dial Directory */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white">
          <div className="border-b border-slate-100 px-5 py-3.5">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Call a friend
            </h3>
          </div>
          <div className="divide-y divide-slate-100">
            {friendProfiles.length === 0 ? (
              <p className="p-5 text-sm text-slate-500">
                {user
                  ? 'No other members available yet. Create a room above and share the code with a friend.'
                  : 'Sign in with Google to see friends and launch direct calls.'}
              </p>
            ) : (
              friendProfiles.map((member) => (
                <div
                  key={member.uid}
                  className="flex items-center justify-between gap-3 px-5 py-3.5"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900 truncate">
                      {member.displayName}
                    </p>
                    <p className="text-xs text-slate-500 truncate">
                      {member.availability} · {member.location || 'Remote'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => startCall(member, 'audio')}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Audio
                    </button>
                    <button
                      type="button"
                      onClick={() => startCall(member, 'video')}
                      className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                    >
                      Video
                    </button>
                  </div>
                </div>
              ))
            )}
            {hasMoreProfiles && onLoadMoreProfiles && (
              <div className="px-5 py-3">
                <button
                  type="button"
                  disabled={loadingProfiles}
                  onClick={onLoadMoreProfiles}
                  className="text-xs font-medium text-blue-600 hover:text-blue-700 disabled:opacity-50"
                >
                  {loadingProfiles ? 'Loading...' : 'Load more friends'}
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Recent Calls */}
        <div className="rounded-xl border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-3.5">
            <h3 className="font-display text-sm font-semibold text-slate-900">
              Recent call rooms
            </h3>
            {user && (
              <div className="flex items-center gap-3">
                {confirmClearHistory ? (
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-slate-500">Clear history?</span>
                    <button
                      type="button"
                      disabled={clearingHistory}
                      onClick={() => void handleClearCallHistory()}
                      className="rounded-md bg-red-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-50"
                    >
                      {clearingHistory ? 'Deleting...' : 'Delete'}
                    </button>
                    <button
                      type="button"
                      disabled={clearingHistory}
                      onClick={() => setConfirmClearHistory(false)}
                      className="text-xs font-medium text-slate-500 hover:text-slate-800"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <>
                    {recentCalls.length > 0 && (
                      <button
                        type="button"
                        disabled={loadingCalls || clearingHistory}
                        onClick={() => setConfirmClearHistory(true)}
                        className="flex items-center gap-1 text-xs font-medium text-red-600 hover:text-red-700 disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Clear history</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={loadingCalls}
                      onClick={() => void loadCallHistory(true)}
                      className="text-xs font-medium text-slate-500 hover:text-slate-800 disabled:opacity-50"
                    >
                      {loadingCalls ? 'Loading...' : 'Refresh'}
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
          <div className="divide-y divide-slate-100">
            {recentCalls.length === 0 ? (
              <p className="p-5 text-sm text-slate-500">
                Your recent video and audio call rooms will appear here.
              </p>
            ) : (
              recentCalls.map((c) => (
                <div
                  key={c.id}
                  className="flex items-center justify-between gap-3 px-5 py-3.5"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900 truncate">
                      {c.calleeName || c.roomCode}
                    </p>
                    <p className="text-xs text-slate-500">
                      <span className="capitalize">{c.mode}</span> ·{' '}
                      <span className="capitalize">{c.status}</span> ·{' '}
                      <span className="font-mono">{c.roomCode}</span>
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {c.status !== 'ended' && (
                      <button
                        type="button"
                        onClick={() => joinCallByCode(c.roomCode)}
                        className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                      >
                        Rejoin
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={deletingCallId === c.id || clearingHistory}
                      onClick={() => void handleDeleteCall(c)}
                      aria-label={`Delete ${c.calleeName || c.roomCode} from call history`}
                      title="Delete from history"
                      className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-500 transition-colors hover:border-red-200 hover:bg-red-50 hover:text-red-600 disabled:opacity-40"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ))
            )}
            {hasMoreCalls && (
              <div className="px-5 py-3">
                <button
                  type="button"
                  disabled={loadingCalls}
                  onClick={() => void loadCallHistory(false)}
                  className="text-xs font-medium text-blue-600 hover:text-blue-700 disabled:opacity-50"
                >
                  {loadingCalls ? 'Loading...' : 'Load more calls'}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
