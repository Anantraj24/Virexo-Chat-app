import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, BellOff } from 'lucide-react';
import { getConversationNotificationPreference, putConversationNotificationPreference } from '../../api/conversationApi.js';
import { useAuthStore } from '../../store/useAuthStore';

export function ConversationNotificationControl({ accountId, conversationId }) {
  const [muted, setMuted] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const request = useRef(null);

  const run = useCallback(async (desired) => {
    if (useAuthStore.getState().user?.id !== accountId) return;
    request.current?.abort();
    const abort = new AbortController();
    request.current = abort;
    setBusy(true);
    setError(false);
    try {
      const response = desired === undefined
        ? await getConversationNotificationPreference(conversationId, abort.signal)
        : await putConversationNotificationPreference(conversationId, desired, abort.signal);
      if (abort.signal.aborted || useAuthStore.getState().user?.id !== accountId) return;
      const value = response?.data?.muted;
      if (typeof value !== 'boolean' || (desired !== undefined && desired !== value)) throw new Error('Preference not confirmed');
      setMuted(value);
    } catch {
      if (!abort.signal.aborted && useAuthStore.getState().user?.id === accountId) {
        setMuted(null);
        setError(true);
      }
    } finally {
      if (!abort.signal.aborted && request.current === abort) setBusy(false);
    }
  }, [accountId, conversationId]);

  useEffect(() => {
    setMuted(null);
    void run();
    return () => request.current?.abort();
  }, [run]);

  return <section className="mb-4 pb-3 border-b border-[var(--vx-line)]" aria-label="Conversation notifications">
    <h3>Notifications</h3>
    <p className="text-sm text-[var(--vx-muted)]">Silence new message notifications for this conversation on your account. Messages still arrive.</p>
    {muted !== null && <button type="button" role="switch" aria-checked={muted} aria-label="Mute message notifications"
      disabled={busy} className="min-h-11 w-full flex items-center justify-between text-left"
      onClick={() => void run(!muted)}>
      <span className="flex items-center gap-2">{muted ? <BellOff size={17} aria-hidden="true" /> : <Bell size={17} aria-hidden="true" />}
        Mute message notifications</span>
      <span>{busy ? 'Saving…' : muted ? 'On' : 'Off'}</span>
    </button>}
    {busy && muted === null && <p role="status">Loading notification preference…</p>}
    {error && <p role="alert">Preference unavailable or not confirmed. Refresh before trying again.</p>}
    <button type="button" disabled={busy} className="min-h-11 underline" onClick={() => void run()}>Refresh notification preference</button>
  </section>;
}
