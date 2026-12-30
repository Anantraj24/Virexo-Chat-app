import { useEffect, useRef, useState } from 'react';
import { getBlockedContacts, putOwnContactBlock } from '../../api/userApi.js';
import { useAuthStore } from '../../store/useAuthStore';

const maxRows = 100;
const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);

export function BlockedContacts({ accountId }) {
  const active = useRef(null);
  const [rows, setRows] = useState(null);
  const [next, setNext] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => () => active.current?.abort(), []);

  async function load(before = null, unblock = null) {
    if (active.current || useAuthStore.getState().user?.id !== accountId) return;
    const controller = new AbortController();
    active.current = controller;
    const current = () => !controller.signal.aborted && active.current === controller &&
      useAuthStore.getState().user?.id === accountId;
    setBusy(true); setError(false);
    if (!before) { setRows(null); setNext(null); }
    try {
      if (unblock) {
        const response = await putOwnContactBlock(unblock, false, controller.signal);
        if (!current()) return;
        if (response?.data?.blocked !== false) throw new Error('Unblock not confirmed');
      }
      const response = await getBlockedContacts(before, controller.signal);
      if (!current()) return;
      const page = response?.data;
      if (!Array.isArray(page?.contacts) || page.contacts.length > 20
        || page.contacts.some(row => !validId(row?.id) || typeof row.username !== 'string' || typeof row.displayName !== 'string')
        || new Set(page.contacts.map(row => row.id)).size !== page.contacts.length
        || !(page.next === null || (validId(page.next) && page.next === page.contacts.at(-1)?.id && page.next !== before))) throw new Error('Invalid contacts page');
      setRows(previous => [...new Map([...(before ? previous || [] : []), ...page.contacts].map(row => [row.id, row])).values()].slice(0, maxRows));
      setNext(page.next);
    } catch {
      if (current()) { setRows(null); setNext(null); setError(true); }
    } finally {
      if (current()) { active.current = null; setBusy(false); }
    }
  }

  return <section aria-labelledby="blocked-contacts-heading" className="mt-6 space-y-3 rounded-xl border border-zinc-800 p-5">
    <h3 id="blocked-contacts-heading" className="font-semibold">Blocked contacts</h3>
    <p className="text-sm text-zinc-400">Manage your own direct message and call restrictions. Existing history and shared groups are not removed.</p>
    <button type="button" disabled={busy} className="min-h-11 underline" onClick={() => void load()}>{rows ? 'Refresh blocked contacts' : 'View blocked contacts'}</button>
    {busy && <p role="status">Checking blocked contacts…</p>}
    {error && <p role="alert">Could not confirm blocked contacts. Refresh and try again.</p>}
    {rows?.length === 0 && <p>No blocked contacts.</p>}
    {rows?.length > 0 && <ul className="divide-y divide-zinc-800">
      {rows.map(row => <li key={row.id} className="py-2 flex flex-wrap justify-between items-center gap-3">
        <span>{row.displayName || row.username} <span className="text-sm text-zinc-400">@{row.username}</span></span>
        <button type="button" disabled={busy} className="min-h-11 underline" onClick={() => void load(null, row.id)} aria-label={`Unblock ${row.username}`}>Unblock</button>
      </li>)}
    </ul>}
    {next && rows?.length < maxRows && <button type="button" disabled={busy} onClick={() => void load(next)} className="min-h-11 underline">Load more contacts</button>}
    {next && rows?.length >= maxRows && <p>Showing the first 100 contacts. Refresh after unblocking.</p>}
  </section>;
}
