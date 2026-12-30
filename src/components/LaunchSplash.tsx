import { useEffect, useRef, useState } from 'react';
import { VjLogo } from './VjLogo';

interface LaunchSplashProps {
  onComplete: () => void;
}

export function LaunchSplash({ onComplete }: LaunchSplashProps) {
  const [phase, setPhase] = useState<'enter' | 'exit'>('enter');
  const dismissTimerRef = useRef<number | null>(null);
  const completedRef = useRef(false);

  const finish = () => {
    if (completedRef.current) return;
    completedRef.current = true;
    onComplete();
  };

  useEffect(() => {
    const exitTimer = window.setTimeout(() => {
      setPhase('exit');
    }, 1150);

    const doneTimer = window.setTimeout(() => {
      if (!completedRef.current) {
        completedRef.current = true;
        onComplete();
      }
    }, 1500);

    return () => {
      window.clearTimeout(exitTimer);
      window.clearTimeout(doneTimer);
      if (dismissTimerRef.current !== null) {
        window.clearTimeout(dismissTimerRef.current);
      }
    };
  }, [onComplete]);

  const handleDismiss = () => {
    setPhase('exit');
    if (dismissTimerRef.current !== null) return;
    dismissTimerRef.current = window.setTimeout(finish, 280);
  };

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label="Opening vidjob. Click to skip intro."
      onClick={handleDismiss}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape') {
          e.preventDefault();
          handleDismiss();
        }
      }}
      className={`fixed inset-0 z-[100] flex flex-col items-center justify-center bg-[#0F172A] select-none cursor-pointer transition-opacity duration-300 ease-out focus:outline-none ${
        phase === 'exit' ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      <div className="flex flex-col items-center gap-5">
        <div className="vj-splash-mark relative">
          <VjLogo
            size={96}
            variant="light"
            className="shadow-2xl shadow-blue-950/50"
          />
        </div>
        <div className="vj-splash-wordmark flex flex-col items-center">
          <span className="font-display text-3xl font-bold tracking-tight text-white">
            vidjob
          </span>
        </div>
      </div>
    </div>
  );
}
