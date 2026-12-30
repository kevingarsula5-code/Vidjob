import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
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
  where,
  writeBatch,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import {
  Bookmark,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Heart,
  Maximize2,
  MessageCircle,
  Minimize2,
  Pause,
  Play,
  Plus,
  Search,
  Send,
  Share2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { HOST_AVATAR_IMAGE, SAMPLE_VIDEOS } from '../data/seedData';
import {
  clampString,
  db,
  extractYouTubeEmbedUrl,
  formatFriendlyError,
  handleFirestoreError,
  isDirectVideoFile,
  isMissingIndexError,
  LIMITS,
  normalizeUrl,
  OperationType,
} from '../lib/firebase';
import {
  VIDEO_CATEGORIES,
  type SharePayload,
  type VideoCategory,
  type VideoComment,
  type VideoItem,
} from '../types/app';

interface WatchViewProps {
  onShare: (payload: SharePayload) => void;
  onRequireAuth: () => void;
  focusVideoId?: string | null;
}

const VIDEOS_PAGE_SIZE = 12;
const COMMENTS_PAGE_SIZE = 25;

export function WatchView({ onShare, onRequireAuth, focusVideoId }: WatchViewProps) {
  const { user, profile, authReady } = useAuth();
  const [videos, setVideos] = useState<VideoItem[]>([]);
  const [olderVideos, setOlderVideos] = useState<VideoItem[]>([]);
  const [hasMoreVideos, setHasMoreVideos] = useState(false);
  const [loadingMoreVideos, setLoadingMoreVideos] = useState(false);
  const [loading, setLoading] = useState(false);
  const [savedVideoIds, setSavedVideoIds] = useState<Set<string>>(new Set());
  const [likedIds, setLikedIds] = useState<Set<string>>(new Set());
  const [selectedTab, setSelectedTab] = useState<'For You' | 'Saved'>('For You');
  const [selectedCategory, setSelectedCategory] = useState<'All' | VideoCategory>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [isMuted, setIsMuted] = useState(true);
  const [isExpanded, setIsExpanded] = useState(false);
  const [pausedIds, setPausedIds] = useState<Set<string>>(new Set());
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [comments, setComments] = useState<VideoComment[]>([]);
  const [olderComments, setOlderComments] = useState<VideoComment[]>([]);
  const [hasMoreComments, setHasMoreComments] = useState(false);
  const [loadingOlderComments, setLoadingOlderComments] = useState(false);
  const [commentText, setCommentText] = useState('');
  const [postingComment, setPostingComment] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [seeding, setSeeding] = useState(false);
  const [failedThumbs, setFailedThumbs] = useState<Set<string>>(new Set());

  // Add video form state
  const [newTitle, setNewTitle] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newCategory, setNewCategory] = useState<VideoCategory>('Design');
  const [newDuration, setNewDuration] = useState('00:45');
  const [newVideoUrl, setNewVideoUrl] = useState('');
  const [newThumbUrl, setNewThumbUrl] = useState('');
  const [shareToLounge, setShareToLounge] = useState(true);
  const [sendSuccess, setSendSuccess] = useState<string | null>(null);
  const [addingVideo, setAddingVideo] = useState(false);

  const stageRef = useRef<HTMLDivElement>(null);
  const feedRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const slideRefs = useRef<(HTMLElement | null)[]>([]);
  const videoRefs = useRef<Record<string, HTMLVideoElement | null>>({});
  const videosCursorRef = useRef<QueryDocumentSnapshot | null>(null);
  const videosUseIndexRef = useRef(true);
  const commentsCursorRef = useRef<QueryDocumentSnapshot | null>(null);
  const commentsUseIndexRef = useRef(true);
  const loungeExistsRef = useRef(false);

  // Subscribe to newest page of public videos (with fallback if composite index is not deployed yet)
  useEffect(() => {
    setOlderVideos([]);
    setHasMoreVideos(false);
    videosCursorRef.current = null;
    videosUseIndexRef.current = true;
    loungeExistsRef.current = false;

    if (!authReady || !user) {
      setVideos([]);
      return;
    }
    setLoading(true);
    const path = 'videos';
    let cancelled = false;
    let activeUnsub: (() => void) | null = null;

    const attachFallback = () => {
      if (cancelled) return;
      videosUseIndexRef.current = false;
      activeUnsub = onSnapshot(
        query(collection(db, path), where('visibility', '==', 'public'), limit(VIDEOS_PAGE_SIZE)),
        (snap) => {
          const docs = snap.docs;
          videosCursorRef.current = docs.length > 0 ? docs[docs.length - 1] : null;
          setHasMoreVideos(docs.length === VIDEOS_PAGE_SIZE);
          setVideos(docs.map((d) => ({ id: d.id, ...(d.data() as Omit<VideoItem, 'id'>) })));
          setLoading(false);
        },
        (error) => {
          setLoading(false);
          try {
            handleFirestoreError(error, OperationType.LIST, path);
          } catch (wrapped) {
            setActionError(formatFriendlyError(wrapped));
          }
        }
      );
    };

    activeUnsub = onSnapshot(
      query(
        collection(db, path),
        where('visibility', '==', 'public'),
        orderBy('createdAt', 'desc'),
        limit(VIDEOS_PAGE_SIZE)
      ),
      (snap) => {
        const docs = snap.docs;
        videosCursorRef.current = docs.length > 0 ? docs[docs.length - 1] : null;
        setHasMoreVideos(docs.length === VIDEOS_PAGE_SIZE);
        setVideos(docs.map((d) => ({ id: d.id, ...(d.data() as Omit<VideoItem, 'id'>) })));
        setLoading(false);
      },
      (error) => {
        if (isMissingIndexError(error)) {
          attachFallback();
          return;
        }
        setLoading(false);
        try {
          handleFirestoreError(error, OperationType.LIST, path);
        } catch (wrapped) {
          setActionError(formatFriendlyError(wrapped));
        }
      }
    );

    return () => {
      cancelled = true;
      if (activeUnsub) activeUnsub();
    };
  }, [authReady, user]);

  const handleLoadMoreVideos = async () => {
    if (!user || !videosCursorRef.current || loadingMoreVideos) return;
    setLoadingMoreVideos(true);
    try {
      const path = 'videos';
      const q = videosUseIndexRef.current
        ? query(
            collection(db, path),
            where('visibility', '==', 'public'),
            orderBy('createdAt', 'desc'),
            startAfter(videosCursorRef.current),
            limit(VIDEOS_PAGE_SIZE)
          )
        : query(
            collection(db, path),
            where('visibility', '==', 'public'),
            startAfter(videosCursorRef.current),
            limit(VIDEOS_PAGE_SIZE)
          );
      const snap = await getDocs(q);
      const docs = snap.docs;
      videosCursorRef.current = docs.length > 0 ? docs[docs.length - 1] : null;
      setHasMoreVideos(docs.length === VIDEOS_PAGE_SIZE);
      const page = docs.map((d) => ({ id: d.id, ...(d.data() as Omit<VideoItem, 'id'>) }));
      setOlderVideos((prev) => {
        const seen = new Set(prev.map((v) => v.id));
        return [...prev, ...page.filter((v) => !seen.has(v.id))];
      });
    } catch {
      setActionError('Could not load more videos right now.');
    } finally {
      setLoadingMoreVideos(false);
    }
  };

  // Subscribe to saved videos
  useEffect(() => {
    if (!authReady || !user) {
      setSavedVideoIds(new Set());
      return;
    }
    const path = `users/${user.uid}/savedVideos`;
    const unsub = onSnapshot(
      query(collection(db, path), limit(50)),
      (snap) => {
        setSavedVideoIds(new Set(snap.docs.map((d) => d.id)));
      },
      () => {}
    );
    return unsub;
  }, [authReady, user]);

  const combinedVideos = useMemo(() => {
    const mergedLive = [...videos];
    const seenLive = new Set(videos.map((v) => v.id));
    for (const old of olderVideos) {
      if (!seenLive.has(old.id)) {
        mergedLive.push(old);
        seenLive.add(old.id);
      }
    }
    const sortedLive = mergedLive.sort((a, b) => {
      const ta = a.createdAt?.toMillis?.() ?? 0;
      const tb = b.createdAt?.toMillis?.() ?? 0;
      return tb - ta;
    });
    const remainingSamples = SAMPLE_VIDEOS.filter((s) => !seenLive.has(s.id));
    return [...sortedLive, ...remainingSamples];
  }, [olderVideos, videos]);

  const filteredVideos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return combinedVideos.filter((video) => {
      if (selectedTab === 'Saved' && !savedVideoIds.has(video.id)) return false;
      if (selectedCategory !== 'All' && video.category !== selectedCategory) return false;
      if (
        q &&
        !`${video.title} ${video.creatorName} ${video.description} ${video.category}`
          .toLowerCase()
          .includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [combinedVideos, savedVideoIds, searchQuery, selectedCategory, selectedTab]);

  useEffect(() => {
    if (activeIndex >= filteredVideos.length) {
      setActiveIndex(Math.max(0, filteredVideos.length - 1));
    }
  }, [activeIndex, filteredVideos.length]);

  useEffect(() => {
    if (!focusVideoId) return;
    const idx = filteredVideos.findIndex((v) => v.id === focusVideoId);
    if (idx >= 0) {
      setActiveIndex(idx);
      slideRefs.current[idx]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [filteredVideos, focusVideoId]);

  const activeVideo = filteredVideos[activeIndex] || null;

  // Observe active vertical slide
  useEffect(() => {
    const root = feedRef.current;
    if (!root || filteredVideos.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        let bestIdx = -1;
        let bestRatio = 0;
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio > bestRatio) {
            const idx = Number((entry.target as HTMLElement).dataset.index);
            if (!Number.isNaN(idx)) {
              bestIdx = idx;
              bestRatio = entry.intersectionRatio;
            }
          }
        }
        if (bestIdx >= 0 && bestRatio >= 0.55) {
          setActiveIndex(bestIdx);
        }
      },
      { root, threshold: [0.55, 0.75, 0.9] }
    );

    slideRefs.current.forEach((el) => {
      if (el) observer.observe(el);
    });

    return () => observer.disconnect();
  }, [filteredVideos]);

  // Auto-play active direct video
  useEffect(() => {
    filteredVideos.forEach((video, idx) => {
      const el = videoRefs.current[video.id];
      if (!el) return;
      el.muted = isMuted;
      if (idx === activeIndex && !pausedIds.has(video.id)) {
        void el.play().catch(() => {});
      } else {
        el.pause();
      }
    });
  }, [activeIndex, filteredVideos, isMuted, pausedIds]);

  const scrollToIndex = useCallback(
    (nextIndex: number) => {
      const clamped = Math.max(0, Math.min(filteredVideos.length - 1, nextIndex));
      setActiveIndex(clamped);
      slideRefs.current[clamped]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    },
    [filteredVideos.length]
  );

  // Sync browser fullscreen exits
  useEffect(() => {
    const handleFsChange = () => {
      if (!document.fullscreenElement) {
        setIsExpanded(false);
      }
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  const toggleFullscreen = async () => {
    const next = !isExpanded;
    setIsExpanded(next);
    try {
      if (next && stageRef.current && stageRef.current.requestFullscreen) {
        await stageRef.current.requestFullscreen();
      } else if (!next && document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch {
      // Fallback CSS fixed inset-0 full-screen still works when browser blocks native fullscreen
    }
  };

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || showAddModal) return;
      if (e.key === 'ArrowDown' || e.key === 'j') {
        e.preventDefault();
        scrollToIndex(activeIndex + 1);
      } else if (e.key === 'ArrowUp' || e.key === 'k') {
        e.preventDefault();
        scrollToIndex(activeIndex - 1);
      } else if (e.key === 'Escape' && isExpanded) {
        setIsExpanded(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeIndex, isExpanded, scrollToIndex, showAddModal]);

  // Lazy-load comments only while the comments drawer is open
  useEffect(() => {
    setOlderComments([]);
    setHasMoreComments(false);
    commentsCursorRef.current = null;
    commentsUseIndexRef.current = true;

    if (!commentsOpen || !authReady || !user || !activeVideo || activeVideo.isSample) {
      setComments([]);
      return;
    }
    const path = `videos/${activeVideo.id}/comments`;
    let cancelled = false;
    let activeUnsub: (() => void) | null = null;

    const attachFallback = () => {
      if (cancelled) return;
      commentsUseIndexRef.current = false;
      activeUnsub = onSnapshot(
        query(collection(db, path), where('visibility', '==', 'public'), limit(COMMENTS_PAGE_SIZE)),
        (snap) => {
          const docs = snap.docs;
          commentsCursorRef.current = docs.length > 0 ? docs[docs.length - 1] : null;
          setHasMoreComments(docs.length === COMMENTS_PAGE_SIZE);
          setComments(
            docs.map((d) => ({ id: d.id, ...(d.data() as Omit<VideoComment, 'id'>) }))
          );
        },
        () => setComments([])
      );
    };

    activeUnsub = onSnapshot(
      query(
        collection(db, path),
        where('visibility', '==', 'public'),
        orderBy('createdAt', 'desc'),
        limit(COMMENTS_PAGE_SIZE)
      ),
      (snap) => {
        const docs = snap.docs;
        commentsCursorRef.current = docs.length > 0 ? docs[docs.length - 1] : null;
        setHasMoreComments(docs.length === COMMENTS_PAGE_SIZE);
        setComments(
          [...docs]
            .reverse()
            .map((d) => ({ id: d.id, ...(d.data() as Omit<VideoComment, 'id'>) }))
        );
      },
      (err) => {
        if (isMissingIndexError(err)) {
          attachFallback();
          return;
        }
        setComments([]);
      }
    );

    return () => {
      cancelled = true;
      if (activeUnsub) activeUnsub();
    };
  }, [activeVideo, authReady, commentsOpen, user]);

  const handleLoadOlderComments = async () => {
    if (!user || !activeVideo || !commentsCursorRef.current || loadingOlderComments) return;
    setLoadingOlderComments(true);
    try {
      const path = `videos/${activeVideo.id}/comments`;
      const q = commentsUseIndexRef.current
        ? query(
            collection(db, path),
            where('visibility', '==', 'public'),
            orderBy('createdAt', 'desc'),
            startAfter(commentsCursorRef.current),
            limit(COMMENTS_PAGE_SIZE)
          )
        : query(
            collection(db, path),
            where('visibility', '==', 'public'),
            startAfter(commentsCursorRef.current),
            limit(COMMENTS_PAGE_SIZE)
          );
      const snap = await getDocs(q);
      const docs = snap.docs;
      commentsCursorRef.current = docs.length > 0 ? docs[docs.length - 1] : null;
      setHasMoreComments(docs.length === COMMENTS_PAGE_SIZE);
      const page = [...docs]
        .reverse()
        .map((d) => ({ id: d.id, ...(d.data() as Omit<VideoComment, 'id'>) }));
      setOlderComments((prev) => {
        const seen = new Set(prev.map((c) => c.id));
        return [...page.filter((c) => !seen.has(c.id)), ...prev];
      });
    } catch {
      setActionError('Could not load older comments.');
    } finally {
      setLoadingOlderComments(false);
    }
  };

  const displayedComments = useMemo(() => {
    if (olderComments.length === 0) return comments;
    const liveIds = new Set(comments.map((c) => c.id));
    return [...olderComments.filter((c) => !liveIds.has(c.id)), ...comments];
  }, [comments, olderComments]);

  const togglePlayPause = (videoId: string) => {
    setPausedIds((prev) => {
      const next = new Set(prev);
      const el = videoRefs.current[videoId];
      if (next.has(videoId)) {
        next.delete(videoId);
        if (el) void el.play().catch(() => {});
      } else {
        next.add(videoId);
        if (el) el.pause();
      }
      return next;
    });
  };

  const toggleLike = (videoId: string) => {
    setLikedIds((prev) => {
      const next = new Set(prev);
      if (next.has(videoId)) next.delete(videoId);
      else next.add(videoId);
      return next;
    });
  };

  const handleToggleSave = async (video: VideoItem) => {
    if (!user) {
      onRequireAuth();
      return;
    }
    const path = `users/${user.uid}/savedVideos/${video.id}`;
    const ref = doc(db, 'users', user.uid, 'savedVideos', video.id);
    try {
      if (savedVideoIds.has(video.id)) {
        await deleteDoc(ref);
      } else {
        await setDoc(ref, {
          userId: user.uid,
          itemId: video.id,
          savedAt: serverTimestamp(),
        });
      }
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.WRITE, path);
      } catch (wrapped) {
        setActionError(formatFriendlyError(wrapped));
      }
    }
  };

  const handleLoadSamples = async () => {
    if (!user) {
      onRequireAuth();
      return;
    }
    setSeeding(true);
    setActionError(null);
    try {
      const batch = writeBatch(db);
      for (const sample of SAMPLE_VIDEOS) {
        batch.set(doc(db, 'videos', sample.id), {
          title: sample.title,
          description: sample.description,
          creatorId: user.uid,
          creatorName: sample.creatorName,
          category: sample.category,
          duration: sample.duration,
          videoUrl: sample.videoUrl,
          thumbnailUrl: sample.thumbnailUrl,
          visibility: 'public',
          createdAt: serverTimestamp(),
        });
      }
      await batch.commit();
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.WRITE, 'videos');
      } catch (wrapped) {
        setActionError(formatFriendlyError(wrapped));
      }
    } finally {
      setSeeding(false);
    }
  };

  const handlePostComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    if (!activeVideo || !commentText.trim()) return;
    setPostingComment(true);
    setActionError(null);
    try {
      const targetVideoId = activeVideo.id;
      const authorName = clampString(
        profile?.displayName || user.displayName || 'vidjob Member',
        LIMITS.displayName
      );
      const commentData = {
        videoId: targetVideoId,
        authorId: user.uid,
        authorName,
        text: clampString(commentText, LIMITS.commentText),
        visibility: 'public',
        createdAt: serverTimestamp(),
      };

      if (activeVideo.isSample) {
        const batch = writeBatch(db);
        batch.set(doc(db, 'videos', targetVideoId), {
          title: activeVideo.title,
          description: activeVideo.description,
          creatorId: user.uid,
          creatorName: activeVideo.creatorName,
          category: activeVideo.category,
          duration: activeVideo.duration,
          videoUrl: activeVideo.videoUrl,
          thumbnailUrl: activeVideo.thumbnailUrl,
          visibility: 'public',
          createdAt: serverTimestamp(),
        });
        batch.set(doc(collection(db, 'videos', targetVideoId, 'comments')), commentData);
        await batch.commit();
      } else {
        await addDoc(collection(db, 'videos', targetVideoId, 'comments'), commentData);
      }
      setCommentText('');
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.CREATE, `videos/${activeVideo.id}/comments`);
      } catch (wrapped) {
        setActionError(formatFriendlyError(wrapped));
      }
    } finally {
      setPostingComment(false);
    }
  };

  const handleAddVideo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    const cleanUrl = normalizeUrl(newVideoUrl, LIMITS.url);
    if (!newTitle.trim() || !cleanUrl) {
      setActionError('Please enter a title and a valid http:// or https:// video URL.');
      return;
    }
    setAddingVideo(true);
    setActionError(null);
    setSendSuccess(null);
    try {
      const creatorName = clampString(
        profile?.displayName || user.displayName || 'vidjob Member',
        LIMITS.displayName
      );
      const titleClean = clampString(newTitle, LIMITS.videoTitle);
      const durationClean = clampString(newDuration || '00:45', LIMITS.videoDuration);

      const videoRef = doc(collection(db, 'videos'));
      const batch = writeBatch(db);
      batch.set(videoRef, {
        title: titleClean,
        description: clampString(newDescription, LIMITS.videoDescription),
        creatorId: user.uid,
        creatorName,
        category: newCategory,
        duration: durationClean,
        videoUrl: cleanUrl,
        thumbnailUrl: normalizeUrl(
          newThumbUrl || SAMPLE_VIDEOS[0].thumbnailUrl,
          LIMITS.url
        ),
        visibility: 'public',
        createdAt: serverTimestamp(),
      });

      if (shareToLounge) {
        const loungeRef = doc(db, 'conversations', 'community-lounge');
        const msgRef = doc(collection(db, 'conversations', 'community-lounge', 'messages'));
        const msgText = clampString(
          `Shared a new video: "${titleClean}"`,
          LIMITS.messageText
        );
        const lastText = clampString(msgText, LIMITS.lastMessageText);

        if (!loungeExistsRef.current) {
          const loungeSnap = await getDoc(loungeRef);
          if (!loungeSnap.exists()) {
            batch.set(loungeRef, {
              title: 'Community Lounge',
              kind: 'lounge',
              participantIds: [user.uid],
              lastMessageText: lastText,
              lastMessageSender: creatorName,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } else {
            batch.update(loungeRef, {
              lastMessageText: lastText,
              lastMessageSender: creatorName,
              updatedAt: serverTimestamp(),
            });
          }
          loungeExistsRef.current = true;
        } else {
          batch.update(loungeRef, {
            lastMessageText: lastText,
            lastMessageSender: creatorName,
            updatedAt: serverTimestamp(),
          });
        }

        batch.set(msgRef, {
          conversationId: 'community-lounge',
          senderId: user.uid,
          senderName: creatorName,
          text: msgText,
          shareType: 'video',
          shareRefId: videoRef.id,
          shareTitle: clampString(titleClean, LIMITS.shareTitle),
          shareSubtitle: clampString(`${newCategory} · ${durationClean}`, LIMITS.shareSubtitle),
          createdAt: serverTimestamp(),
        });
      }

      await batch.commit();

      setNewTitle('');
      setNewDescription('');
      setNewVideoUrl('');
      setNewThumbUrl('');
      setSelectedTab('For You');
      setSelectedCategory('All');
      setSearchQuery('');
      setActiveIndex(0);
      setShowAddModal(false);
      setSendSuccess(
        shareToLounge
          ? 'Video sent to the public feed and Community Lounge.'
          : 'Video sent — everyone can see it in the feed now.'
      );
      window.setTimeout(() => setSendSuccess(null), 4000);
      feedRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.CREATE, 'videos');
      } catch (wrapped) {
        setActionError(formatFriendlyError(wrapped));
      }
    } finally {
      setAddingVideo(false);
    }
  };

  const toHandle = (name: string) =>
    `@${name.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 18) || 'creator'}`;

  return (
    <div
      ref={stageRef}
      className={
        isExpanded
          ? 'fixed inset-0 z-50 flex flex-col bg-black text-white'
          : 'relative flex h-full w-full flex-col bg-black text-white'
      }
    >
      {/* Floating overlay header with For You/Saved, Topic, Search icon toggle, Post & Fullscreen */}
      <div className="absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-2 bg-gradient-to-b from-black/80 via-black/45 to-transparent px-3 py-3 sm:px-5">
        {searchOpen ? (
          <div className="flex w-full items-center gap-2">
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-white/60"
                aria-hidden="true"
              />
              <input
                ref={searchInputRef}
                autoFocus
                type="search"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setActiveIndex(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setSearchOpen(false);
                  }
                }}
                placeholder="Search videos or creators..."
                aria-label="Search videos"
                className="w-full rounded-full border border-white/25 bg-black/75 py-2 pl-10 pr-9 text-sm text-white placeholder:text-white/60 backdrop-blur-md focus:border-white/50 focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setActiveIndex(0);
                    searchInputRef.current?.focus();
                  }}
                  aria-label="Clear search"
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-white/60 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => setSearchOpen(false)}
              className="rounded-full bg-black/55 px-3.5 py-2 text-xs font-medium text-white backdrop-blur-md hover:bg-white/15 whitespace-nowrap shrink-0"
            >
              Done
            </button>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-0.5 rounded-full bg-black/50 p-1 backdrop-blur-md border border-white/10">
                {(['For You', 'Saved'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => {
                      setSelectedTab(tab);
                      setActiveIndex(0);
                    }}
                    className={`rounded-full px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                      selectedTab === tab
                        ? 'bg-white text-slate-900'
                        : 'text-white/80 hover:text-white'
                    }`}
                  >
                    {tab}
                  </button>
                ))}
              </div>

              <select
                aria-label="Filter videos by topic"
                value={selectedCategory}
                onChange={(e) => {
                  setSelectedCategory(e.target.value as 'All' | VideoCategory);
                  setActiveIndex(0);
                }}
                className="hidden sm:block rounded-full border border-white/15 bg-black/50 px-3 py-1.5 text-xs font-medium text-white backdrop-blur-md focus:border-white/40 focus:outline-none"
              >
                <option value="All" className="bg-slate-900 text-white">
                  All topics
                </option>
                {VIDEO_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat} className="bg-slate-900 text-white">
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            {/* Right icon controls */}
            <div className="flex items-center gap-2 shrink-0">
              {user && videos.length === 0 && !loading && (
                <button
                  type="button"
                  onClick={handleLoadSamples}
                  disabled={seeding}
                  className="hidden md:inline-flex rounded-full border border-white/15 bg-black/50 px-3 py-1.5 text-xs font-medium text-white/90 backdrop-blur-md hover:bg-white/15 whitespace-nowrap disabled:opacity-60"
                >
                  {seeding ? 'Saving...' : 'Save feed'}
                </button>
              )}
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                aria-label="Open video search"
                className={`flex h-9 w-9 items-center justify-center rounded-full border backdrop-blur-md transition-colors ${
                  searchQuery
                    ? 'border-white bg-white text-slate-900'
                    : 'border-white/15 bg-black/50 text-white hover:bg-white/15'
                }`}
              >
                <Search className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => (user ? setShowAddModal(true) : onRequireAuth())}
                className="flex items-center gap-1 rounded-full bg-white px-3.5 py-2 text-xs font-semibold text-slate-900 transition-colors hover:bg-slate-200 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Send video</span>
              </button>
              <button
                type="button"
                onClick={() => void toggleFullscreen()}
                aria-label={isExpanded ? 'Exit full screen' : 'Enter full screen'}
                className="flex h-9 w-9 items-center justify-center rounded-full border border-white/15 bg-black/50 text-white backdrop-blur-md transition-colors hover:bg-white/15"
              >
                {isExpanded ? (
                  <Minimize2 className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Maximize2 className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
          </>
        )}
      </div>

      {sendSuccess && (
        <div className="absolute left-1/2 top-16 z-30 flex -translate-x-1/2 items-center gap-2 rounded-full border border-emerald-400/30 bg-emerald-950/90 px-4 py-2 text-xs font-medium text-emerald-100 backdrop-blur-md whitespace-nowrap">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{sendSuccess}</span>
        </div>
      )}

      {actionError && (
        <div className="absolute left-1/2 top-20 z-30 flex -translate-x-1/2 items-center gap-3 rounded-lg border border-red-400/30 bg-red-950/90 px-4 py-2 text-xs text-red-100 backdrop-blur-md">
          <span>{actionError}</span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="font-semibold underline whitespace-nowrap"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Full-screen Vertical Snap Feed */}
      {filteredVideos.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
          <p className="font-display text-lg font-semibold text-white">
            {searchQuery
              ? `No videos found for "${searchQuery}"`
              : selectedTab === 'Saved'
                ? 'No saved videos yet'
                : 'No videos for this topic'}
          </p>
          <p className="mt-1.5 max-w-sm text-sm text-white/60">
            Try another search term, switch topics, or post a new video.
          </p>
          <button
            type="button"
            onClick={() => {
              setSelectedTab('For You');
              setSelectedCategory('All');
              setSearchQuery('');
            }}
            className="mt-4 rounded-full bg-white px-5 py-2 text-xs font-semibold text-slate-900 hover:bg-slate-200"
          >
            Reset feed
          </button>
        </div>
      ) : (
        <div className="relative flex h-full w-full flex-1 overflow-hidden">
          <div
            ref={feedRef}
            className="h-full w-full flex-1 snap-y snap-mandatory overflow-y-auto scroll-smooth [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            {filteredVideos.map((video, idx) => {
              const youtubeEmbed = extractYouTubeEmbedUrl(video.videoUrl);
              const directVideo = isDirectVideoFile(video.videoUrl);
              const isPaused = pausedIds.has(video.id);
              const isLiked = likedIds.has(video.id);
              const isSaved = savedVideoIds.has(video.id);
              const isCurrent = idx === activeIndex;

              return (
                <article
                  key={video.id}
                  data-index={idx}
                  ref={(el) => {
                    slideRefs.current[idx] = el;
                  }}
                  className="relative flex h-full w-full snap-start snap-always items-center justify-center overflow-hidden bg-black"
                >
                  {/* Full-bleed video surface */}
                  {youtubeEmbed ? (
                    <iframe
                      title={video.title}
                      src={`${youtubeEmbed}?autoplay=${isCurrent ? 1 : 0}&mute=${isMuted ? 1 : 0}&loop=1&controls=1&rel=0`}
                      className="h-full w-full"
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                      allowFullScreen
                    />
                  ) : directVideo ? (
                    <button
                      type="button"
                      onClick={() => togglePlayPause(video.id)}
                      aria-label={isPaused ? 'Play video' : 'Pause video'}
                      className="relative block h-full w-full focus:outline-none"
                    >
                      <video
                        ref={(el) => {
                          videoRefs.current[video.id] = el;
                        }}
                        src={video.videoUrl}
                        poster={failedThumbs.has(video.id) ? undefined : video.thumbnailUrl}
                        loop
                        playsInline
                        muted={isMuted}
                        preload="metadata"
                        className="h-full w-full object-cover"
                      />
                      {isPaused && (
                        <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25">
                          <span className="flex h-16 w-16 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-sm">
                            <Play className="h-7 w-7 translate-x-0.5 fill-white" aria-hidden="true" />
                          </span>
                        </span>
                      )}
                    </button>
                  ) : (
                    <div className="relative flex h-full w-full items-center justify-center bg-slate-950">
                      {!failedThumbs.has(video.id) && video.thumbnailUrl && (
                        <img
                          src={video.thumbnailUrl}
                          alt={video.title}
                          referrerPolicy="no-referrer"
                          onError={() =>
                            setFailedThumbs((prev) => new Set(prev).add(video.id))
                          }
                          className="h-full w-full object-cover opacity-80"
                        />
                      )}
                      <a
                        href={video.videoUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="absolute flex items-center gap-2 rounded-full bg-white px-5 py-2.5 text-sm font-medium text-slate-900 shadow-lg hover:bg-slate-100"
                      >
                        <ExternalLink className="h-4 w-4" aria-hidden="true" />
                        <span>Watch video</span>
                      </a>
                    </div>
                  )}

                  {/* Bottom measured scrim */}
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 h-64 bg-gradient-to-t from-black/85 via-black/40 to-transparent" />

                  {/* Bottom-left creator & caption */}
                  <div className="absolute bottom-6 left-4 right-20 sm:left-6 max-w-xl space-y-1.5 text-white">
                    <div className="flex items-center gap-2 text-xs text-white/85">
                      <span className="text-sm font-semibold text-white">
                        {toHandle(video.creatorName)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{video.category}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{video.duration}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums text-white/65">
                        {idx + 1}/{filteredVideos.length}
                      </span>
                    </div>
                    <h2 className="font-display text-lg sm:text-xl font-semibold leading-snug text-white">
                      {video.title}
                    </h2>
                    <p className="line-clamp-2 text-sm leading-relaxed text-white/85">
                      {video.description}
                    </p>
                  </div>

                  {/* Right-side vertical TikTok action rail */}
                  <div className="absolute bottom-6 right-3 sm:right-5 flex flex-col items-center gap-4 text-white">
                    <div className="h-11 w-11 overflow-hidden rounded-full border-2 border-white/90 bg-slate-800">
                      <img
                        src={HOST_AVATAR_IMAGE}
                        alt={video.creatorName}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    </div>

                    <button
                      type="button"
                      onClick={() => toggleLike(video.id)}
                      aria-label={isLiked ? 'Unlike video' : 'Like video'}
                      className="flex flex-col items-center gap-1 focus:outline-none"
                    >
                      <span
                        className={`flex h-11 w-11 items-center justify-center rounded-full backdrop-blur-md transition-transform active:scale-90 ${
                          isLiked
                            ? 'bg-rose-500 text-white'
                            : 'bg-black/45 text-white hover:bg-black/65'
                        }`}
                      >
                        <Heart
                          className={`h-5 w-5 ${isLiked ? 'fill-white' : ''}`}
                          aria-hidden="true"
                        />
                      </span>
                      <span className="font-mono text-[11px] font-medium tabular-nums">
                        {isLiked ? 1 : 0}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setCommentsOpen((prev) => !prev)}
                      aria-label="Toggle comments"
                      className="flex flex-col items-center gap-1 focus:outline-none"
                    >
                      <span className="flex h-11 w-11 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-md hover:bg-black/65">
                        <MessageCircle className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <span className="font-mono text-[11px] font-medium tabular-nums">
                        {isCurrent ? comments.length : 0}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleToggleSave(video)}
                      aria-label={isSaved ? 'Remove from saved' : 'Save video'}
                      className="flex flex-col items-center gap-1 focus:outline-none"
                    >
                      <span
                        className={`flex h-11 w-11 items-center justify-center rounded-full backdrop-blur-md ${
                          isSaved
                            ? 'bg-blue-600 text-white'
                            : 'bg-black/45 text-white hover:bg-black/65'
                        }`}
                      >
                        <Bookmark
                          className={`h-5 w-5 ${isSaved ? 'fill-white' : ''}`}
                          aria-hidden="true"
                        />
                      </span>
                      <span className="text-[11px] font-medium">
                        {isSaved ? 'Saved' : 'Save'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        user
                          ? onShare({
                              shareType: 'video',
                              shareRefId: video.id,
                              shareTitle: video.title,
                              shareSubtitle: `${video.category} · ${video.duration}`,
                              defaultMessage: `Watch "${video.title}" on vidjob!`,
                            })
                          : onRequireAuth()
                      }
                      aria-label="Share video to chat"
                      className="flex flex-col items-center gap-1 focus:outline-none"
                    >
                      <span className="flex h-11 w-11 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-md hover:bg-black/65">
                        <Share2 className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <span className="text-[11px] font-medium">Share</span>
                    </button>

                    {directVideo && (
                      <button
                        type="button"
                        onClick={() => togglePlayPause(video.id)}
                        aria-label={isPaused ? 'Play' : 'Pause'}
                        className="flex h-10 w-10 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-md hover:bg-black/65"
                      >
                        {isPaused ? (
                          <Play className="h-4 w-4 translate-x-0.5" aria-hidden="true" />
                        ) : (
                          <Pause className="h-4 w-4" aria-hidden="true" />
                        )}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setIsMuted((prev) => !prev)}
                      aria-label={isMuted ? 'Unmute video' : 'Mute video'}
                      className="flex h-10 w-10 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-md hover:bg-black/65"
                    >
                      {isMuted ? (
                        <VolumeX className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Volume2 className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>

                  {/* Subtle desktop prev/next arrows centered on right edge */}
                  {filteredVideos.length > 1 && (
                    <div className="hidden md:flex absolute right-5 top-1/2 -translate-y-1/2 flex-col items-center gap-2">
                      <button
                        type="button"
                        onClick={() => scrollToIndex(activeIndex - 1)}
                        disabled={activeIndex === 0}
                        aria-label="Previous video"
                        className="flex h-10 w-10 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-md transition-colors hover:bg-black/70 disabled:opacity-30"
                      >
                        <ChevronUp className="h-5 w-5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => scrollToIndex(activeIndex + 1)}
                        disabled={activeIndex >= filteredVideos.length - 1}
                        aria-label="Next video"
                        className="flex h-10 w-10 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-md transition-colors hover:bg-black/70 disabled:opacity-30"
                      >
                        <ChevronDown className="h-5 w-5" aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
            {hasMoreVideos && selectedTab === 'For You' && (
              <div className="flex h-36 w-full snap-start items-center justify-center bg-black">
                <button
                  type="button"
                  disabled={loadingMoreVideos}
                  onClick={() => void handleLoadMoreVideos()}
                  className="rounded-full border border-white/25 bg-white/10 px-6 py-2.5 text-sm font-medium text-white backdrop-blur-md hover:bg-white/20 disabled:opacity-60"
                >
                  {loadingMoreVideos ? 'Loading videos...' : 'Load more videos'}
                </button>
              </div>
            )}
          </div>

          {/* Comments slide-out drawer */}
          {commentsOpen && activeVideo && (
            <div className="fixed inset-x-0 bottom-14 top-1/3 z-40 flex flex-col rounded-t-2xl border border-slate-200 bg-white text-slate-900 lg:static lg:h-full lg:w-80 lg:shrink-0 lg:rounded-none lg:border-y-0 lg:border-r-0 lg:border-l lg:border-white/10">
              <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3.5">
                <div className="flex items-center gap-2">
                  <h3 className="font-display text-sm font-semibold text-slate-900">
                    Comments
                  </h3>
                  <span className="font-mono text-xs text-slate-400 tabular-nums">
                    {displayedComments.length}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setCommentsOpen(false)}
                  aria-label="Close comments"
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="flex-1 space-y-3 overflow-y-auto p-4">
                {hasMoreComments && (
                  <button
                    type="button"
                    disabled={loadingOlderComments}
                    onClick={() => void handleLoadOlderComments()}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                  >
                    {loadingOlderComments ? 'Loading...' : 'Load older comments'}
                  </button>
                )}
                {displayedComments.length === 0 ? (
                  <p className="text-sm text-slate-500">
                    {user
                      ? 'Be the first to leave a comment on this video.'
                      : 'Sign in with Google to post comments.'}
                  </p>
                ) : (
                  displayedComments.map((comment) => (
                    <div
                      key={comment.id}
                      className="space-y-0.5 border-b border-slate-100 pb-3 last:border-b-0"
                    >
                      <p className="text-xs font-semibold text-slate-900">
                        {comment.authorName}
                      </p>
                      <p className="text-sm leading-relaxed text-slate-700">{comment.text}</p>
                    </div>
                  ))
                )}
              </div>

              <form
                onSubmit={handlePostComment}
                className="flex items-center gap-2 border-t border-slate-100 bg-slate-50 p-3"
              >
                <input
                  type="text"
                  maxLength={LIMITS.commentText}
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  placeholder="Add comment..."
                  aria-label="Add comment"
                  className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                />
                <button
                  type="submit"
                  disabled={postingComment || !commentText.trim()}
                  className="rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                >
                  Post
                </button>
              </form>
            </div>
          )}
        </div>
      )}

      {/* Send Public Video Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 text-slate-900">
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-xl border border-slate-200 bg-white p-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="font-display text-lg font-semibold text-slate-900">
                  Send a video for everyone
                </h2>
                <p className="mt-1 text-sm text-slate-500">
                  Paste any YouTube, YouTube Shorts, Vimeo, or direct MP4 link. Everyone on vidjob will see it in the feed.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                aria-label="Close send video dialog"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleAddVideo} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700" htmlFor="vid-url">
                  Video URL (YouTube, Shorts, Vimeo, or MP4)
                </label>
                <input
                  id="vid-url"
                  type="url"
                  required
                  maxLength={LIMITS.url}
                  value={newVideoUrl}
                  onChange={(e) => setNewVideoUrl(e.target.value)}
                  placeholder="https://youtube.com/shorts/... or https://.../video.mp4"
                  className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                />
              </div>

              {/* Instant Preview */}
              {newVideoUrl &&
                (() => {
                  const previewEmbed = extractYouTubeEmbedUrl(newVideoUrl);
                  const previewMp4 = isDirectVideoFile(newVideoUrl);
                  if (!previewEmbed && !previewMp4) return null;
                  return (
                    <div className="overflow-hidden rounded-lg border border-slate-200 bg-black aspect-video">
                      {previewEmbed ? (
                        <iframe
                          title="Video preview"
                          src={previewEmbed}
                          className="h-full w-full"
                          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                          allowFullScreen
                        />
                      ) : (
                        <video
                          src={newVideoUrl}
                          controls
                          playsInline
                          className="h-full w-full object-cover"
                        />
                      )}
                    </div>
                  );
                })()}

              <div>
                <label className="block text-xs font-medium text-slate-700" htmlFor="vid-title">
                  Caption / title
                </label>
                <input
                  id="vid-title"
                  required
                  maxLength={LIMITS.videoTitle}
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="Day in the life at a remote product team"
                  className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700" htmlFor="vid-cat">
                    Topic
                  </label>
                  <select
                    id="vid-cat"
                    value={newCategory}
                    onChange={(e) => setNewCategory(e.target.value as VideoCategory)}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  >
                    {VIDEO_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700" htmlFor="vid-dur">
                    Duration
                  </label>
                  <input
                    id="vid-dur"
                    maxLength={LIMITS.videoDuration}
                    value={newDuration}
                    onChange={(e) => setNewDuration(e.target.value)}
                    placeholder="00:45"
                    className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-mono tabular-nums text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700" htmlFor="vid-desc">
                  Description (optional)
                </label>
                <textarea
                  id="vid-desc"
                  rows={2}
                  maxLength={LIMITS.videoDescription}
                  value={newDescription}
                  onChange={(e) => setNewDescription(e.target.value)}
                  placeholder="Short note about this video..."
                  className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700" htmlFor="vid-thumb">
                  Cover image URL (optional)
                </label>
                <input
                  id="vid-thumb"
                  maxLength={LIMITS.url}
                  value={newThumbUrl}
                  onChange={(e) => setNewThumbUrl(e.target.value)}
                  placeholder="https://..."
                  className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                />
              </div>

              <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={shareToLounge}
                  onChange={(e) => setShareToLounge(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                />
                <span>Also announce in Community Lounge chat so everyone sees it</span>
              </label>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={addingVideo}
                  className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-5 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-60"
                >
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{addingVideo ? 'Sending...' : 'Send video'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
