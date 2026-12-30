import { useEffect, useState } from 'react';
import { RefreshCw, WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { VjLogo } from './VjLogo';

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  const [checking, setChecking] = useState(false);
  const [retryNotice, setRetryNotice] = useState<string | null>(null);
  const [verifiedOnline, setVerifiedOnline] = useState(true);

  useEffect(() => {
    setVerifiedOnline(isOnline);
    if (isOnline) {
      setRetryNotice(null);
    }
  }, [isOnline]);

  useEffect(() => {
    if (verifiedOnline) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [verifiedOnline]);

  const handleCheckConnection = async () => {
    setChecking(true);
    setRetryNotice(null);
    try {
      const res = await fetch('/manifest.webmanifest', {
        method: 'GET',
        cache: 'no-store',
      });
      if (res.ok && navigator.onLine) {
        setVerifiedOnline(true);
        return;
      }
      setRetryNotice('Still offline. Turn on Wi-Fi or mobile data and try again.');
    } catch {
      setRetryNotice('Still offline. Turn on Wi-Fi or mobile data and try again.');
    } finally {
      setChecking(false);
    }
  };

  if (verifiedOnline) return null;

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="online-required-title"
      className="fixed inset-0 z-[100] flex items-center justify-center bg-[#0B0F19] p-6 text-white"
    >
      <div className="flex w-full max-w-sm flex-col items-center text-center">
        <VjLogo size={56} variant="light" />

        <div className="mt-6 flex h-12 w-12 items-center justify-center rounded-full bg-white/10 text-amber-400">
          <WifiOff className="h-6 w-6" aria-hidden="true" />
        </div>

        <h2
          id="online-required-title"
          className="mt-4 font-display text-xl font-semibold text-white"
        >
          Internet connection required
        </h2>

        <p className="mt-2 text-sm leading-relaxed text-slate-300">
          vidjob needs an active online connection for live videos, chats, video calls, and jobs. Reconnect to keep using the app.
        </p>

        {retryNotice && (
          <p className="mt-3 text-xs font-medium text-amber-300">{retryNotice}</p>
        )}

        <button
          type="button"
          disabled={checking}
          onClick={() => void handleCheckConnection()}
          className="mt-6 flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:opacity-60"
        >
          <RefreshCw
            className={`h-4 w-4 ${checking ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>{checking ? 'Checking...' : 'Check connection'}</span>
        </button>
      </div>
    </div>
  );
}
