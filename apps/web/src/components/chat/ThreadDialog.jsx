import { useCallback, useEffect, useRef, useState } from 'react';
import { getCommunityThreadRequest } from '../../api/messageApi.js';

const THREAD_REFRESH_MS = 4_000;

function Entry({ item }) {
  const text = item.isDeleted ? 'Message deleted.' : item.content;
  return <div className="min-w-0">
    <p className="font-medium">{item.sender.displayName || item.sender.username}</p>
    {text && <p className="whitespace-pre-wrap break-words text-sm">{text}</p>}
    {item.attachmentCount > 0 && <p className="text-sm">{item.attachmentCount} {item.attachmentCount === 1 ? 'attachment' : 'attachments'} in chat</p>}
  </div>;
}

export function ThreadDialog({ conversationId, messageId, onClose, onReply }) {
  const ref = useRef(null);
  const controller = useRef(null);
  const pending = useRef(null);
  const loadedMore = useRef(false);
  const [root, setRoot] = useState(null);
  const [rows, setRows] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async (after, background = false) => {
    const session = controller.current;
    if (!session || (background && (pending.current || session.denied || document.hidden))) return;
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    if (!background) {
      setLoading(true);
      setError('');
    }
    try {
      const { data } = await getCommunityThreadRequest(conversationId, messageId, after, request.signal);
      if (request.signal.aborted) return;
      session.denied = false;
      setError('');
      setRoot(data.root);
      if (!background) loadedMore.current = Boolean(after);
      const preserveLaterPages = background && loadedMore.current;
      const previousFirstPage = session.firstPage;
      const nextFirstPage = after ? previousFirstPage : new Set(data.replies.map((entry) => entry.id));
      session.firstPage = nextFirstPage;
      setRows((current) => {
        if (preserveLaterPages) {
          return [...data.replies, ...current.filter((entry) =>
            !previousFirstPage.has(entry.id) && !nextFirstPage.has(entry.id))];
        }
        const replies = new Map((after ? current : []).map((entry) => [entry.id, entry]));
        for (const reply of data.replies) replies.set(reply.id, reply);
        return [...replies.values()];
      });
      if (!preserveLaterPages) setCursor(data.next);
    } catch (failure) {
      if (request.signal.aborted) return;
      if ([401, 403, 404].includes(failure.response?.status)) {
        session.denied = true;
        loadedMore.current = false;
        setRoot(null);
        setRows([]);
        setCursor(null);
        setError('Could not read this thread. You may no longer have access.');
      } else if (!background) {
        setError('Could not refresh this thread. Try again.');
      }
    } finally {
      if (pending.current === request) pending.current = null;
      if (!request.signal.aborted && !background) setLoading(false);
    }
  }, [conversationId, messageId]);

  useEffect(() => {
    const previous = document.activeElement;
    const element = ref.current;
    controller.current = { denied: false, firstPage: new Set() };
    element.showModal();
    void load(null);
    const refresh = () => void load(null, true);
    const interval = window.setInterval(refresh, THREAD_REFRESH_MS);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      controller.current = null;
      pending.current?.abort();
      pending.current = null;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', refresh);
      if (element.open) element.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, [load]);

  return <dialog ref={ref} aria-labelledby="thread-title" className="m-auto max-h-[85dvh] w-[min(92vw,36rem)] rounded-xl border border-zinc-700 bg-zinc-900 p-4 text-zinc-100 backdrop:bg-black/65"
    onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h2 id="thread-title" className="text-lg font-semibold">Thread</h2>
      <button type="button" className="min-h-11 px-2 underline" onClick={onClose}>Close thread</button>
    </header>
    {error && <p role="alert">{error}</p>}
    {loading && <p role="status">Loading thread…</p>}
    {root && <div className="border-b border-zinc-600 pb-3"><Entry item={root} /></div>}
    <ol className="divide-y divide-zinc-700">
      {rows.map((reply) => <li key={reply.id} className="py-3"><Entry item={reply} /></li>)}
    </ol>
    {root && !rows.length && !loading && <p className="my-3">No replies yet.</p>}
    <div className="flex flex-wrap gap-4">
      <button type="button" className="min-h-11 underline" disabled={loading} onClick={() => void load(null)}>Refresh thread</button>
      {cursor && <button type="button" className="min-h-11 underline" disabled={loading} onClick={() => void load(cursor)}>More replies</button>}
      {onReply && root && !root.isDeleted && <button type="button" className="min-h-11 underline" onClick={() => onReply(root)}>Reply in chat</button>}
    </div>
  </dialog>;
}
