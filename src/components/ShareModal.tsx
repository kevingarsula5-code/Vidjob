import { useState } from 'react';
import { Send, X } from 'lucide-react';
import type { Conversation, SharePayload } from '../types/app';

interface ShareModalProps {
  payload: SharePayload | null;
  conversations: Conversation[];
  onClose: () => void;
  onConfirm: (conversationId: string, note: string, payload: SharePayload) => Promise<void>;
}

export function ShareModal({ payload, conversations, onClose, onConfirm }: ShareModalProps) {
  const [selectedId, setSelectedId] = useState('community-lounge');
  const [note, setNote] = useState(payload?.defaultMessage || '');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!payload) return null;

  const targetList: { id: string; title: string; subtitle: string }[] = [
    {
      id: 'community-lounge',
      title: 'Community Lounge',
      subtitle: 'Shared chat room',
    },
    ...conversations
      .filter((c) => c.id !== 'community-lounge')
      .map((c) => ({
        id: c.id,
        title: c.title,
        subtitle:
          c.kind === 'group'
            ? `Group chat · ${c.participantIds.length} members`
            : 'Direct message',
      })),
  ];

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSending(true);
    setError(null);
    try {
      await onConfirm(selectedId, note.trim() || payload.defaultMessage, payload);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not share message.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/40 p-4">
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900">
              Share to chat
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              Send this {payload.shareType} into a conversation with friends.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share dialog"
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-3">
          <p className="text-xs font-medium text-slate-500 capitalize">
            {payload.shareType}
          </p>
          <p className="mt-0.5 text-sm font-semibold text-slate-900 truncate">
            {payload.shareTitle}
          </p>
          <p className="text-xs text-slate-600 truncate">{payload.shareSubtitle}</p>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700" htmlFor="share-target">
              Destination
            </label>
            <select
              id="share-target"
              value={selectedId}
              onChange={(e) => setSelectedId(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            >
              {targetList.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title} — {item.subtitle}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700" htmlFor="share-note">
              Message
            </label>
            <textarea
              id="share-note"
              rows={3}
              maxLength={600}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Add a note for your friends..."
              className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20"
            />
          </div>

          {error && <p className="text-xs font-medium text-red-600">{error}</p>}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={sending}
              className="flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap"
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{sending ? 'Sending...' : 'Send'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
