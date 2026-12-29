import { useCallback, useEffect, useRef, useState } from 'react';
import { closeCommunityPoll, createCommunityPoll, listCommunityPolls, voteCommunityPoll } from '../../api/communityPollApi.js';

const POLL_REFRESH_INTERVAL_MS = 4_000;
const lostAccess = (error) => [401, 403, 404].includes(error.response?.status);

export function CommunityPollDialog({ id, currentUserId, canPost, canManage, onClose }) {
  const dialog = useRef(null);
  const request = useRef(null);
  const [polls, setPolls] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [accessLost, setAccessLost] = useState(false);
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState('');
  const [confirm, setConfirm] = useState(null);

  const clearInaccessiblePolls = useCallback(() => {
    setAccessLost(true);
    setPolls([]);
    setCursor(null);
    setConfirm(null);
    setError('Could not load channel polls.');
  }, []);

  const load = useCallback(async (after, background = false) => {
    const session = request.current;
    if (!session || session.abort.signal.aborted || session.foreground ||
        (background && (document.hidden || session.background || session.denied))) return;
    const { signal } = session.abort;
    if (background) session.background = true;
    else {
      session.foreground = true;
      session.generation += 1;
      setLoading(true);
      setError('');
    }
    const generation = session.generation;
    const stillCurrent = () => !signal.aborted && generation === session.generation;
    try {
      const pageCount = after ? 1 : session.pages;
      const entries = [];
      let next = after;
      let pagesRead = 0;
      do {
        const { data } = await listCommunityPolls(id, next, signal);
        if (!stillCurrent()) return;
        entries.push(...data.polls);
        next = data.nextCursor;
        pagesRead += 1;
      } while (next && pagesRead < pageCount);

      if (session.denied) setAccessLost(false);
      session.denied = false;
      if (after) session.pages += 1;
      // Publish the refreshed window together; never mix pages from past reads.
      setPolls((current) => {
        const records = new Map((after ? current : []).map((item) => [item.id, item]));
        for (const poll of entries) records.set(poll.id, poll);
        return [...records.values()];
      });
      setCursor(next);
    } catch (failure) {
      if (!stillCurrent()) return;
      if (lostAccess(failure)) {
        session.denied = true;
        session.pages = 1;
        clearInaccessiblePolls();
      } else if (!background) setError('Could not load channel polls.');
    } finally {
      if (background) session.background = false;
      else {
        session.foreground = false;
        if (!signal.aborted) setLoading(false);
      }
    }
  }, [clearInaccessiblePolls, id]);

  useEffect(() => {
    const active = document.activeElement;
    const element = dialog.current;
    const abort = new AbortController();
    request.current = { abort, foreground: false, background: false, generation: 0, pages: 1, denied: false };
    element.showModal();
    void load(null);
    const refresh = () => void load(null, true);
    const timer = window.setInterval(refresh, POLL_REFRESH_INTERVAL_MS);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      abort.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      if (element.open) element.close();
      if (active instanceof HTMLElement && active.isConnected) active.focus();
    };
  }, [load]);

  async function change(action, newPoll = false) {
    const session = request.current;
    if (!session || session.abort.signal.aborted || session.foreground || session.denied) return;
    const { signal } = session.abort;
    session.foreground = true;
    session.generation += 1;
    setSaving(true);
    setError('');
    try {
      const { data } = await action(signal);
      if (signal.aborted) return;
      if (newPoll) {
        setQuestion('');
        setOptions('');
        setPolls((current) => [data.poll, ...current.filter((item) => item.id !== data.poll.id)]);
      } else {
        setConfirm(null);
        setPolls((current) => current.map((item) => item.id === data.poll.id ? data.poll : item));
      }
    } catch (failure) {
      if (signal.aborted) return;
      if (lostAccess(failure)) {
        session.denied = true;
        session.pages = 1;
        clearInaccessiblePolls();
      } else setError(failure.response?.data?.error?.message || 'Could not update that poll.');
    } finally {
      session.foreground = false;
      if (!signal.aborted) setSaving(false);
    }
  }

  return <dialog ref={dialog} aria-labelledby="poll-title"
    className="m-auto max-h-[85dvh] w-[min(92vw,36rem)] rounded-xl border border-zinc-700 bg-zinc-900 p-4 text-zinc-100 backdrop:bg-black/65"
    onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <header className="flex items-center justify-between gap-3">
      <h2 id="poll-title" className="text-lg font-semibold">Channel polls</h2>
      <button type="button" className="min-h-11 px-2 underline" onClick={onClose}>Close polls</button>
    </header>
    {error && <p role="alert">{error}</p>}
    {loading && <p role="status">Loading polls…</p>}
    <button type="button" className="min-h-11 underline" disabled={loading || saving} onClick={() => void load(null)}>Refresh polls</button>
    {!loading && !error && !polls.length && <p>No polls yet.</p>}
    <ul className="space-y-3">
      {polls.map((poll) => <li key={poll.id} className="border-b border-zinc-700 py-3">
        <h3 className="break-words font-semibold">{poll.question}</h3>
        {poll.closedAt && <p className="mt-1 text-sm">Poll closed</p>}
        <ul className="my-2 space-y-1">
          {poll.options.map((option) => <li key={option.id}>
            <button type="button" className="flex min-h-11 w-full justify-between gap-2 rounded border border-zinc-700 px-2 py-2 text-left aria-pressed:border-teal-400"
              aria-pressed={poll.selectedOptionId === option.id}
              disabled={Boolean(poll.closedAt) || saving || loading}
              onClick={() => void change((signal) => voteCommunityPoll(id, poll.id, option.id, signal))}>
              <span className="min-w-0 break-words">{option.text}</span>{' '}
              <span className="shrink-0">{option.votes} {option.votes === 1 ? 'vote' : 'votes'}</span>
            </button>
          </li>)}
        </ul>
        {!poll.closedAt && (canManage || poll.ownerId === currentUserId) && (
          confirm === poll.id
            ? <div className="flex flex-wrap gap-3">
                <button type="button" className="min-h-11 underline" disabled={saving || loading}
                  onClick={() => void change((signal) => closeCommunityPoll(id, poll.id, signal))}>Confirm close</button>
                <button type="button" className="min-h-11 underline" disabled={saving} onClick={() => setConfirm(null)}>Keep open</button>
              </div>
            : <button type="button" className="min-h-11 underline" disabled={saving || loading}
                onClick={() => setConfirm(poll.id)}>Close voting</button>
        )}
      </li>)}
    </ul>
    {cursor && <button type="button" className="min-h-11 underline" disabled={loading || saving} onClick={() => void load(cursor)}>More polls</button>}
    {canPost && !accessLost && <details className="mt-4 border-t border-zinc-700 pt-3">
      <summary className="cursor-pointer">Create a poll</summary>
      <form className="mt-2 grid gap-2" onSubmit={(event) => {
        event.preventDefault();
        void change((signal) => createCommunityPoll(id, question, options.split('\n').map((option) => option.trim()).filter(Boolean), signal), true);
      }}>
        <label className="grid gap-1">Question
          <input className="min-h-11 rounded border border-zinc-600 bg-transparent px-2" maxLength={180} required
            value={question} onChange={(event) => setQuestion(event.target.value)} />
        </label>
        <label className="grid gap-1">Options (one per line)
          <textarea className="rounded border border-zinc-600 bg-transparent p-2" maxLength={648} rows={4} required
            value={options} onChange={(event) => setOptions(event.target.value)} />
        </label>
        <button type="submit" className="min-h-11 underline" disabled={loading || saving}>Create poll</button>
      </form>
    </details>}
  </dialog>;
}
