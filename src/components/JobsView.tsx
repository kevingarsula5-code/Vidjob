import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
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
  type QueryConstraint,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import {
  Bookmark,
  CheckCircle2,
  MapPin,
  Plus,
  Search,
  Share2,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { SAMPLE_JOBS } from '../data/seedData';
import {
  clampString,
  db,
  formatFriendlyError,
  handleFirestoreError,
  isMissingIndexError,
  LIMITS,
  normalizeUrl,
  OperationType,
} from '../lib/firebase';
import {
  COUNTRIES,
  EMPLOYMENT_TYPES,
  INDUSTRIES,
  LOCATIONS,
  WORK_MODES,
  type ApplicationStatus,
  type EmploymentType,
  type Industry,
  type JobApplication,
  type JobLocation,
  type JobPosting,
  type SharePayload,
  type WorkMode,
} from '../types/app';

interface JobsViewProps {
  onShare: (payload: SharePayload) => void;
  onRequireAuth: () => void;
  focusJobId?: string | null;
}

type JobsSubTab = 'browse' | 'saved' | 'applications' | 'posted';

const STATUS_LABEL: Record<ApplicationStatus, string> = {
  applied: 'Applied',
  reviewing: 'In review',
  interview: 'Interview',
  offer: 'Offer',
  withdrawn: 'Withdrawn',
};

const JOBS_PAGE_SIZE = 20;
const APPS_PAGE_SIZE = 20;

export function JobsView({ onShare, onRequireAuth, focusJobId }: JobsViewProps) {
  const { user, profile, authReady } = useAuth();
  const [subTab, setSubTab] = useState<JobsSubTab>('browse');
  const [jobs, setJobs] = useState<JobPosting[]>([]);
  const [hasMoreJobs, setHasMoreJobs] = useState(false);
  const [loadingJobs, setLoadingJobs] = useState(false);
  const [loadingMoreJobs, setLoadingMoreJobs] = useState(false);
  const [savedJobIds, setSavedJobIds] = useState<Set<string>>(new Set());
  const [myApplications, setMyApplications] = useState<JobApplication[]>([]);
  const [olderMyApps, setOlderMyApps] = useState<JobApplication[]>([]);
  const [hasMoreMyApps, setHasMoreMyApps] = useState(false);
  const [loadingMoreMyApps, setLoadingMoreMyApps] = useState(false);
  const [receivedApplications, setReceivedApplications] = useState<JobApplication[]>([]);
  const [hasMoreReceivedApps, setHasMoreReceivedApps] = useState(false);
  const [loadingReceivedApps, setLoadingReceivedApps] = useState(false);

  const jobsCursorRef = useRef<QueryDocumentSnapshot | null>(null);
  const jobsUseIndexRef = useRef(true);
  const myAppsCursorRef = useRef<QueryDocumentSnapshot | null>(null);
  const myAppsUseIndexRef = useRef(true);
  const receivedCursorRef = useRef<QueryDocumentSnapshot | null>(null);
  const receivedUseIndexRef = useRef(true);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedIndustry, setSelectedIndustry] = useState<'All' | Industry>('All');
  const [selectedLocation, setSelectedLocation] = useState<'All' | JobLocation>('All');
  const [selectedWorkMode, setSelectedWorkMode] = useState<'All' | WorkMode>('All');

  // Selection & modals
  const [selectedJobId, setSelectedJobId] = useState<string>(SAMPLE_JOBS[0].id);
  const [applyTarget, setApplyTarget] = useState<JobPosting | null>(null);
  const [showPostModal, setShowPostModal] = useState(false);
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [seeding, setSeeding] = useState(false);

  // Simple Application Form State
  const [fullName, setFullName] = useState('');
  const [applicantEmail, setApplicantEmail] = useState('');
  const [portfolioUrl, setPortfolioUrl] = useState('');
  const [availability, setAvailability] = useState('Immediate / 2 weeks');
  const [coverNote, setCoverNote] = useState('');
  const [submittingApply, setSubmittingApply] = useState(false);

  // Post a Job Form State
  const [postTitle, setPostTitle] = useState('');
  const [postCompany, setPostCompany] = useState('');
  const [postIndustry, setPostIndustry] = useState<Industry>('Software');
  const [postLocation, setPostLocation] = useState<JobLocation>('Remote');
  const [postWorkMode, setPostWorkMode] = useState<WorkMode>('Remote');
  const [postEmploymentType, setPostEmploymentType] = useState<EmploymentType>('Full-time');
  const [postSalary, setPostSalary] = useState('$120k - $150k');
  const [postDescription, setPostDescription] = useState('');
  const [postRequirements, setPostRequirements] = useState('');
  const [submittingPost, setSubmittingPost] = useState(false);

  // Prefill application form when user signs in
  useEffect(() => {
    if (profile?.displayName && !fullName) setFullName(profile.displayName);
    if (user?.email && !applicantEmail) setApplicantEmail(user.email);
  }, [applicantEmail, fullName, profile?.displayName, user?.email]);

  // Build Firestore filter constraints for public jobs
  const buildJobConstraints = useCallback(
    (indexed: boolean, cursor: QueryDocumentSnapshot | null): QueryConstraint[] => {
      const constraints: QueryConstraint[] = [where('visibility', '==', 'public')];
      if (selectedIndustry !== 'All') {
        constraints.push(where('industry', '==', selectedIndustry));
      }
      if (selectedWorkMode !== 'All') {
        constraints.push(where('workMode', '==', selectedWorkMode));
      }
      if (indexed) {
        constraints.push(orderBy('createdAt', 'desc'));
      }
      if (cursor) {
        constraints.push(startAfter(cursor));
      }
      constraints.push(limit(JOBS_PAGE_SIZE));
      return constraints;
    },
    [selectedIndustry, selectedWorkMode]
  );

  // Load first page of public jobs whenever user or server-side filters change
  const loadJobsPage = useCallback(
    async (reset = true) => {
      if (!authReady || !user) {
        setJobs([]);
        setHasMoreJobs(false);
        return;
      }
      if (reset) {
        setLoadingJobs(true);
        jobsCursorRef.current = null;
      } else {
        if (!jobsCursorRef.current) return;
        setLoadingMoreJobs(true);
      }

      const cursor = reset ? null : jobsCursorRef.current;
      try {
        let snap;
        try {
          snap = await getDocs(
            query(collection(db, 'jobs'), ...buildJobConstraints(jobsUseIndexRef.current, cursor))
          );
        } catch (err) {
          if (jobsUseIndexRef.current && isMissingIndexError(err)) {
            jobsUseIndexRef.current = false;
            snap = await getDocs(
              query(collection(db, 'jobs'), ...buildJobConstraints(false, cursor))
            );
          } else {
            throw err;
          }
        }
        const page = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<JobPosting, 'id'>),
        }));
        jobsCursorRef.current = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
        setHasMoreJobs(snap.docs.length === JOBS_PAGE_SIZE);
        setJobs((prev) => {
          if (reset) return page;
          const seen = new Set(prev.map((j) => j.id));
          return [...prev, ...page.filter((j) => !seen.has(j.id))];
        });
      } catch (err) {
        try {
          handleFirestoreError(err, OperationType.LIST, 'jobs');
        } catch (wrapped) {
          setErrorMessage(formatFriendlyError(wrapped));
        }
      } finally {
        setLoadingJobs(false);
        setLoadingMoreJobs(false);
      }
    },
    [authReady, buildJobConstraints, user]
  );

  useEffect(() => {
    void loadJobsPage(true);
  }, [loadJobsPage]);

  // Subscribe to saved jobs (bounded owner-only subcollection)
  useEffect(() => {
    if (!authReady || !user) {
      setSavedJobIds(new Set());
      return;
    }
    const path = `users/${user.uid}/savedJobs`;
    const unsub = onSnapshot(
      query(collection(db, path), limit(50)),
      (snap) => {
        setSavedJobIds(new Set(snap.docs.map((d) => d.id)));
      },
      () => {}
    );
    return unsub;
  }, [authReady, user]);

  // Subscribe to user's own newest submitted applications
  useEffect(() => {
    setOlderMyApps([]);
    setHasMoreMyApps(false);
    myAppsCursorRef.current = null;
    myAppsUseIndexRef.current = true;

    if (!authReady || !user) {
      setMyApplications([]);
      return;
    }
    let cancelled = false;
    let activeUnsub: (() => void) | null = null;

    const attachFallback = () => {
      if (cancelled) return;
      myAppsUseIndexRef.current = false;
      activeUnsub = onSnapshot(
        query(
          collection(db, 'applications'),
          where('applicantId', '==', user.uid),
          limit(APPS_PAGE_SIZE)
        ),
        (snap) => {
          const docs = snap.docs;
          myAppsCursorRef.current = docs.length > 0 ? docs[docs.length - 1] : null;
          setHasMoreMyApps(docs.length === APPS_PAGE_SIZE);
          setMyApplications(
            docs.map((d) => ({ id: d.id, ...(d.data() as Omit<JobApplication, 'id'>) }))
          );
        },
        (err) => {
          try {
            handleFirestoreError(err, OperationType.LIST, 'applications');
          } catch (wrapped) {
            setErrorMessage(formatFriendlyError(wrapped));
          }
        }
      );
    };

    activeUnsub = onSnapshot(
      query(
        collection(db, 'applications'),
        where('applicantId', '==', user.uid),
        orderBy('createdAt', 'desc'),
        limit(APPS_PAGE_SIZE)
      ),
      (snap) => {
        const docs = snap.docs;
        myAppsCursorRef.current = docs.length > 0 ? docs[docs.length - 1] : null;
        setHasMoreMyApps(docs.length === APPS_PAGE_SIZE);
        setMyApplications(
          docs.map((d) => ({ id: d.id, ...(d.data() as Omit<JobApplication, 'id'>) }))
        );
      },
      (err) => {
        if (isMissingIndexError(err)) {
          attachFallback();
          return;
        }
        try {
          handleFirestoreError(err, OperationType.LIST, 'applications');
        } catch (wrapped) {
          setErrorMessage(formatFriendlyError(wrapped));
        }
      }
    );

    return () => {
      cancelled = true;
      if (activeUnsub) activeUnsub();
    };
  }, [authReady, user]);

  const handleLoadMoreMyApps = async () => {
    if (!user || !myAppsCursorRef.current || loadingMoreMyApps) return;
    setLoadingMoreMyApps(true);
    try {
      const q = myAppsUseIndexRef.current
        ? query(
            collection(db, 'applications'),
            where('applicantId', '==', user.uid),
            orderBy('createdAt', 'desc'),
            startAfter(myAppsCursorRef.current),
            limit(APPS_PAGE_SIZE)
          )
        : query(
            collection(db, 'applications'),
            where('applicantId', '==', user.uid),
            startAfter(myAppsCursorRef.current),
            limit(APPS_PAGE_SIZE)
          );
      const snap = await getDocs(q);
      const docs = snap.docs;
      myAppsCursorRef.current = docs.length > 0 ? docs[docs.length - 1] : null;
      setHasMoreMyApps(docs.length === APPS_PAGE_SIZE);
      const page = docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<JobApplication, 'id'>),
      }));
      setOlderMyApps((prev) => {
        const seen = new Set(prev.map((a) => a.id));
        return [...prev, ...page.filter((a) => !seen.has(a.id))];
      });
    } catch {
      setErrorMessage('Could not load more applications.');
    } finally {
      setLoadingMoreMyApps(false);
    }
  };

  const allMyApplications = useMemo(() => {
    if (olderMyApps.length === 0) return myApplications;
    const liveIds = new Set(myApplications.map((a) => a.id));
    return [...myApplications, ...olderMyApps.filter((a) => !liveIds.has(a.id))];
  }, [myApplications, olderMyApps]);

  // Lazy-load received applications only when opening the Posted tab
  const loadReceivedApplications = useCallback(
    async (reset = true) => {
      if (!authReady || !user) {
        setReceivedApplications([]);
        return;
      }
      if (reset) {
        receivedCursorRef.current = null;
      } else if (!receivedCursorRef.current) {
        return;
      }
      setLoadingReceivedApps(true);
      const cursor = reset ? null : receivedCursorRef.current;

      const run = async (indexed: boolean) =>
        getDocs(
          indexed
            ? cursor
              ? query(
                  collection(db, 'applications'),
                  where('posterId', '==', user.uid),
                  orderBy('createdAt', 'desc'),
                  startAfter(cursor),
                  limit(APPS_PAGE_SIZE)
                )
              : query(
                  collection(db, 'applications'),
                  where('posterId', '==', user.uid),
                  orderBy('createdAt', 'desc'),
                  limit(APPS_PAGE_SIZE)
                )
            : cursor
              ? query(
                  collection(db, 'applications'),
                  where('posterId', '==', user.uid),
                  startAfter(cursor),
                  limit(APPS_PAGE_SIZE)
                )
              : query(
                  collection(db, 'applications'),
                  where('posterId', '==', user.uid),
                  limit(APPS_PAGE_SIZE)
                )
        );

      try {
        let snap;
        try {
          snap = await run(receivedUseIndexRef.current);
        } catch (err) {
          if (receivedUseIndexRef.current && isMissingIndexError(err)) {
            receivedUseIndexRef.current = false;
            snap = await run(false);
          } else {
            throw err;
          }
        }
        const docs = snap.docs;
        receivedCursorRef.current = docs.length > 0 ? docs[docs.length - 1] : null;
        setHasMoreReceivedApps(docs.length === APPS_PAGE_SIZE);
        const page = docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<JobApplication, 'id'>),
        }));
        setReceivedApplications((prev) => {
          if (reset) return page;
          const seen = new Set(prev.map((a) => a.id));
          return [...prev, ...page.filter((a) => !seen.has(a.id))];
        });
      } catch {
        setErrorMessage('Could not load received applications.');
      } finally {
        setLoadingReceivedApps(false);
      }
    },
    [authReady, user]
  );

  useEffect(() => {
    if (subTab === 'posted' && authReady && user) {
      void loadReceivedApplications(true);
    }
  }, [authReady, loadReceivedApplications, subTab, user]);

  const combinedJobs = useMemo(() => {
    if (jobs.length > 0) return jobs;
    return SAMPLE_JOBS;
  }, [jobs]);

  useEffect(() => {
    if (focusJobId && combinedJobs.some((j) => j.id === focusJobId)) {
      setSelectedJobId(focusJobId);
      setSubTab('browse');
    }
  }, [combinedJobs, focusJobId]);

  const appliedJobIds = useMemo(
    () =>
      new Set(
        allMyApplications
          .filter((a) => a.status !== 'withdrawn')
          .map((a) => a.jobId)
      ),
    [allMyApplications]
  );

  const filteredJobs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const loc = selectedLocation.trim().toLowerCase();
    return combinedJobs.filter((job) => {
      if (subTab === 'saved' && !savedJobIds.has(job.id)) return false;
      if (subTab === 'posted' && job.posterId !== user?.uid) return false;
      if (selectedIndustry !== 'All' && job.industry !== selectedIndustry) return false;
      if (selectedWorkMode !== 'All' && job.workMode !== selectedWorkMode) return false;
      if (selectedLocation !== 'All') {
        const jobLoc = job.location.toLowerCase();
        const isRemoteMatch =
          loc === 'remote' && (jobLoc.includes('remote') || job.workMode === 'Remote');
        if (!jobLoc.includes(loc) && !isRemoteMatch) return false;
      }
      if (q) {
        const haystack =
          `${job.title} ${job.company} ${job.industry} ${job.location} ${job.workMode} ${job.employmentType} ${job.salaryRange} ${job.description} ${job.requirements}`.toLowerCase();
        const tokens = q.split(/\s+/).filter(Boolean);
        if (!tokens.every((token) => haystack.includes(token))) return false;
      }
      return true;
    });
  }, [
    combinedJobs,
    savedJobIds,
    searchQuery,
    selectedIndustry,
    selectedLocation,
    selectedWorkMode,
    subTab,
    user?.uid,
  ]);

  const activeJob = useMemo(
    () => filteredJobs.find((j) => j.id === selectedJobId) || filteredJobs[0] || null,
    [filteredJobs, selectedJobId]
  );

  const handleLoadSamples = async () => {
    if (!user) {
      onRequireAuth();
      return;
    }
    setSeeding(true);
    setErrorMessage(null);
    try {
      const batch = writeBatch(db);
      for (const sample of SAMPLE_JOBS) {
        batch.set(doc(db, 'jobs', sample.id), {
          title: sample.title,
          company: sample.company,
          industry: sample.industry,
          location: sample.location,
          workMode: sample.workMode,
          employmentType: sample.employmentType,
          salaryRange: sample.salaryRange,
          description: sample.description,
          requirements: sample.requirements,
          posterId: user.uid,
          posterName: sample.posterName,
          status: 'open',
          visibility: 'public',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
      void loadJobsPage(true);
      setBannerMessage('Sample job postings saved to your database.');
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.WRITE, 'jobs');
      } catch (wrapped) {
        setErrorMessage(formatFriendlyError(wrapped));
      }
    } finally {
      setSeeding(false);
    }
  };

  const handleToggleSave = async (job: JobPosting) => {
    if (!user) {
      onRequireAuth();
      return;
    }
    const ref = doc(db, 'users', user.uid, 'savedJobs', job.id);
    try {
      if (savedJobIds.has(job.id)) {
        await deleteDoc(ref);
      } else {
        await setDoc(ref, {
          userId: user.uid,
          itemId: job.id,
          savedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}/savedJobs/${job.id}`);
      } catch (wrapped) {
        setErrorMessage(formatFriendlyError(wrapped));
      }
    }
  };

  const handleOpenApply = (job: JobPosting) => {
    if (!user) {
      onRequireAuth();
      return;
    }
    setApplyTarget(job);
    setFullName((prev) => prev || profile?.displayName || user.displayName || '');
    setApplicantEmail((prev) => prev || user.email || '');
    setCoverNote('');
    setErrorMessage(null);
  };

  const handleSubmitApplication = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !applyTarget) return;
    if (!fullName.trim() || !applicantEmail.trim() || !coverNote.trim()) {
      setErrorMessage('Please complete your name, email, and short cover note.');
      return;
    }

    setSubmittingApply(true);
    setErrorMessage(null);
    try {
      const realPosterId = applyTarget.isSample ? user.uid : applyTarget.posterId;
      const appData = {
        jobId: applyTarget.id,
        jobTitle: clampString(applyTarget.title, LIMITS.jobTitle),
        company: clampString(applyTarget.company, LIMITS.company),
        posterId: realPosterId,
        applicantId: user.uid,
        fullName: clampString(fullName, LIMITS.fullName),
        email: clampString(applicantEmail, LIMITS.email),
        portfolioUrl: normalizeUrl(portfolioUrl, LIMITS.portfolioUrl),
        coverNote: clampString(coverNote, LIMITS.coverNote),
        availability: clampString(availability || 'Flexible', LIMITS.availability),
        status: 'applied',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      // Atomically persist sample job + application together (validated via existsAfter/getAfter rules)
      if (applyTarget.isSample) {
        const batch = writeBatch(db);
        batch.set(doc(db, 'jobs', applyTarget.id), {
          title: applyTarget.title,
          company: applyTarget.company,
          industry: applyTarget.industry,
          location: applyTarget.location,
          workMode: applyTarget.workMode,
          employmentType: applyTarget.employmentType,
          salaryRange: applyTarget.salaryRange,
          description: applyTarget.description,
          requirements: applyTarget.requirements,
          posterId: user.uid,
          posterName: applyTarget.posterName,
          status: 'open',
          visibility: 'public',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(collection(db, 'applications')), appData);
        await batch.commit();
        void loadJobsPage(true);
      } else {
        await addDoc(collection(db, 'applications'), appData);
      }

      setBannerMessage(`Application submitted for ${applyTarget.title} at ${applyTarget.company}.`);
      setApplyTarget(null);
      setPortfolioUrl('');
      setCoverNote('');
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.CREATE, 'applications');
      } catch (wrapped) {
        setErrorMessage(formatFriendlyError(wrapped));
      }
    } finally {
      setSubmittingApply(false);
    }
  };

  const handleWithdraw = async (app: JobApplication) => {
    try {
      await updateDoc(doc(db, 'applications', app.id), {
        status: 'withdrawn',
        updatedAt: serverTimestamp(),
      });
      setBannerMessage(`Withdrew application for ${app.jobTitle}.`);
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `applications/${app.id}`);
      } catch (wrapped) {
        setErrorMessage(formatFriendlyError(wrapped));
      }
    }
  };

  const handleAdvanceStatus = async (
    app: JobApplication,
    nextStatus: 'reviewing' | 'interview' | 'offer'
  ) => {
    try {
      await updateDoc(doc(db, 'applications', app.id), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      setReceivedApplications((prev) =>
        prev.map((item) => (item.id === app.id ? { ...item, status: nextStatus } : item))
      );
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `applications/${app.id}`);
      } catch (wrapped) {
        setErrorMessage(formatFriendlyError(wrapped));
      }
    }
  };

  const handlePostJob = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    if (!postTitle.trim() || !postCompany.trim() || !postDescription.trim()) {
      setErrorMessage('Please enter a job title, company name, and description.');
      return;
    }
    setSubmittingPost(true);
    setErrorMessage(null);
    try {
      const created = await addDoc(collection(db, 'jobs'), {
        title: clampString(postTitle, LIMITS.jobTitle),
        company: clampString(postCompany, LIMITS.company),
        industry: postIndustry,
        location: clampString(postLocation || 'Remote', LIMITS.location),
        workMode: postWorkMode,
        employmentType: postEmploymentType,
        salaryRange: clampString(postSalary || 'Competitive', LIMITS.salaryRange),
        description: clampString(postDescription, LIMITS.jobDescription),
        requirements: clampString(postRequirements, LIMITS.jobRequirements),
        posterId: user.uid,
        posterName: clampString(
          profile?.displayName || user.displayName || 'vidjob Member',
          LIMITS.displayName
        ),
        status: 'open',
        visibility: 'public',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setSelectedJobId(created.id);
      setSubTab('browse');
      setShowPostModal(false);
      setPostTitle('');
      setPostCompany('');
      setPostDescription('');
      setPostRequirements('');
      void loadJobsPage(true);
      setBannerMessage('Job posted and now open for applications.');
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.CREATE, 'jobs');
      } catch (wrapped) {
        setErrorMessage(formatFriendlyError(wrapped));
      }
    } finally {
      setSubmittingPost(false);
    }
  };

  const clearFilters = () => {
    setSearchQuery('');
    setSelectedIndustry('All');
    setSelectedLocation('All');
    setSelectedWorkMode('All');
  };

  return (
    <div className="space-y-5">
      {/* Sub-navigation & primary action */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-1 overflow-x-auto rounded-lg bg-slate-100 p-1">
          {(
            [
              { id: 'browse', label: 'Browse jobs' },
              { id: 'saved', label: `Saved (${savedJobIds.size})` },
              { id: 'applications', label: `My applications (${allMyApplications.length})` },
              { id: 'posted', label: 'Posted' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                subTab === tab.id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => (user ? setShowPostModal(true) : onRequireAuth())}
          className="flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 whitespace-nowrap shrink-0"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>Post a job</span>
        </button>
      </div>

      {bannerMessage && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{bannerMessage}</span>
          </span>
          <button
            type="button"
            onClick={() => setBannerMessage(null)}
            className="text-xs font-medium underline whitespace-nowrap"
          >
            Dismiss
          </button>
        </div>
      )}

      {errorMessage && (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700">
          <span>{errorMessage}</span>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            className="text-xs font-medium underline whitespace-nowrap"
          >
            Dismiss
          </button>
        </div>
      )}

      {user && jobs.length === 0 && !loadingJobs && subTab === 'browse' && (
        <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-slate-600">
            Browsing curated sample roles across 6 industries and locations. Apply to any role right away or save the catalog to your database.
          </p>
          <button
            type="button"
            onClick={handleLoadSamples}
            disabled={seeding}
            className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-medium text-slate-900 hover:bg-slate-100 whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            {seeding ? 'Saving...' : 'Save sample jobs'}
          </button>
        </div>
      )}

      {/* Global Search & Country / Industry Filters */}
      {(subTab === 'browse' || subTab === 'saved') && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
            <div className="relative md:col-span-5">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search title, company, country, or city..."
                aria-label="Search jobs by title, company, country, or city"
                className="w-full rounded-lg border border-slate-200 bg-white py-2.5 pl-9 pr-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="md:col-span-3">
              <select
                aria-label="Filter by country or region"
                value={selectedLocation}
                onChange={(e) => setSelectedLocation(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              >
                <option value="All">All countries</option>
                {COUNTRIES.map((country) => (
                  <option key={country} value={country}>
                    {country === 'Remote' ? 'Remote (Worldwide)' : country}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <select
                aria-label="Filter by industry"
                value={selectedIndustry}
                onChange={(e) => setSelectedIndustry(e.target.value as 'All' | Industry)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              >
                <option value="All">All industries</option>
                {INDUSTRIES.map((ind) => (
                  <option key={ind} value={ind}>
                    {ind}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <select
                aria-label="Filter by work mode"
                value={selectedWorkMode}
                onChange={(e) => setSelectedWorkMode(e.target.value as 'All' | WorkMode)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              >
                <option value="All">All modes</option>
                {WORK_MODES.map((mode) => (
                  <option key={mode} value={mode}>
                    {mode}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* One-tap quick country filters */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {([
              'Remote',
              'Philippines',
              'United States',
              'Japan',
              'United Kingdom',
              'Singapore',
              'Germany',
              'Australia',
              'Canada',
              'France',
            ] as const).map((country) => {
              const active = selectedLocation === country;
              return (
                <button
                  key={country}
                  type="button"
                  onClick={() => setSelectedLocation(active ? 'All' : country)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-blue-600 text-white'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {country}
                </button>
              );
            })}
          </div>

          <div className="flex items-center justify-between text-xs text-slate-500">
            <span className="tabular-nums">
              {filteredJobs.length} {filteredJobs.length === 1 ? 'role' : 'roles'} found
            </span>
            {(searchQuery ||
              selectedIndustry !== 'All' ||
              selectedLocation !== 'All' ||
              selectedWorkMode !== 'All') && (
              <button
                type="button"
                onClick={clearFilters}
                className="font-medium text-blue-600 hover:text-blue-700"
              >
                Reset filters
              </button>
            )}
          </div>
        </div>
      )}

      {/* Applications Tab */}
      {subTab === 'applications' && (
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="border-b border-slate-100 px-5 py-3.5">
            <h2 className="font-display text-sm font-semibold text-slate-900">
              My submitted applications
            </h2>
          </div>
          {!user ? (
            <div className="p-8 text-sm text-slate-600">
              Sign in with Google to track your submitted job applications.
            </div>
          ) : allMyApplications.length === 0 ? (
            <div className="p-8 text-center">
              <p className="text-sm text-slate-600">You have not applied to any jobs yet.</p>
              <button
                type="button"
                onClick={() => setSubTab('browse')}
                className="mt-3 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700"
              >
                Browse open roles
              </button>
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-100 bg-slate-50 text-xs font-medium text-slate-500">
                    <tr>
                      <th className="px-5 py-3">Role</th>
                      <th className="px-5 py-3">Company</th>
                      <th className="px-5 py-3">Availability</th>
                      <th className="px-5 py-3">Status</th>
                      <th className="px-5 py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {allMyApplications.map((app) => (
                      <tr key={app.id} className="hover:bg-slate-50/60">
                        <td className="px-5 py-3.5 font-medium text-slate-900">{app.jobTitle}</td>
                        <td className="px-5 py-3.5 text-slate-600">{app.company}</td>
                        <td className="px-5 py-3.5 text-slate-600">{app.availability}</td>
                        <td className="px-5 py-3.5 font-medium text-slate-900">
                          {STATUS_LABEL[app.status]}
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          {app.status !== 'withdrawn' ? (
                            <button
                              type="button"
                              onClick={() => handleWithdraw(app)}
                              className="text-xs font-medium text-red-600 hover:text-red-700 whitespace-nowrap"
                            >
                              Withdraw
                            </button>
                          ) : (
                            <span className="text-xs text-slate-400">Closed</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {hasMoreMyApps && (
                <div className="border-t border-slate-100 px-5 py-3 text-center">
                  <button
                    type="button"
                    disabled={loadingMoreMyApps}
                    onClick={() => void handleLoadMoreMyApps()}
                    className="rounded-lg border border-slate-200 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    {loadingMoreMyApps ? 'Loading...' : 'Load more applications'}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Posted Jobs & Received Applicants Tab */}
      {subTab === 'posted' && (
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
              <h2 className="font-display text-sm font-semibold text-slate-900">
                Received applications
              </h2>
              {user && (
                <button
                  type="button"
                  disabled={loadingReceivedApps}
                  onClick={() => void loadReceivedApplications(true)}
                  className="text-xs font-medium text-slate-500 hover:text-slate-800 disabled:opacity-50"
                >
                  {loadingReceivedApps ? 'Loading...' : 'Refresh'}
                </button>
              )}
            </div>
            {receivedApplications.length === 0 ? (
              <p className="p-6 text-sm text-slate-500">
                {loadingReceivedApps
                  ? 'Loading applications...'
                  : 'Applications submitted to roles you posted will appear here for review.'}
              </p>
            ) : (
              <div className="divide-y divide-slate-100">
                {receivedApplications.map((app) => (
                  <div key={app.id} className="p-5 space-y-2">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="text-sm font-semibold text-slate-900">
                          {app.fullName} — {app.jobTitle}
                        </p>
                        <p className="text-xs text-slate-500">
                          {app.email} · {app.availability} · {STATUS_LABEL[app.status]}
                        </p>
                      </div>
                      {app.status !== 'withdrawn' && (
                        <div className="flex items-center gap-2">
                          {(['reviewing', 'interview', 'offer'] as const).map((next) => (
                            <button
                              key={next}
                              type="button"
                              onClick={() => handleAdvanceStatus(app, next)}
                              className={`rounded-md border px-2.5 py-1 text-xs font-medium capitalize transition-colors ${
                                app.status === next
                                  ? 'border-blue-600 bg-blue-50 text-blue-700'
                                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              {next}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <p className="text-sm text-slate-700 leading-relaxed max-w-[70ch]">
                      {app.coverNote}
                    </p>
                    {app.portfolioUrl && (
                      <a
                        href={app.portfolioUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-block text-xs font-medium text-blue-600 hover:underline"
                      >
                        {app.portfolioUrl}
                      </a>
                    )}
                  </div>
                ))}
                {hasMoreReceivedApps && (
                  <div className="px-5 py-3 text-center">
                    <button
                      type="button"
                      disabled={loadingReceivedApps}
                      onClick={() => void loadReceivedApplications(false)}
                      className="rounded-lg border border-slate-200 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      {loadingReceivedApps ? 'Loading...' : 'Load more applicants'}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Browse / Saved Master-Detail Grid */}
      {(subTab === 'browse' || subTab === 'saved') && (
        filteredJobs.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-10 text-center">
            <p className="text-sm text-slate-600">
              {subTab === 'saved'
                ? 'No saved roles yet. Bookmark jobs while browsing to revisit them here.'
                : 'No jobs match your current filters.'}
            </p>
            <button
              type="button"
              onClick={() => {
                clearFilters();
                setSubTab('browse');
              }}
              className="mt-3 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Show all jobs
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* Left column: Job Postings List */}
            <div className="space-y-3 lg:col-span-5">
              {filteredJobs.map((job) => {
                const selected = activeJob?.id === job.id;
                const applied = appliedJobIds.has(job.id);
                const saved = savedJobIds.has(job.id);
                return (
                  <button
                    key={job.id}
                    type="button"
                    onClick={() => setSelectedJobId(job.id)}
                    className={`w-full rounded-xl border p-4 text-left transition-colors ${
                      selected
                        ? 'border-blue-600 bg-white'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-xs font-medium text-slate-500">
                        {job.company} · {job.industry}
                      </p>
                      {(applied || saved) && (
                        <span className="text-xs font-medium text-blue-600 whitespace-nowrap shrink-0">
                          {applied ? 'Applied' : 'Saved'}
                        </span>
                      )}
                    </div>
                    <h3 className="mt-1 font-display text-base font-semibold text-slate-900">
                      {job.title}
                    </h3>
                    <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
                      <span>{job.location}</span>
                      <span aria-hidden="true">·</span>
                      <span>{job.workMode}</span>
                      <span aria-hidden="true">·</span>
                      <span>{job.employmentType}</span>
                    </div>
                    <p className="mt-2 font-mono text-xs font-medium text-slate-900 tabular-nums">
                      {job.salaryRange}
                    </p>
                  </button>
                );
              })}
              {hasMoreJobs && subTab === 'browse' && (
                <button
                  type="button"
                  disabled={loadingMoreJobs}
                  onClick={() => void loadJobsPage(false)}
                  className="w-full rounded-xl border border-slate-200 bg-white py-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50"
                >
                  {loadingMoreJobs ? 'Loading more jobs...' : 'Load more jobs'}
                </button>
              )}
            </div>

            {/* Right column: Selected Job Detail */}
            {activeJob && (
              <div className="lg:col-span-7">
                <div className="sticky top-6 rounded-xl border border-slate-200 bg-white p-6 space-y-6">
                  <div className="flex flex-col gap-4 border-b border-slate-100 pb-5 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span className="font-medium text-slate-700">{activeJob.company}</span>
                        <span aria-hidden="true">·</span>
                        <span>{activeJob.industry}</span>
                        <span aria-hidden="true">·</span>
                        <span>{activeJob.employmentType}</span>
                      </div>
                      <h2 className="mt-1.5 font-display text-2xl font-semibold text-slate-900 text-balance">
                        {activeJob.title}
                      </h2>
                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-600">
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                          <span>
                            {activeJob.location} ({activeJob.workMode})
                          </span>
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono font-medium text-slate-900 tabular-nums">
                          {activeJob.salaryRange}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleToggleSave(activeJob)}
                        aria-label={savedJobIds.has(activeJob.id) ? 'Unsave job' : 'Save job'}
                        className={`rounded-lg border p-2.5 transition-colors ${
                          savedJobIds.has(activeJob.id)
                            ? 'border-blue-200 bg-blue-50 text-blue-700'
                            : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                        }`}
                      >
                        <Bookmark className="h-4 w-4" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          user
                            ? onShare({
                                shareType: 'job',
                                shareRefId: activeJob.id,
                                shareTitle: `${activeJob.title} at ${activeJob.company}`,
                                shareSubtitle: `${activeJob.location} · ${activeJob.salaryRange}`,
                                defaultMessage: `Thought this role might be a great fit: ${activeJob.title} at ${activeJob.company}.`,
                              })
                            : onRequireAuth()
                        }
                        aria-label="Share job to chat"
                        className="rounded-lg border border-slate-200 bg-white p-2.5 text-slate-600 transition-colors hover:bg-slate-50"
                      >
                        <Share2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  <div className="space-y-4">
                    <div>
                      <h3 className="font-display text-sm font-semibold text-slate-900">
                        About the role
                      </h3>
                      <p className="mt-2 max-w-[68ch] whitespace-pre-line text-sm leading-relaxed text-slate-700">
                        {activeJob.description}
                      </p>
                    </div>

                    {activeJob.requirements && (
                      <div>
                        <h3 className="font-display text-sm font-semibold text-slate-900">
                          What we are looking for
                        </h3>
                        <p className="mt-2 max-w-[68ch] whitespace-pre-line text-sm leading-relaxed text-slate-700">
                          {activeJob.requirements}
                        </p>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 pt-5">
                    <p className="text-xs text-slate-500">
                      Posted by {activeJob.posterName}
                    </p>
                    {appliedJobIds.has(activeJob.id) ? (
                      <span className="inline-flex items-center gap-1.5 text-sm font-medium text-emerald-700">
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                        <span>Application submitted</span>
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleOpenApply(activeJob)}
                        className="rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-700 whitespace-nowrap"
                      >
                        Apply now
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        )
      )}

      {/* Simple Job Application Modal */}
      {applyTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="font-display text-lg font-semibold text-slate-900">
                  Apply for {applyTarget.title}
                </h2>
                <p className="mt-1 text-sm text-slate-500">
                  {applyTarget.company} · {applyTarget.location} · {applyTarget.salaryRange}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setApplyTarget(null)}
                aria-label="Close application form"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitApplication} className="mt-5 space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700" htmlFor="app-name">
                    Full name
                  </label>
                  <input
                    id="app-name"
                    required
                    maxLength={LIMITS.fullName}
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Alex Rivera"
                    className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700" htmlFor="app-email">
                    Email
                  </label>
                  <input
                    id="app-email"
                    type="email"
                    required
                    maxLength={LIMITS.email}
                    value={applicantEmail}
                    onChange={(e) => setApplicantEmail(e.target.value)}
                    placeholder="alex@example.com"
                    className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700" htmlFor="app-portfolio">
                    Portfolio or LinkedIn (optional)
                  </label>
                  <input
                    id="app-portfolio"
                    type="url"
                    maxLength={LIMITS.portfolioUrl}
                    value={portfolioUrl}
                    onChange={(e) => setPortfolioUrl(e.target.value)}
                    placeholder="https://..."
                    className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700" htmlFor="app-avail">
                    Availability
                  </label>
                  <input
                    id="app-avail"
                    required
                    maxLength={LIMITS.availability}
                    value={availability}
                    onChange={(e) => setAvailability(e.target.value)}
                    placeholder="Immediate / 2 weeks"
                    className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700" htmlFor="app-note">
                  Short cover note
                </label>
                <textarea
                  id="app-note"
                  rows={4}
                  required
                  maxLength={LIMITS.coverNote}
                  value={coverNote}
                  onChange={(e) => setCoverNote(e.target.value)}
                  placeholder="Share why you are excited about this role and relevant work..."
                  className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setApplyTarget(null)}
                  className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingApply}
                  className="rounded-lg bg-blue-600 px-5 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-60"
                >
                  {submittingApply ? 'Submitting...' : 'Submit application'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Post a Job Modal */}
      {showPostModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="font-display text-lg font-semibold text-slate-900">
                  Post a job
                </h2>
                <p className="mt-1 text-sm text-slate-500">
                  Publish an open role for vidjob members to discover and apply.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPostModal(false)}
                aria-label="Close post job form"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handlePostJob} className="mt-5 space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-slate-700" htmlFor="pj-title">
                    Job title
                  </label>
                  <input
                    id="pj-title"
                    required
                    maxLength={LIMITS.jobTitle}
                    value={postTitle}
                    onChange={(e) => setPostTitle(e.target.value)}
                    placeholder="Product Designer"
                    className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700" htmlFor="pj-company">
                    Company
                  </label>
                  <input
                    id="pj-company"
                    required
                    maxLength={LIMITS.company}
                    value={postCompany}
                    onChange={(e) => setPostCompany(e.target.value)}
                    placeholder="Studio North"
                    className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700" htmlFor="pj-ind">
                    Industry
                  </label>
                  <select
                    id="pj-ind"
                    value={postIndustry}
                    onChange={(e) => setPostIndustry(e.target.value as Industry)}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  >
                    {INDUSTRIES.map((ind) => (
                      <option key={ind} value={ind}>
                        {ind}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700" htmlFor="pj-loc">
                    City &amp; country
                  </label>
                  <input
                    id="pj-loc"
                    list="global-locations"
                    required
                    maxLength={LIMITS.location}
                    value={postLocation}
                    onChange={(e) => setPostLocation(e.target.value)}
                    placeholder="e.g. Manila, Philippines"
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                  <datalist id="global-locations">
                    {LOCATIONS.map((loc) => (
                      <option key={loc} value={loc} />
                    ))}
                  </datalist>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700" htmlFor="pj-mode">
                    Mode
                  </label>
                  <select
                    id="pj-mode"
                    value={postWorkMode}
                    onChange={(e) => setPostWorkMode(e.target.value as WorkMode)}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  >
                    {WORK_MODES.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700" htmlFor="pj-type">
                    Type
                  </label>
                  <select
                    id="pj-type"
                    value={postEmploymentType}
                    onChange={(e) => setPostEmploymentType(e.target.value as EmploymentType)}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  >
                    {EMPLOYMENT_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700" htmlFor="pj-sal">
                    Salary
                  </label>
                  <input
                    id="pj-sal"
                    required
                    maxLength={LIMITS.salaryRange}
                    value={postSalary}
                    onChange={(e) => setPostSalary(e.target.value)}
                    placeholder="$120k - $150k"
                    className="mt-1.5 w-full rounded-lg border border-slate-200 px-2.5 py-2 text-sm font-mono tabular-nums text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700" htmlFor="pj-desc">
                  Description
                </label>
                <textarea
                  id="pj-desc"
                  rows={3}
                  required
                  maxLength={LIMITS.jobDescription}
                  value={postDescription}
                  onChange={(e) => setPostDescription(e.target.value)}
                  placeholder="Describe what the role owns and how the team works..."
                  className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700" htmlFor="pj-req">
                  Requirements (optional)
                </label>
                <textarea
                  id="pj-req"
                  rows={2}
                  maxLength={LIMITS.jobRequirements}
                  value={postRequirements}
                  onChange={(e) => setPostRequirements(e.target.value)}
                  placeholder="Key experience or tools..."
                  className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowPostModal(false)}
                  className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingPost}
                  className="rounded-lg bg-blue-600 px-5 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-60"
                >
                  {submittingPost ? 'Publishing...' : 'Publish role'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
