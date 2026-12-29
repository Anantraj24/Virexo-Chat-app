import { useEffect, useRef, useState } from 'react';
import { getGoogleLinkRequest, disconnectGoogleRequest, listAuthMethodsRequest } from '../../api/authApi';
import { useAuthStore } from '../../store/useAuthStore';
import { GoogleSignIn } from '../auth/GoogleSignIn';

export function GoogleAccount({ accountId }) {
  const [linked, setLinked] = useState(null);
  const [available, setAvailable] = useState(false);
  const [password, setPassword] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [revision, setRevision] = useState(0);
  const operation = useRef(null);

  useEffect(() => {
    const controller = new AbortController();
    const auth = useAuthStore.getState();
    if (auth.user?.id !== accountId || !auth.accessToken) return;
    const options = { signal: controller.signal, skipAuthRefresh: true, headers: { Authorization: `Bearer ${auth.accessToken}` } };
    const current = () => !controller.signal.aborted && useAuthStore.getState().user?.id === accountId;
    getGoogleLinkRequest(options).then(({ data }) => {
      if (!current()) return;
      if (typeof data?.linked !== 'boolean') throw new Error('Invalid Google account response.');
      setLinked(data.linked);
      setError('');
    }).catch(() => { if (current()) setError('Could not check your Google account. Try again.'); });
    listAuthMethodsRequest(controller.signal).then(({ data }) => {
      if (current()) setAvailable(data?.google === true);
    }).catch(() => { if (current()) setAvailable(false); });
    return () => controller.abort();
  }, [accountId, revision]);

  useEffect(() => () => operation.current?.abort(), []);

  async function disconnect(event) {
    event.preventDefault();
    const auth = useAuthStore.getState();
    if (!password || working || auth.user?.id !== accountId || !auth.accessToken) return;
    const controller = new AbortController();
    operation.current = controller;
    const current = () => !controller.signal.aborted && useAuthStore.getState().user?.id === accountId;
    setWorking(true);
    setError('');
    setNotice('');
    try {
      const response = await disconnectGoogleRequest(password, {
        signal: controller.signal, headers: { Authorization: `Bearer ${auth.accessToken}` },
      });
      if (!current()) return;
      if (response?.data?.linked !== false) throw new Error('Unexpected account response.');
      setLinked(false);
      setNotice('Google account disconnected.');
    } catch (failure) {
      if (current()) setError(failure.message || 'Could not disconnect Google. Try again.');
    } finally {
      if (current()) {
        setPassword('');
        setWorking(false);
      }
    }
  }

  if (linked === false && !available && !notice) return null;

  return (
    <section className="space-y-3 rounded-xl border p-4" aria-label="Google account">
      <h2 className="font-semibold">Google account</h2>
      {linked === null && !error && <p role="status" className="text-sm">Checking Google account…</p>}
      {notice && <p role="status" className="text-sm">{notice}</p>}
      {linked === true && (
        <form className="space-y-3 text-sm" onSubmit={disconnect}>
          <p>Google is linked. Disconnecting prevents new Google sign-ins; your password and existing sessions stay active.</p>
          <label className="block">Confirm your Virexo password
            <input autoComplete="current-password" type="password" value={password}
              className="block w-full rounded border px-3 py-2" required maxLength={128}
              disabled={working} onChange={(event) => setPassword(event.target.value)} />
          </label>
          <button className="min-h-11 font-medium underline" disabled={!password || working} type="submit">
            {working ? 'Disconnecting…' : 'Disconnect Google'}
          </button>
        </form>
      )}
      {linked === false && available && (
        <>
          <p className="text-sm">Link Google to sign in to this Virexo account. This won’t change your password.</p>
          <GoogleSignIn mode="link" onComplete={() => { setLinked(true); setNotice('Google account linked.'); }} />
        </>
      )}
      {error && <p className="text-sm" role="alert">{error}</p>}
      {linked === null && error && <button type="button" className="min-h-11 underline" onClick={() => setRevision(value => value + 1)}>Try again</button>}
    </section>
  );
}
