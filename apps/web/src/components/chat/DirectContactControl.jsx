import { useCallback, useEffect, useRef, useState } from 'react';
import { getOwnContactBlock, putOwnContactBlock } from '../../api/userApi.js';
import { useAuthStore } from '../../store/useAuthStore';

export function DirectContactControl({ accountId, peerId }) {
  const active = useRef(null);
  const [blocked, setBlocked] = useState(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState(false);

  const run = useCallback(async (desired) => {
    if (useAuthStore.getState().user?.id !== accountId) return;
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    const current = () => !controller.signal.aborted && active.current === controller &&
      useAuthStore.getState().user?.id === accountId;
    setBusy(true); setConfirm(false); setBlocked(null); setError(false);
    try {
      const result = desired === undefined
        ? await getOwnContactBlock(peerId, controller.signal)
        : await putOwnContactBlock(peerId, desired, controller.signal);
      if (!current()) return;
      const value = result?.data?.blocked;
      if (typeof value !== 'boolean' || (desired !== undefined && value !== desired)) throw new Error('Not confirmed');
      setBlocked(value);
    } catch {
      if (current()) setError(true);
    } finally { if (current()) setBusy(false); }
  }, [accountId, peerId]);

  useEffect(() => { void run(); return () => active.current?.abort(); }, [run]);

  return <section aria-label="Direct contact controls" className="mb-4 pb-3 border-b border-[var(--vx-line)] space-y-2">
    <h3>Direct contact</h3>
    <p className="text-sm text-[var(--vx-muted)]">Blocking stops new direct messages and calls between you. Existing chats and shared groups stay available.</p>
    {blocked !== null && <p role="status">{blocked ? 'You blocked this contact.' : 'You have not blocked this contact.'}</p>}
    {busy && <p role="status">Checking contact preference…</p>}
    {error && <p role="alert">Preference not confirmed. Refresh to try again.</p>}
    {blocked === false && !confirm && <button type="button" disabled={busy} className="min-h-11 underline" onClick={() => setConfirm(true)}>Block direct contact</button>}
    {confirm && blocked === false && <div role="group" aria-label="Confirm blocking" className="space-y-2">
      <p>Block this contact? This also ends any current direct call.</p>
      <div className="flex flex-wrap gap-3">
        <button type="button" className="min-h-11 underline" onClick={() => void run(true)}>Confirm block</button>
        <button type="button" className="min-h-11 underline" onClick={() => setConfirm(false)}>Cancel</button>
      </div>
    </div>}
    {blocked === true && <button type="button" disabled={busy} className="min-h-11 underline" onClick={() => void run(false)}>Unblock direct contact</button>}
    <button type="button" disabled={busy} className="min-h-11 underline block" onClick={() => void run()}>Refresh contact preference</button>
  </section>;
}
