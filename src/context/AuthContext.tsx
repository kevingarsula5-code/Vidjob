import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  auth,
  clampString,
  db,
  formatFriendlyError,
  googleProvider,
  handleFirestoreError,
  LIMITS,
  normalizeProfilePhotoUrl,
  normalizeUrl,
  OperationType,
} from '../lib/firebase';
import type { AvailabilityStatus, Profile } from '../types/app';

interface AuthContextValue {
  user: User | null;
  profile: Profile | null;
  authReady: boolean;
  authBusy: boolean;
  authError: string | null;
  signInWithGoogle: () => Promise<User | null>;
  logout: () => Promise<void>;
  updateProfileDetails: (patch: {
    displayName: string;
    headline: string;
    location: string;
    availability: AvailabilityStatus;
    photoURL?: string;
  }) => Promise<void>;
  clearAuthError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const syncUserRecords = useCallback(async (currentUser: User) => {
    const profilePath = `profiles/${currentUser.uid}`;
    const privatePath = `users/${currentUser.uid}/private/info`;
    const profileRef = doc(db, 'profiles', currentUser.uid);
    const privateRef = doc(db, 'users', currentUser.uid, 'private', 'info');

    let currentOp: OperationType = OperationType.GET;
    let currentPath = profilePath;

    try {
      const snap = await getDoc(profileRef);
      if (snap.exists()) {
        setProfile(snap.data() as Profile);
      } else {
        const displayName = clampString(
          currentUser.displayName || currentUser.email?.split('@')[0] || 'vidjob Member',
          LIMITS.displayName
        );
        const freshProfile: Profile = {
          uid: currentUser.uid,
          displayName,
          headline: 'Exploring videos, conversations, and new opportunities',
          location: 'Remote',
          photoURL: normalizeUrl(currentUser.photoURL || '', LIMITS.url),
          availability: 'Available',
          visibility: 'public',
        };
        if (currentUser.emailVerified) {
          currentOp = OperationType.CREATE;
          currentPath = profilePath;
          await setDoc(profileRef, {
            ...freshProfile,
            updatedAt: serverTimestamp(),
          });
        }
        setProfile(freshProfile);
      }

      if (currentUser.emailVerified) {
        const nextEmail = clampString(currentUser.email || '', LIMITS.email);
        currentOp = OperationType.GET;
        currentPath = privatePath;
        const privateSnap = await getDoc(privateRef);
        if (!privateSnap.exists() || privateSnap.data().email !== nextEmail) {
          currentOp = OperationType.WRITE;
          currentPath = privatePath;
          await setDoc(
            privateRef,
            {
              uid: currentUser.uid,
              email: nextEmail,
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          );
        }
      }
    } catch (error) {
      // Keep UI usable even if initial profile sync fails, while surfacing structured error logs
      try {
        handleFirestoreError(error, currentOp, currentPath);
      } catch (wrapped) {
        setAuthError(formatFriendlyError(wrapped));
      }
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      if (nextUser) {
        void syncUserRecords(nextUser).finally(() => setAuthReady(true));
      } else {
        setProfile(null);
        setAuthReady(true);
      }
    });
    return unsub;
  }, [syncUserRecords]);

  const signInWithGoogle = useCallback(async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      const result = await signInWithPopup(auth, googleProvider);
      return result.user;
    } catch (error) {
      setAuthError(formatFriendlyError(error));
      return null;
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const logout = useCallback(async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await signOut(auth);
      setProfile(null);
    } catch (error) {
      setAuthError(formatFriendlyError(error));
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const updateProfileDetails = useCallback(
    async (patch: {
      displayName: string;
      headline: string;
      location: string;
      availability: AvailabilityStatus;
      photoURL?: string;
    }) => {
      if (!user) return;
      const profilePath = `profiles/${user.uid}`;
      const profileRef = doc(db, 'profiles', user.uid);
      const nextPhotoURL =
        patch.photoURL !== undefined
          ? normalizeProfilePhotoUrl(patch.photoURL)
          : normalizeProfilePhotoUrl(profile ? profile.photoURL : user.photoURL || '');
      const payload = {
        displayName: clampString(patch.displayName || 'vidjob Member', LIMITS.displayName),
        headline: clampString(patch.headline, LIMITS.headline),
        location: clampString(patch.location, LIMITS.location),
        photoURL: nextPhotoURL,
        availability: patch.availability,
        updatedAt: serverTimestamp(),
      };
      try {
        await updateDoc(profileRef, payload);
        setProfile((prev) =>
          prev
            ? {
                ...prev,
                displayName: payload.displayName,
                headline: payload.headline,
                location: payload.location,
                photoURL: payload.photoURL,
                availability: payload.availability,
              }
            : null
        );
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, profilePath);
      }
    },
    [profile, user]
  );

  const clearAuthError = useCallback(() => setAuthError(null), []);

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        authReady,
        authBusy,
        authError,
        signInWithGoogle,
        logout,
        updateProfileDetails,
        clearAuthError,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
