import { useCallback, useEffect, useRef, useState } from 'react';
import { getDirectCallHistory } from '../../api/callApi.js';

const reasons = { timeout: 'Timed out', declined: 'Declined', busy: 'Busy', cancelled: 'Cancelled', hangup: 'Ended' };
const maxEntries = 100;
const validTime = (value) => Number.isFinite(value) && Number.isFinite(new Date(value).getTime());
const duration = (item) => {
  if (!validTime(item.acceptedAt) || !validTime(item.endedAt) || item.endedAt < item.acceptedAt) return null;
  const seconds = Math.floor((item.endedAt - item.acceptedAt) / 1000);
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
};
function parsePage(data) {
  if (!Array.isArray(data?.calls) || data.calls.length > 20 ||
      !(data.next === null || (typeof data.next === 'string' && data.next === data.calls.at(-1)?.id))) {
    throw new Error('Invalid call history page');
  }
  if (data.calls.some(item => !item || typeof item.id !== 'string' ||
      !['incoming', 'outgoing'].includes(item.direction) || !['audio', 'video'].includes(item.kind) ||
      typeof item.missed !== 'boolean' || !validTime(item.createdAt) || !validTime(item.endedAt) ||
      !item.peer || typeof item.peer.id !== 'string' ||
      ![item.peer.displayName, item.peer.username].every(value => value == null || typeof value === 'string') ||
      !(item.acceptedAt === null || validTime(item.acceptedAt)) ||
      !(item.reason === null || typeof item.reason === 'string'))) throw new Error('Invalid call history record');
  return data;
}

export function CallHistoryDialog({ onClose }) {
  const dialog = useRef(null);
  const session = useRef(null);
  const [items, setItems] = useState([]);
  const [next, setNext] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const load = useCallback(async (before = null) => {
    const current = session.current;
    if (!current || current.busy || current.abort.signal.aborted) return;
    current.busy = true;
    setLoading(true);
    setError('');
    if (!before) { setItems([]); setNext(null); }
    try {
      const { data } = await getDirectCallHistory(before, current.abort.signal);
      if (current.abort.signal.aborted) return;
      const page = parsePage(data);
      setItems(previous => [...new Map([...(before ? previous : []), ...page.calls].map(item => [item.id, item])).values()].slice(0, maxEntries));
      setNext(page.next === before ? null : page.next);
    } catch (failure) {
      if (current.abort.signal.aborted) return;
      if ([401, 403, 404].includes(failure.response?.status)) {
        setItems([]);
        setNext(null);
      }
      setError('Could not load call history. Try refreshing.');
    } finally {
      current.busy = false;
      if (!current.abort.signal.aborted) setLoading(false);
    }
  }, []);
  useEffect(() => {
    const node = dialog.current;
    const focus = document.activeElement;
    const current = { abort: new AbortController(), busy: false };
    session.current = current;
    node.showModal();
    void load();
    return () => {
      current.abort.abort();
      if (node.open) node.close();
      if (focus instanceof HTMLElement && focus.isConnected) focus.focus();
    };
  }, [load]);

  return <dialog ref={dialog} aria-labelledby="call-history-title" onCancel={event => { event.preventDefault(); onClose(); }}
    className="mx-auto my-auto w-[min(92vw,36rem)] max-h-[80dvh] overflow-auto rounded-xl border border-slate-300 bg-white p-5 text-slate-900 backdrop:bg-black/60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
    <header className="flex items-center justify-between gap-3">
      <h2 id="call-history-title" className="text-lg font-semibold">Call history</h2>
      <button type="button" className="min-h-11 px-3" onClick={onClose}>Close</button>
    </header>
    <button type="button" disabled={loading} className="min-h-11 underline" onClick={() => void load()}>Refresh history</button>
    {loading && <p role="status">Loading call history…</p>}
    {error && <p role="alert">{error}</p>}
    {!loading && !error && items.length === 0 && <p>No completed calls yet.</p>}
    <ul className="divide-y divide-slate-200 dark:divide-slate-700">
      {items.map(item => <li key={item.id} className="py-3 break-words">
        <p className="font-medium">{item.peer?.displayName || item.peer?.username || 'Member'}</p>
        <p>{item.missed ? 'Missed' : item.direction === 'incoming' ? 'Incoming' : 'Outgoing'} {item.kind === 'audio' ? 'voice' : 'video'} call</p>
        <p className="text-sm"><time dateTime={new Date(item.createdAt).toISOString()}>{new Date(item.createdAt).toLocaleString()}</time>
          {' · '}{Object.hasOwn(reasons, item.reason) ? reasons[item.reason] : 'Ended'}{duration(item) ? ` · ${duration(item)}` : ''}</p>
      </li>)}
    </ul>
    {next && items.length < maxEntries && <button type="button" disabled={loading} className="min-h-11 underline"
      onClick={() => void load(next)}>Load older calls</button>}
    {next && items.length >= maxEntries && <p className="py-2 text-sm">Showing up to 100 recent calls.</p>}
  </dialog>;
}
