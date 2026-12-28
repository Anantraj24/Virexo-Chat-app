import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { getSavedMessagesRequest, removeSavedMessageRequest } from '../../api/messageApi.js';

export function SavedMessagesDialog({ onClose }) {
  const dialog = useRef(null);
  const controller = useRef(null);
  const busy = useRef(false);
  const [items, setItems] = useState([]);
  const [pagination, setPagination] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [removing, setRemoving] = useState(null);

  async function load(page) {
    if (busy.current) return;
    busy.current = true;
    const abort = new AbortController();
    controller.current = abort;
    setLoading(true);
    setError('');
    try {
      const response = await getSavedMessagesRequest(page, abort.signal);
      if (abort.signal.aborted) return;
      setItems((current) => page ? [...current, ...response.data.saved.filter(
        (entry) => !current.some(({ message }) => message.id === entry.message.id),
      )] : response.data.saved);
      setPagination(response.data.pagination);
    } catch {
      if (!abort.signal.aborted) setError('Could not load saved messages. Try again.');
    } finally {
      if (!abort.signal.aborted) {
        busy.current = false;
        setLoading(false);
      }
    }
  }

  useEffect(() => {
    const node = dialog.current;
    const previousFocus = document.activeElement;
    node.showModal();
    void load(null);
    return () => {
      controller.current?.abort();
      busy.current = false;
      if (node.open) node.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, []);

  async function remove(id) {
    setRemoving(id);
    setError('');
    try {
      await removeSavedMessageRequest(id);
      setItems((current) => current.filter(({ message }) => message.id !== id));
    } catch {
      setError('Could not remove this bookmark. Try again.');
    } finally {
      setRemoving(null);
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
        onClick={() => void load({ cursor: pagination.nextCursor, cursorId: pagination.nextCursorId })}>Load more saved messages</button>}
    </dialog>
  );
}
