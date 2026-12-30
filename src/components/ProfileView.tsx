import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  CheckCircle2,
  ImagePlus,
  Link2,
  LogOut,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { HOST_AVATAR_IMAGE } from '../data/seedData';
import {
  compressImageToAvatarDataUrl,
  formatFriendlyError,
  LIMITS,
  normalizeUrl,
} from '../lib/firebase';
import type { AvailabilityStatus } from '../types/app';
import { PWAInstallButton } from './PWAInstallButton';

const PRESET_AVATARS = [
  {
    id: 'creative',
    label: 'Designer portrait',
    url: '/src/assets/images/avatar_portrait_creative_1798589620668.jpg',
  },
  {
    id: 'engineer',
    label: 'Engineer portrait',
    url: '/src/assets/images/avatar_portrait_engineer_1798589620675.jpg',
  },
  {
    id: 'filmmaker',
    label: 'Creator portrait',
    url: '/src/assets/images/avatar_portrait_filmmaker_1798589620822.jpg',
  },
  {
    id: 'founder',
    label: 'Product lead portrait',
    url: '/src/assets/images/avatar_portrait_founder_1798589619887.jpg',
  },
  {
    id: 'host',
    label: 'Community host portrait',
    url: HOST_AVATAR_IMAGE,
  },
];

