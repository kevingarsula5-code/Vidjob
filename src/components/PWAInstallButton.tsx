import { useState } from 'react';
import { Download, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'sidebar' | 'card' | 'compact';
  className?: string;
}

export function PWAInstallButton({
  variant = 'sidebar',
  className = '',
}: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      {variant === 'card' ? (
        <div
          className={`flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-5 ${className}`}
        >
          <div className="flex items-start gap-3 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
              <Smartphone className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Install vidjob app
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                {isIOS
                  ? 'Add vidjob to your iPhone or iPad home screen for full-screen launch.'
                  : 'Download vidjob to your home screen or desktop for quick access.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleClick()}
            className="flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{isIOS ? 'Install on iOS' : 'Install app'}</span>
          </button>
        </div>
      ) : variant === 'compact' ? (
        <button
          type="button"
          onClick={() => void handleClick()}
          className={`flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap ${className}`}
        >
          <Download className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{isIOS ? 'Install on iOS' : 'Install app'}</span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => void handleClick()}
          className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 whitespace-nowrap ${className}`}
        >
          <Download className="h-4 w-4 shrink-0 text-blue-600" aria-hidden="true" />
          <span>{isIOS ? 'Install on iOS' : 'Install app'}</span>
        </button>
      )}

      {showGuide && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/45 p-4"
          onClick={() => setShowGuide(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="install-guide-title"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-6"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3
                  id="install-guide-title"
                  className="font-display text-lg font-semibold text-slate-900"
                >
                  {isIOS ? 'Install on iPhone / iPad' : 'Install vidjob'}
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  Run vidjob like a standalone app on your device.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close install instructions"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {isIOS ? (
              <ol className="mt-4 space-y-2.5 text-sm text-slate-700">
                <li>1. Open vidjob in <strong>Safari</strong>.</li>
                <li>2. Tap the <strong>Share</strong> icon in the toolbar.</li>
                <li>3. Scroll down and tap <strong>Add to Home Screen</strong>.</li>
              </ol>
            ) : (
              <div className="mt-4 space-y-3 text-sm text-slate-700">
                <p className="text-xs leading-relaxed text-slate-600">
                  Open the shared vidjob link directly in its own browser tab (outside any preview frame), then:
                </p>
                <ul className="space-y-2 text-xs text-slate-700">
                  <li>
                    <strong>Android (Chrome):</strong> Tap the menu (<strong>⋮</strong>) → <strong>Install app</strong> or <strong>Add to Home screen</strong>.
                  </li>
                  <li>
                    <strong>iPhone / iPad (Safari):</strong> Tap <strong>Share</strong> → <strong>Add to Home Screen</strong>.
                  </li>
                  <li>
                    <strong>Desktop (Chrome / Edge):</strong> Click the install icon in the address bar.
                  </li>
                </ul>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-5 w-full rounded-lg bg-slate-900 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-800"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
}
