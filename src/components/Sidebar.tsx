import { useEffect, useState } from 'react';
import {
  Briefcase,
  LogIn,
  MessageSquare,
  Phone,
  PlaySquare,
  UserCircle2,
} from 'lucide-react';
import { TabId, type Profile } from '../types/app';
import type { User } from 'firebase/auth';
import { VjLogo } from './VjLogo';
import { PWAInstallButton } from './PWAInstallButton';

interface SidebarProps {
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
  user: User | null;
  profile: Profile | null;
  authBusy: boolean;
  onSignIn: () => void;
  pendingRequestsCount: number;
  incomingCallsCount: number;
}

const NAV_ITEMS: { id: TabId; label: string; icon: typeof PlaySquare }[] = [
  { id: TabId.WATCH, label: 'Watch', icon: PlaySquare },
  { id: TabId.CHAT, label: 'Chat', icon: MessageSquare },
  { id: TabId.CALLS, label: 'Calls', icon: Phone },
  { id: TabId.JOBS, label: 'Jobs', icon: Briefcase },
  { id: TabId.PROFILE, label: 'Profile', icon: UserCircle2 },
];

export function Sidebar({
  activeTab,
  onSelectTab,
  user,
  profile,
  authBusy,
  onSignIn,
  pendingRequestsCount,
  incomingCallsCount,
}: SidebarProps) {
  const displayName = profile?.displayName || user?.displayName || 'Guest';
  const avatarUrl = profile ? profile.photoURL : user?.photoURL || '';
  const [avatarFailed, setAvatarFailed] = useState(false);

  useEffect(() => {
    setAvatarFailed(false);
  }, [avatarUrl]);

  const initials = displayName
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('');

  return (
    <>
      {/* Desktop sidebar */}
      <aside className="hidden lg:flex lg:w-60 lg:shrink-0 lg:flex-col lg:border-r lg:border-slate-200 lg:bg-white">
        <div className="flex h-16 items-center px-6 border-b border-slate-100">
          <button
            type="button"
            onClick={() => onSelectTab(TabId.WATCH)}
            className="flex items-center gap-2.5 font-display text-xl font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded"
          >
            <VjLogo size={30} variant="dark" className="shrink-0" />
            <span>vidjob</span>
          </button>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1" aria-label="Main navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            const count =
              item.id === TabId.CHAT
                ? pendingRequestsCount
                : item.id === TabId.CALLS
                  ? incomingCallsCount
                  : 0;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                  active
                    ? 'bg-blue-50 text-blue-700'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-3">
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{item.label}</span>
                </span>
                {count > 0 && (
                  <span className="font-mono text-xs font-semibold text-blue-700 tabular-nums">
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="px-3 pb-2">
          <PWAInstallButton variant="sidebar" />
        </div>

        <div className="border-t border-slate-100 p-4">
          {user ? (
            <button
              type="button"
              onClick={() => onSelectTab(TabId.PROFILE)}
              className="flex w-full items-center gap-3 rounded-lg p-2 text-left transition-colors hover:bg-slate-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
            >
              {avatarUrl && !avatarFailed ? (
                <img
                  src={avatarUrl}
                  alt={displayName}
                  referrerPolicy="no-referrer"
                  onError={() => setAvatarFailed(true)}
                  className="h-9 w-9 rounded-full object-cover bg-slate-100 shrink-0"
                />
              ) : (
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-900 text-xs font-semibold text-white">
                  {initials || 'V'}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-slate-900">{displayName}</p>
                <p className="truncate text-xs text-slate-500">
                  {profile?.availability || 'Available'}
                </p>
              </div>
            </button>
          ) : (
            <button
              type="button"
              onClick={onSignIn}
              disabled={authBusy}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap"
            >
              <LogIn className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{authBusy ? 'Signing in...' : 'Sign in with Google'}</span>
            </button>
          )}
        </div>
      </aside>

      {/* Mobile bottom navigation bar (56px height, well under 15% cap) */}
      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-40 flex h-14 items-center justify-around border-t border-slate-200 bg-white lg:hidden"
      >
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`flex h-full flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                active ? 'text-blue-600' : 'text-slate-500'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>
    </>
  );
}