export function ProfileView() {
  const { user, profile, authBusy, signInWithGoogle, logout, updateProfileDetails } = useAuth();
  const [displayName, setDisplayName] = useState('');
  const [headline, setHeadline] = useState('');
  const [location, setLocation] = useState('');
  const [availability, setAvailability] = useState<AvailabilityStatus>('Available');
  const [photoURL, setPhotoURL] = useState('');
  const [photoEditorOpen, setPhotoEditorOpen] = useState(false);
  const [customPhotoInput, setCustomPhotoInput] = useState('');
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [photoFailed, setPhotoFailed] = useState(false);
  const [savingPhoto, setSavingPhoto] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedOk, setSavedOk] = useState(false);
  const [savedMessage, setSavedMessage] = useState('Profile updated.');
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setDisplayName(profile?.displayName || user?.displayName || '');
    setHeadline(profile?.headline || '');
    setLocation(profile?.location || 'Remote');
    setAvailability(profile?.availability || 'Available');
    setPhotoURL(profile ? profile.photoURL : user?.photoURL || '');
  }, [profile, user]);

  useEffect(() => {
    setPhotoFailed(false);
  }, [photoURL]);

  if (!user) {
    return (
      <div className="max-w-lg space-y-4">
        <div className="rounded-xl border border-slate-200 bg-white p-8">
          <img
            src={HOST_AVATAR_IMAGE}
            alt="vidjob member portrait"
            referrerPolicy="no-referrer"
            className="h-16 w-16 rounded-full object-cover bg-slate-100"
          />
          <h2 className="mt-4 font-display text-2xl font-semibold text-slate-900">
            Your vidjob profile
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            Sign in with Google to manage your profile picture, public availability, chat with friends, launch video calls, and keep track of saved videos and job applications.
          </p>
          <button
            type="button"
            onClick={() => void signInWithGoogle()}
            disabled={authBusy}
            className="mt-5 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:opacity-60"
          >
            {authBusy ? 'Signing in...' : 'Sign in with Google'}
          </button>
        </div>
        <PWAInstallButton variant="card" />
      </div>
    );
  }

  const persistPhoto = async (nextUrl: string, message: string) => {
    setSavingPhoto(true);
    setPhotoError(null);
    setSavedOk(false);
    setError(null);
    try {
      await updateProfileDetails({
        displayName: displayName || profile?.displayName || user.displayName || 'vidjob Member',
        headline: headline || profile?.headline || '',
        location: location || profile?.location || 'Remote',
        availability,
        photoURL: nextUrl,
      });
      setPhotoURL(nextUrl);
      setSavedMessage(message);
      setSavedOk(true);
      setCustomPhotoInput('');
    } catch (err) {
      setPhotoError(formatFriendlyError(err));
    } finally {
      setSavingPhoto(false);
    }
  };

  const handleApplyCustomPhoto = async () => {
    const cleaned = normalizeUrl(customPhotoInput, LIMITS.url);
    if (!cleaned) {
      setPhotoError('Enter a valid image link starting with https:// or http://.');
      return;
    }
    await persistPhoto(cleaned, 'Profile picture updated.');
  };

  const handleGalleryFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // Reset input so selecting the same image again still triggers onChange
    e.target.value = '';
    if (!file) return;

    setSavingPhoto(true);
    setPhotoError(null);
    setSavedOk(false);
    setError(null);
    try {
      const compressedDataUrl = await compressImageToAvatarDataUrl(file);
      await persistPhoto(compressedDataUrl, 'Profile picture updated from gallery.');
    } catch (err) {
      setPhotoError(formatFriendlyError(err));
      setSavingPhoto(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedOk(false);
    setError(null);
    try {
      await updateProfileDetails({
        displayName,
        headline,
        location,
        availability,
        photoURL,
      });
      setSavedMessage('Profile updated.');
      setSavedOk(true);
    } catch (err) {
      setError(formatFriendlyError(err));
    } finally {
      setSaving(false);
    }
  };

  const initials = (displayName || profile?.displayName || user.displayName || 'V')
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('');

  return (
    <div className="max-w-2xl space-y-6">
      <div className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-5">
          <div className="flex items-center gap-4">
            <div className="relative shrink-0">
              {photoURL && !photoFailed ? (
                <img
                  src={photoURL}
                  alt={displayName || 'Profile picture'}
                  referrerPolicy="no-referrer"
                  onError={() => setPhotoFailed(true)}
                  className="h-16 w-16 rounded-full object-cover bg-slate-100"
                />
              ) : (
                <div className="flex h-16 w-16 items-center justify-center rounded-full bg-slate-900 text-lg font-semibold text-white">
                  {initials || 'V'}
                </div>
              )}
              <button
                type="button"
                onClick={() => {
                  setPhotoEditorOpen((open) => !open);
                  setPhotoError(null);
                }}
                aria-label="Change profile picture"
                className="absolute -bottom-1 -right-1 flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-blue-600 text-white shadow-sm transition-colors hover:bg-blue-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
              >
                <Camera className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            <div>
              <h2 className="font-display text-lg font-semibold text-slate-900">
                {profile?.displayName || user.displayName}
              </h2>
              <p className="text-xs text-slate-500">
                Private account email: {user.email || 'Hidden'}
              </p>
              <button
                type="button"
                onClick={() => {
                  setPhotoEditorOpen((open) => !open);
                  setPhotoError(null);
                }}
                className="mt-1.5 text-xs font-medium text-blue-600 hover:text-blue-700 focus:outline-none focus-visible:underline"
              >
                {photoEditorOpen ? 'Close photo options' : 'Change profile picture'}
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void logout()}
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Sign out</span>
          </button>
        </div>

        {photoEditorOpen && (
          <div className="mt-5 rounded-xl bg-slate-50 p-4 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-medium text-slate-900">Choose a profile picture</p>
              <button
                type="button"
                onClick={() => setPhotoEditorOpen(false)}
                aria-label="Close photo picker"
                className="rounded-md p-1 text-slate-500 hover:bg-slate-200/70 hover:text-slate-800"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={(e) => void handleGalleryFileChange(e)}
                className="sr-only"
                aria-label="Upload profile picture from gallery"
              />
              <button
                type="button"
                disabled={savingPhoto}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap"
              >
                <ImagePlus className="h-4 w-4" aria-hidden="true" />
                <span>{savingPhoto ? 'Updating photo...' : 'Choose from phone gallery'}</span>
              </button>
              <span className="text-xs text-slate-500">
                Or pick a portrait or paste a link below.
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {PRESET_AVATARS.map((avatar) => {
                const selected = photoURL === avatar.url;
                return (
                  <button
                    key={avatar.id}
                    type="button"
                    disabled={savingPhoto}
                    onClick={() => void persistPhoto(avatar.url, 'Profile picture updated.')}
                    aria-label={`Select ${avatar.label}`}
                    className={`relative h-14 w-14 overflow-hidden rounded-full transition-transform hover:scale-105 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 disabled:opacity-60 ${
                      selected ? 'ring-2 ring-blue-600 ring-offset-2' : 'ring-1 ring-slate-200'
                    }`}
                  >
                    <img
                      src={avatar.url}
                      alt={avatar.label}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                    {selected && (
                      <span className="absolute inset-0 flex items-center justify-center bg-slate-900/35 text-white">
                        <Check className="h-4 w-4" aria-hidden="true" />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="prof-photo-url"
                className="block text-xs font-medium text-slate-700"
              >
                Or paste an image URL
              </label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <div className="relative flex-1">
                  <Link2
                    className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                    aria-hidden="true"
                  />
                  <input
                    id="prof-photo-url"
                    type="url"
                    maxLength={LIMITS.url}
                    value={customPhotoInput}
                    onChange={(e) => {
                      setCustomPhotoInput(e.target.value);
                      if (photoError) setPhotoError(null);
                    }}
                    placeholder="https://example.com/your-photo.jpg"
                    className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
                  />
                </div>
                <button
                  type="button"
                  disabled={savingPhoto || !customPhotoInput.trim()}
                  onClick={() => void handleApplyCustomPhoto()}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                >
                  {savingPhoto ? 'Saving...' : 'Use image'}
                </button>
              </div>
              {photoFailed && photoURL && (
                <p className="text-xs font-medium text-amber-700">
                  That image link could not be loaded. Try another link or pick a portrait above.
                </p>
              )}
              {photoError && <p className="text-xs font-medium text-red-600">{photoError}</p>}
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              {user.photoURL && photoURL !== user.photoURL && (
                <button
                  type="button"
                  disabled={savingPhoto}
                  onClick={() =>
                    void persistPhoto(user.photoURL || '', 'Restored Google profile picture.')
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-60 whitespace-nowrap"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Use Google photo</span>
                </button>
              )}
              {photoURL && (
                <button
                  type="button"
                  disabled={savingPhoto}
                  onClick={() => void persistPhoto('', 'Profile picture removed.')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-60 whitespace-nowrap"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Remove photo</span>
                </button>
              )}
            </div>
          </div>
        )}

        <form onSubmit={handleSave} className="mt-5 space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-700" htmlFor="prof-name">
                Display name
              </label>
              <input
                id="prof-name"
                required
                maxLength={LIMITS.displayName}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700" htmlFor="prof-status">
                Availability
              </label>
              <select
                id="prof-status"
                value={availability}
                onChange={(e) => setAvailability(e.target.value as AvailabilityStatus)}
                className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
              >
                <option value="Available">Available</option>
                <option value="In a call">In a call</option>
                <option value="Away">Away</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700" htmlFor="prof-loc">
              Location
            </label>
            <input
              id="prof-loc"
              maxLength={LIMITS.location}
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="San Francisco / Remote"
              className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700" htmlFor="prof-headline">
              Short bio / headline
            </label>
            <input
              id="prof-headline"
              maxLength={LIMITS.headline}
              value={headline}
              onChange={(e) => setHeadline(e.target.value)}
              placeholder="What you are watching, building, or looking for next..."
              className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </div>

          {error && <p className="text-xs font-medium text-red-600">{error}</p>}
          {savedOk && (
            <p className="flex items-center gap-1.5 text-xs font-medium text-emerald-700">
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{savedMessage}</span>
            </p>
          )}

          <div className="pt-1">
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-blue-600 px-5 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Save profile'}
            </button>
          </div>
        </form>
      </div>

      <PWAInstallButton variant="card" />
    </div>
  );
}
