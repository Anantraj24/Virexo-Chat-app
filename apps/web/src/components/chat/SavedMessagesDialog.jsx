import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { getSavedMessagesRequest, removeSavedMessageRequest } from '../../api/messageApi.js';

const SAVED_REFRESH_INTERVAL_MS = 4_000;
const nextPage = (page) => page?.hasNextPage
  ? { cursor: page.nextCursor, cursorId: page.nextCursorId }
  : null;
const lostAccess = (failure) => [401, 403, 404].includes(failure.response?.status);

export function SavedMessagesDialog({ onClose }) {
  const dialog = useRef(null);
  const session = useRef(null);
  const [items, setItems] = useState([]);
  const [pagination, setPagination] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [removing, setRemoving] = useState(null);

  const clearUnavailable = useCallback((current) => {
    current.denied = true;
    current.pages = 1;
    setItems([]);
    setPagination(null);
    setError('Saved messages are unavailable. Try again.');
  }, []);

  const load = useCallback(async (page, refresh = false) => {
    const current = session.current;
    if (!current || current.abort.signal.aborted || current.foreground ||
        (refresh && (document.hidden || current.background || current.denied))) return;

    const { signal } = current.abort;
    if (refresh) current.background = true;
    else {
      current.foreground = true;
      current.generation += 1;
      setLoading(true);
      setError('');
    }
    const generation = current.generation;
    const stillCurrent = () => !signal.aborted && current.generation === generation;
    try {
      const count = refresh ? current.pages : 1;
      const entries = [];
      let cursor = page;
      let details = null;
      let readPages = 0;
      do {
        const { data } = await getSavedMessagesRequest(cursor, signal);
        if (!stillCurrent()) return;
        entries.push(...data.saved);
        details = data.pagination;
        cursor = nextPage(details);
        readPages += 1;
      } while (cursor && readPages < count);

      current.denied = false;
      if (!refresh) current.pages = page ? current.pages + 1 : 1;
      // Replace the entire loaded window on refresh, rather than keeping items
      // that may be missing because they were deleted or access was revoked.
      setItems((previous) => {
        const records = new Map((page ? previous : []).map((item) => [item.message.id, item]));
        for (const item of entries) records.set(item.message.id, item);
        return [...records.values()];
      });
      setPagination(details);
    } catch (failure) {
      if (!stillCurrent()) return;
      if (lostAccess(failure)) clearUnavailable(current);
      else if (!refresh) setError('Could not load saved messages. Try again.');
    } finally {
      if (refresh) current.background = false;
      else {
        current.foreground = false;
        if (!signal.aborted) setLoading(false);
      }
    }
  }, [clearUnavailable]);

  useEffect(() => {
    const node = dialog.current;
    const previousFocus = document.activeElement;
    const abort = new AbortController();
    session.current = { abort, foreground: false, background: false, generation: 0, pages: 1, denied: false };
    node.showModal();
    void load(null);
    const refresh = () => void load(null, true);
    const timer = window.setInterval(refresh, SAVED_REFRESH_INTERVAL_MS);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      abort.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      if (node.open) node.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, [load]);

  async function remove(id) {
    const current = session.current;
    if (!current || current.abort.signal.aborted || current.foreground || current.denied) return;
    const { signal } = current.abort;
    current.foreground = true;
    current.generation += 1;
    setRemoving(id);
    setError('');
    try {
      await removeSavedMessageRequest(id, signal);
      if (!signal.aborted) setItems((previous) => previous.filter(({ message }) => message.id !== id));
    } catch (failure) {
      if (!signal.aborted) {
        if (lostAccess(failure)) clearUnavailable(current);
        else setError('Could not remove this bookmark. Try again.');
      }
    } finally {
      current.foreground = false;
      if (!signal.aborted) setRemoving(null);
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby="saved-title" onCancel={(event) => { event.preventDefault(); onClose(); }}
      className="mx-auto my-auto w-[min(92vw,36rem)] max-h-[80dvh] overflow-auto rounded-xl border border-slate-300 bg-white p-5 text-slate-900 backdrop:bg-black/60 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100">
      <header className="flex items-center justify-between gap-4">
        <h2 id="saved-title" className="text-lg font-semibold">Saved messages</h2>
        <button type="button" className="min-h-11 px-3" onClick={onClose}>Close</button>
      </header>
      {error && <p role="alert">{error} <button type="button" className="min-h-11 underline" onClick={() => void load(null)}>Reload</button></p>}
      {loading && <p role="status">Loading saved messages…</p>}
      {!loading && !error && items.length === 0 && <p>No saved messages yet.</p>}
      <ul className="space-y-2">
        {items.map(({ message }) => (
          <li key={message.id} className="border-b border-slate-200 py-2 dark:border-slate-700">
            <p className="font-medium">{message.sender?.displayName || message.sender?.username || 'Member'}</p>
            <p className="whitespace-pre-wrap break-words">{message.content || 'Attachment or non-text message'}</p>
            <div className="flex flex-wrap items-center gap-4">
              <Link className="inline-flex min-h-11 items-center underline"
                to={`/${message.conversation?.type === 'direct' ? 'dms' : 'channels'}/${encodeURIComponent(message.conversationId)}?jumpTo=${encodeURIComponent(message.id)}`}
                onClick={onClose}>Open in chat</Link>
              <button type="button" className="min-h-11 underline" disabled={removing !== null || loading}
                onClick={() => void remove(message.id)}>{removing === message.id ? 'Removing…' : 'Remove bookmark'}</button>
            </div>
          </li>
        ))}
      </ul>
      {pagination?.hasNextPage && <button type="button" disabled={loading || removing !== null} className="min-h-11 underline"
        onClick={() => void load(nextPage(pagination))}>Load more saved messages</button>}
    </dialog>
  );
}
