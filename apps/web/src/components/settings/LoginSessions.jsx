import { useEffect, useState } from 'react';
import { listLoginSessionsRequest, revokeLoginSessionRequest } from '../../api/authApi';
import { Button } from '../ui/Button';

export function LoginSessions() {
  const [sessions, setSessions] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const abort = new AbortController();
    listLoginSessionsRequest(abort.signal)
      .then((response) => {
        if (!abort.signal.aborted) setSessions(response.data.sessions);
      })
      .catch(() => {
        if (!abort.signal.aborted) setError('Could not load your sessions. Try again.');
      });
    return () => abort.abort();
  }, [reload]);

  function refresh() {
    setError('');
    setNotice('');
    setSessions(null);
    setReload((value) => value + 1);
  }

  async function revoke(session) {
    if (session.current || pending) return;
    setPending(session.id);
    setError('');
    setNotice('');
    try {
      await revokeLoginSessionRequest(session.id);
      setSessions((items) => items.filter((item) => item.id !== session.id));
      setNotice('The session can no longer refresh.');
    } catch {
      setError('Could not revoke the session. Refresh the list and try again.');
    } finally {
      setPending(null);
    }
  }

  return (
    <section aria-label="Login sessions" className="mt-6 space-y-4 rounded-2xl border border-zinc-800 p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-zinc-100">Login sessions</h3>
          <p className="mt-1 text-xs text-zinc-400">
            Revoking a session stops it from renewing access. Existing access or live connections may persist temporarily.
          </p>
        </div>
        <Button type="button" size="sm" variant="outline" onClick={refresh} disabled={Boolean(pending) || (!sessions && !error)}>
          Refresh list
        </Button>
      </div>

      {!sessions && !error && <p role="status" className="text-sm text-zinc-400">Loading sessions…</p>}
      {error && <p role="alert" className="text-sm text-rose-300">{error}</p>}
      {notice && <p role="status" className="text-sm text-emerald-300">{notice}</p>}
      {sessions?.length === 0 && <p className="text-sm text-zinc-400">No active login sessions.</p>}
      {Boolean(sessions?.length) && (
        <ul className="divide-y divide-zinc-800">
          {sessions.map((session, index) => (
            <li key={session.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-zinc-200">{session.current ? 'This browser' : `Session ${index + 1}`}</p>
                <p className="mt-1 text-xs text-zinc-400">Expires {new Date(session.expiresAt).toLocaleString()}</p>
              </div>
              {!session.current && (
                <Button
                  type="button" size="sm" variant="outline"
                  aria-label={`Revoke session ${index + 1}`}
                  disabled={Boolean(pending)}
                  isLoading={pending === session.id}
                  onClick={() => revoke(session)}
                >
                  Revoke
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
