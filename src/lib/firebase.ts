import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function isPermissionError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  return msg.includes('Missing or insufficient permissions') || msg.includes('PERMISSION_DENIED');
}

export function isMissingIndexError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error);
  return (
    msg.includes('requires an index') ||
    msg.includes('failed-precondition') ||
    msg.includes('FAILED_PRECONDITION')
  );
}

export function formatFriendlyError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  if (raw.includes('Quota exceeded')) {
    return 'Daily database quota reached. Quota resets at midnight Pacific.';
  }
  if (raw.includes('popup-closed-by-user')) {
    return 'Sign-in was canceled before completing.';
  }
  if (raw.includes('auth/popup-blocked')) {
    return 'Pop-up was blocked by your browser. Please allow pop-ups and try again.';
  }
  if (raw.includes('PERMISSION_DENIED') || raw.includes('Missing or insufficient permissions')) {
    return 'You do not have permission for that action. Please ensure you are signed in with a verified Google account.';
  }
  try {
    const parsed = JSON.parse(raw) as Partial<FirestoreErrorInfo>;
    if (parsed?.error) return parsed.error;
  } catch {
    // Non-JSON error message
  }
  return raw;
}

// Validation constants mirrored verbatim from firebase-blueprint.json
export const ID_PATTERN = /^[a-zA-Z0-9_-]+$/;

export const LIMITS = {
  id: 128,
  displayName: 80,
  headline: 120,
  location: 80,
  email: 160,
  url: 500,
  profilePhoto: 25000,
  portfolioUrl: 300,
  videoTitle: 120,
  videoDescription: 800,
  videoDuration: 16,
  commentText: 600,
  jobTitle: 120,
  company: 100,
  salaryRange: 60,
  jobDescription: 2000,
  jobRequirements: 1000,
  fullName: 100,
  coverNote: 1500,
  availability: 60,
  conversationTitle: 80,
  messageText: 1200,
  lastMessageText: 300,
  shareTitle: 120,
  shareSubtitle: 120,
  roomCode: 32,
  sdp: 25000,
  candidate: 2000,
} as const;

export function sanitizeId(input: string): string {
  const cleaned = input.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, LIMITS.id);
  return cleaned || 'item';
}

export function normalizeUrl(raw: string, maxLen: number = LIMITS.url): string {
  const trimmed = raw.trim().slice(0, maxLen);
  if (!trimmed) return '';
  if (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('/src/assets/')
  ) {
    return trimmed;
  }
  return '';
}

const AVATAR_DATA_URL_PATTERN = /^data:image\/(jpeg|webp);base64,[A-Za-z0-9+/=]+$/;

export function normalizeProfilePhotoUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.length <= LIMITS.profilePhoto && AVATAR_DATA_URL_PATTERN.test(trimmed)) {
    return trimmed;
  }
  return normalizeUrl(trimmed, LIMITS.url);
}

export async function compressImageToAvatarDataUrl(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose an image file from your gallery.');
  }
  if (file.size > 15 * 1024 * 1024) {
    throw new Error('Please choose an image smaller than 15 MB.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read that image. Try a JPEG or PNG photo.'));
      el.src = objectUrl;
    });

    const side = Math.min(img.naturalWidth, img.naturalHeight);
    if (side <= 0) {
      throw new Error('Could not read image dimensions.');
    }
    const sx = Math.floor((img.naturalWidth - side) / 2);
    const sy = Math.floor((img.naturalHeight - side) / 2);

    const attempts: { size: number; quality: number }[] = [
      { size: 160, quality: 0.78 },
      { size: 144, quality: 0.68 },
      { size: 128, quality: 0.6 },
      { size: 112, quality: 0.5 },
      { size: 96, quality: 0.45 },
    ];

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not prepare image preview.');
    }

    for (const attempt of attempts) {
      canvas.width = attempt.size;
      canvas.height = attempt.size;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, attempt.size, attempt.size);
      ctx.drawImage(img, sx, sy, side, side, 0, 0, attempt.size, attempt.size);

      const dataUrl = canvas.toDataURL('image/jpeg', attempt.quality);
      if (dataUrl.length <= LIMITS.profilePhoto && AVATAR_DATA_URL_PATTERN.test(dataUrl)) {
        return dataUrl;
      }
    }

    throw new Error('That photo is too complex to compress. Please try another photo.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function clampString(value: string, maxLen: number): string {
  return value.trim().slice(0, maxLen);
}

export function pairId(uidA: string, uidB: string): string {
  return [sanitizeId(uidA), sanitizeId(uidB)].sort().join('_').slice(0, LIMITS.id);
}

export function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i += 1) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return `room-${out}`;
}

export function extractYouTubeEmbedUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.hostname.includes('youtu.be')) {
      const id = parsed.pathname.replace('/', '').split('/')[0].trim();
      if (ID_PATTERN.test(id)) return `https://www.youtube-nocookie.com/embed/${id}`;
    }
    if (parsed.hostname.includes('youtube.com')) {
      if (parsed.pathname.startsWith('/embed/')) {
        const id = parsed.pathname.replace('/embed/', '').split('/')[0];
        if (ID_PATTERN.test(id)) return `https://www.youtube-nocookie.com/embed/${id}`;
      }
      if (parsed.pathname.startsWith('/shorts/')) {
        const id = parsed.pathname.replace('/shorts/', '').split('/')[0];
        if (ID_PATTERN.test(id)) return `https://www.youtube-nocookie.com/embed/${id}`;
      }
      const v = parsed.searchParams.get('v');
      if (v && ID_PATTERN.test(v)) return `https://www.youtube-nocookie.com/embed/${v}`;
    }
    if (parsed.hostname.includes('vimeo.com')) {
      const id = parsed.pathname.replace(/^\/+/, '').split('/')[0];
      if (/^\d+$/.test(id)) return `https://player.vimeo.com/video/${id}`;
    }
  } catch {
    return null;
  }
  return null;
}

export function isDirectVideoFile(rawUrl: string): boolean {
  return /\.(mp4|webm|ogg)(\?.*)?$/i.test(rawUrl.trim());
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();
