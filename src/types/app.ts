import type { Timestamp } from 'firebase/firestore';

export enum TabId {
  WATCH = 'watch',
  CHAT = 'chat',
  CALLS = 'calls',
  JOBS = 'jobs',
  PROFILE = 'profile',
}

export const VIDEO_CATEGORIES = [
  'Design',
  'Engineering',
  'Music',
  'Travel',
  'Career',
  'Lifestyle',
] as const;
export type VideoCategory = (typeof VIDEO_CATEGORIES)[number];

export const INDUSTRIES = [
  'Software',
  'Design',
  'Media',
  'Finance',
  'Healthcare',
  'Operations',
] as const;
export type Industry = (typeof INDUSTRIES)[number];

export const LOCATIONS = [
  'Remote',
  'San Francisco, United States',
  'New York, United States',
  'London, United Kingdom',
  'Toronto, Canada',
  'Manila, Philippines',
  'Singapore, Singapore',
  'Tokyo, Japan',
  'Berlin, Germany',
  'Sydney, Australia',
  'Paris, France',
  'Dubai, United Arab Emirates',
  'Bengaluru, India',
] as const;

export const COUNTRIES = [
  'Remote',
  'United States',
  'United Kingdom',
  'Canada',
  'Philippines',
  'Singapore',
  'Japan',
  'Germany',
  'Australia',
  'France',
  'United Arab Emirates',
  'India',
] as const;

export type JobLocation = string;

export const WORK_MODES = ['Remote', 'Hybrid', 'On-site'] as const;
export type WorkMode = (typeof WORK_MODES)[number];

export const EMPLOYMENT_TYPES = [
  'Full-time',
  'Part-time',
  'Contract',
  'Internship',
] as const;
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];

export type AvailabilityStatus = 'Available' | 'In a call' | 'Away';
export type ApplicationStatus = 'applied' | 'reviewing' | 'interview' | 'offer' | 'withdrawn';
export type FriendshipStatus = 'pending' | 'accepted' | 'declined';
export type CallMode = 'video' | 'audio';
export type CallStatus = 'ringing' | 'active' | 'ended';
export type ShareType = 'none' | 'job' | 'video' | 'call';

export interface Profile {
  uid: string;
  displayName: string;
  headline: string;
  location: string;
  photoURL: string;
  availability: AvailabilityStatus;
  visibility: 'public';
  updatedAt?: Timestamp | null;
}

export interface VideoItem {
  id: string;
  title: string;
  description: string;
  creatorId: string;
  creatorName: string;
  category: VideoCategory;
  duration: string;
  videoUrl: string;
  thumbnailUrl: string;
  visibility: 'public';
  createdAt?: Timestamp | null;
  isSample?: boolean;
}

export interface VideoComment {
  id: string;
  videoId: string;
  authorId: string;
  authorName: string;
  text: string;
  visibility: 'public';
  createdAt?: Timestamp | null;
}

export interface JobPosting {
  id: string;
  title: string;
  company: string;
  industry: Industry;
  location: JobLocation;
  workMode: WorkMode;
  employmentType: EmploymentType;
  salaryRange: string;
  description: string;
  requirements: string;
  posterId: string;
  posterName: string;
  status: 'open' | 'closed';
  visibility: 'public';
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
  isSample?: boolean;
}

export interface JobApplication {
  id: string;
  jobId: string;
  jobTitle: string;
  company: string;
  posterId: string;
  applicantId: string;
  fullName: string;
  email: string;
  portfolioUrl: string;
  coverNote: string;
  availability: string;
  status: ApplicationStatus;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface Friendship {
  id: string;
  requesterId: string;
  requesterName: string;
  recipientId: string;
  recipientName: string;
  participantIds: string[];
  status: FriendshipStatus;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface Conversation {
  id: string;
  title: string;
  kind: 'direct' | 'lounge' | 'group';
  participantIds: string[];
  lastMessageText: string;
  lastMessageSender: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface ChatMessage {
  id: string;
  conversationId: string;
  senderId: string;
  senderName: string;
  text: string;
  shareType: ShareType;
  shareRefId: string;
  shareTitle: string;
  shareSubtitle: string;
  createdAt?: Timestamp | null;
}

export interface CallSession {
  id: string;
  roomCode: string;
  callerId: string;
  callerName: string;
  calleeId: string;
  calleeName: string;
  mode: CallMode;
  status: CallStatus;
  participantIds: string[];
  offerSdp: string;
  offerType: string;
  answerSdp: string;
  answerType: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface SharePayload {
  shareType: Exclude<ShareType, 'none'>;
  shareRefId: string;
  shareTitle: string;
  shareSubtitle: string;
  defaultMessage: string;
}
