import { useEffect, useRef, useState } from 'react';
import { reportApi } from '../../api/reportApi';

const kinds = { user: 'User', message: 'Message', conversation: 'Conversation', unknown: 'Report' };
const reasons = { spam: 'Spam', harassment: 'Harassment', inappropriate: 'Inappropriate content', other: 'Other' };
const statuses = { pending: 'Pending', investigating: 'Investigating', resolved: 'Resolved', dismissed: 'Dismissed' };
const label = (labels, value, fallback) => Object.hasOwn(labels, value) ? labels[value] : fallback;
const maxEntries = 100;

export function MyReports() {
  const session = useRef(null);
  const [items, setItems] = useState(null);
  const [next, setNext] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const current = { abort: new AbortController(), busy: false };
    session.current = current;
    return () => current.abort.abort();
  }, []);

  async function load(before = null) {
    const current = session.current;
    if (!current || current.busy || current.abort.signal.aborted) return;
    current.busy = true;
    setLoading(true);
    setError('');
    if (!before) { setItems(null); setNext(null); }
    try {
      const data = await reportApi.listOwnReports(before, current.abort.signal);
      if (current.abort.signal.aborted) return;
      if (!Array.isArray(data?.reports) || data.reports.length > 20 ||
        !(data.next === null || (typeof data.next === 'string' && data.next === data.reports.at(-1)?.id)) ||
        data.reports.some(row => !row || typeof row.id !== 'string' || typeof row.createdAt !== 'string' ||
          !Number.isFinite(new Date(row.createdAt).getTime()) ||
          ![row.type, row.reason, row.status].every(value => typeof value === 'string'))) throw new Error('Invalid report list');
      setItems(previous => [...new Map([...(before ? previous || [] : []), ...data.reports].map(row => [row.id, row])).values()].slice(0, maxEntries));
      setNext(data.next === before ? null : data.next);
    } catch (failure) {
      if (!current.abort.signal.aborted) {
        if ([401, 403, 404].includes(failure.response?.status)) { setItems(null); setNext(null); }
        setError('Could not load report status. Try again.');
      }
    } finally {
      current.busy = false;
      if (!current.abort.signal.aborted) setLoading(false);
    }
  }

  return <section aria-labelledby="my-reports-heading" className="mt-6 space-y-3 rounded-xl border border-zinc-800 p-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h3 id="my-reports-heading" className="font-semibold text-zinc-100">My reports</h3>
        <p className="text-sm text-zinc-400">Check the status of reports you submitted.</p>
      </div>
      <button type="button" className="min-h-11 underline" disabled={loading} onClick={() => void load()}>{items ? 'Refresh reports' : 'View my reports'}</button>
    </div>
    {loading && <p role="status">Loading reports…</p>}
    {error && <p role="alert" className="text-rose-300">{error}</p>}
    {!loading && items?.length === 0 && <p>No reports submitted yet.</p>}
    {items?.length > 0 && <ul className="divide-y divide-zinc-800">
      {items.map(row => <li key={row.id} className="flex flex-wrap items-start justify-between gap-2 py-3">
        <div><p className="font-medium">{label(kinds, row.type, 'Report')} · {label(reasons, row.reason, 'Other')}</p>
          <p className="text-sm"><time dateTime={row.createdAt}>{new Date(row.createdAt).toLocaleString()}</time></p></div>
        <strong className="text-sm">{label(statuses, row.status, 'Status unavailable')}</strong>
      </li>)}
    </ul>}
    {Boolean(next && items?.length < maxEntries) && <button type="button" disabled={loading} className="min-h-11 underline" onClick={() => void load(next)}>Load older reports</button>}
    {Boolean(next && items?.length >= maxEntries) && <p className="text-sm">Showing up to 100 recent reports.</p>}
  </section>;
}
