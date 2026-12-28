import { useCallback, useEffect, useRef, useState } from 'react';
import { getCommunityThreadRequest } from '../../api/messageApi.js';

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
  const waiting = useRef(null);
  const [root, setRoot] = useState(null);
  const [rows, setRows] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async (after) => {
    const abort = controller.current;
    if (!abort || abort.signal.aborted || waiting.current === abort) return;
    waiting.current = abort;
    setLoading(true);
    setError('');
    try {
      const { data } = await getCommunityThreadRequest(conversationId, messageId, after, abort.signal);
      if (abort.signal.aborted) return;
      setRoot(data.root);
      setRows((current) => {
        const replies = new Map((after ? current : []).map((entry) => [entry.id, entry]));
        for (const reply of data.replies) replies.set(reply.id, reply);
        return [...replies.values()];
      });
      setCursor(data.next);
    } catch {
      if (!abort.signal.aborted) {
        setRoot(null);
        setRows([]);
        setCursor(null);
        setError('Could not read this thread. You may no longer have access.');
      }
    } finally {
      if (waiting.current === abort) waiting.current = null;
      if (!abort.signal.aborted) setLoading(false);
    }
  }, [conversationId, messageId]);

  useEffect(() => {
    const previous = document.activeElement;
    const element = ref.current;
    const abort = new AbortController();
    controller.current = abort;
    element.showModal();
    void load(null);
    return () => {
      abort.abort();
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
