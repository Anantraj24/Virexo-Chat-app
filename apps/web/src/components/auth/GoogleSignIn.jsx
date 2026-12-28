import { useEffect, useRef, useState } from 'react';
import { beginGoogleRequest, completeGoogleRequest } from '../../api/authApi';
import { useAuthStore } from '../../store/useAuthStore';

const SCRIPT = 'https://accounts.google.com/gsi/client';
let pendingSdk;

function loadSdk() {
  if (window.google?.accounts?.id) return Promise.resolve(window.google.accounts.id);
  if (!pendingSdk) {
    pendingSdk = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      const failure = () => {
        clearTimeout(timer);
        script.remove();
        pendingSdk = undefined;
        reject(new Error('Could not load Google sign-in.'));
      };
      const timer = setTimeout(failure, 10000);
      script.src = SCRIPT;
      script.async = true;
      script.onload = () => {
        const library = window.google?.accounts?.id;
        if (!library) return failure();
        clearTimeout(timer);
        resolve(library);
      };
      script.onerror = failure;
      document.head.appendChild(script);
    });
  }
  return pendingSdk;
}

export function GoogleSignIn({ mode, onComplete }) {
  const [password, setPassword] = useState('');
  const [status, setStatus] = useState('idle');
  const [error, setError] = useState('');
  const host = useRef(null);
  const running = useRef(null);
  const link = mode === 'link';
  useEffect(() => () => running.current?.abort(), []);

  async function prepare() {
    if (link && !password) return;
    running.current?.abort();
    const operation = new AbortController();
    running.current = operation;
    const auth = useAuthStore.getState();
    const accountId = auth.user?.id;
    const accessToken = link ? auth.accessToken : null;
    if (link && (!accountId || !accessToken)) return;
    const current = () => !operation.signal.aborted &&
      (link ? useAuthStore.getState().user?.id === accountId : !useAuthStore.getState().user?.id);
    const options = {
      signal: operation.signal,
      skipAuthRefresh: true,
      ...(accessToken && { headers: { Authorization: `Bearer ${accessToken}` } }),
    };
    setStatus('loading');
    setError('');
    host.current?.replaceChildren();
    try {
      const challenge = await beginGoogleRequest(mode, options);
      if (!current()) return;
      const sdk = await loadSdk();
      if (!current() || !host.current) return;
      let submitted = false;
      sdk.initialize({
        client_id: challenge.data.clientId,
        nonce: challenge.data.nonce,
        ux_mode: 'popup',
        callback: async ({ credential } = {}) => {
          if (!current() || submitted || !credential) return;
          submitted = true;
          setStatus('working');
          try {
            const result = await completeGoogleRequest(mode, credential, link ? password : undefined, options);
            if (!current()) return;
            setPassword('');
            setStatus('done');
            onComplete?.(result);
          } catch (failure) {
            if (!current()) return;
            setStatus('idle');
            host.current?.replaceChildren();
            setError(failure.status === 401 && !link
              ? 'Could not sign in with Google. Sign in with your password to link Google in Settings.'
              : failure.message || 'Could not continue with Google.');
          }
        },
      });
      sdk.renderButton(host.current, { theme: 'outline', size: 'large', text: 'continue_with' });
      setStatus('ready');
    } catch (failure) {
      if (!current()) return;
      setError(failure.message || 'Could not start Google sign-in.');
      setStatus('idle');
    }
  }

  const waiting = status === 'loading' || status === 'working';
  return (
    <section className="space-y-2 py-2 text-sm">
      {link && <label className="block">Confirm your Virexo password
        <input type="password" autoComplete="current-password" value={password}
          className="block w-full rounded border px-3 py-2" disabled={status !== 'idle'}
          onChange={(event) => setPassword(event.target.value)} />
      </label>}
      <div ref={host} hidden={status === 'done'} />
      {status === 'idle' && <button type="button" className="min-h-11 font-medium underline" disabled={link && !password}
        onClick={() => void prepare()}>{link ? 'Start linking Google' : 'Use Google sign-in'}</button>}
      {status === 'ready' && <button type="button" className="min-h-11 text-xs underline" onClick={() => void prepare()}>Restart Google sign-in</button>}
      {waiting && <p role="status">{status === 'loading' ? 'Loading Google sign-in…' : 'Verifying Google account…'}</p>}
      {status === 'done' && link && <p role="status">Google account linked.</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
