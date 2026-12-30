import { useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { checkClosureSessionRequest, closeAccountRequest, listAuthMethodsRequest } from '../../api/authApi.js';
import { clearAccountOutbox } from '../../lib/messageOutbox.js';
import { clearAccountPrivateHistory } from '../../lib/privateHistoryCache.js';
import { useAuthStore } from '../../store/useAuthStore.js';
import { useToast } from '../ui/Toast';

const phrase = 'CLOSE ACCOUNT';
const currentAccount = () => useAuthStore.getState().user?.id;

export function CloseAccount({ accountId }) {
  const sectionId = useId();
  const [available, setAvailable] = useState(false);
  const [step, setStep] = useState('idle');
  const [confirmation, setConfirmation] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const operation = useRef(false);
  const mounted = useRef(false);
  const navigate = useNavigate();
  const { addToast } = useToast();

  useEffect(() => {
    mounted.current = true;
    const controller = new AbortController();
    listAuthMethodsRequest(controller.signal).then(({ data }) => {
      if (!controller.signal.aborted && currentAccount() === accountId) setAvailable(data?.accountClosure === true);
    }).catch(() => { /* Do not expose account closure without a positive capability. */ });
    return () => { controller.abort(); mounted.current = false; };
  }, [accountId]);

  const visible = () => mounted.current && currentAccount() === accountId;

  function clearInputs() {
    setConfirmation('');
    setPassword('');
  }

  async function submit(event) {
    event.preventDefault();
    const auth = useAuthStore.getState();
    if (operation.current || step !== 'confirm' || !available || confirmation !== phrase || !password ||
      auth.user?.id !== accountId || !auth.accessToken) return;
    operation.current = true;
    setBusy(true);
    setError('');
    const input = { confirmation, password, accessToken: auth.accessToken };
    clearInputs();
    try {
      if (await closeAccountRequest(input) !== 204) throw new Error('Unconfirmed response');
    } catch (failure) {
      if (visible()) {
        if (failure.code === 'ACCOUNT_CLOSURE_REAUTH_REQUIRED') {
          setError('Password or login confirmation failed. No account was closed. Check your password or sign in again.');
        } else if (failure.code === 'ACCOUNT_CLOSURE_OWNERSHIP') {
          setError('No account was closed. Resolve group, channel, community or platform ownership before trying again.');
        } else if (failure.code === 'ACCOUNT_CLOSURE_CONFIRMATION' || failure.status === 404 || failure.status === 429) {
          setError('Account closure was not accepted. Refresh this page or wait before trying again.');
        } else {
          setStep('uncertain');
          setError('Could not confirm account closure. No local data was cleared. Check your session before trying again.');
        }
        setBusy(false);
      }
      operation.current = false;
      return;
    }
    // The confirmed closure concerns this exact account, even if the form unmounted.
    if (currentAccount() === accountId) {
      useAuthStore.getState().clearAuth();
      navigate('/login', { replace: true });
    }
    const cleanup = await Promise.allSettled(
      [clearAccountOutbox, clearAccountPrivateHistory].map(clear => Promise.resolve().then(() => clear(accountId)))
    );
    if (currentAccount() === undefined || currentAccount() === accountId) {
      const failed = cleanup.some(result => result.status === 'rejected');
      addToast({
        message: failed
          ? 'Account closed. Some local drafts or history could not be cleared; clear this site’s browser data on a shared device.'
          : 'Account closed and signed out.',
        type: failed ? 'warning' : 'success',
      });
    }
  }

  async function checkSession() {
    const auth = useAuthStore.getState();
    if (operation.current || auth.user?.id !== accountId || !auth.accessToken) return;
    operation.current = true;
    setBusy(true);
    try {
      const { data } = await checkClosureSessionRequest(auth.accessToken);
      if (data?.user?.id !== accountId) throw new Error('Unconfirmed session');
      if (visible()) {
        setStep('idle');
        setError('This account is still signed in. Review your decision if you want to start a new closure request.');
      }
    } catch {
      if (visible()) setError('This session could not be verified. That does not confirm closure. Sign in again or contact support before trying another request.');
    } finally {
      operation.current = false;
      if (visible()) setBusy(false);
    }
  }

  if (!available) return null;

  return (
    <section className="mt-6 space-y-3 rounded-xl border border-red-800/60 p-5" aria-labelledby={sectionId}>
      <h3 id={sectionId} className="font-semibold">Close your account</h3>
      <p className="text-sm">This permanently removes your sign-in and profile and signs out all devices. Shared messages and attachments, moderation records and copies already saved by others may remain.</p>
      {step === 'idle' && (
        <button type="button" className="min-h-11 font-medium underline" onClick={() => { setError(''); setStep('confirm'); }}>
          Review account closure
        </button>
      )}
      {step === 'confirm' && (
        <form className="space-y-3 text-sm" onSubmit={submit}>
          <p>Unsent drafts and this account’s saved history in this browser will be cleared on confirmation. If you own a group, channel or community, resolve ownership first.</p>
          <label className="block">Type CLOSE ACCOUNT
            <input autoComplete="off" value={confirmation} maxLength={phrase.length}
              onChange={event => setConfirmation(event.target.value)} disabled={busy} required
              className="block w-full rounded border border-zinc-500 px-3 py-2" />
          </label>
          <label className="block">Current Virexo password
            <input type="password" autoComplete="current-password" value={password} maxLength={128}
              onChange={event => setPassword(event.target.value)} disabled={busy} required
              className="block w-full rounded border border-zinc-500 px-3 py-2" />
          </label>
          <div className="flex flex-wrap gap-4">
            <button type="submit" disabled={busy || confirmation !== phrase || !password}
              className="min-h-11 font-semibold text-red-600 underline dark:text-red-300 disabled:opacity-50">
              {busy ? 'Closing account…' : 'Close account permanently'}
            </button>
            <button type="button" disabled={busy} className="min-h-11 underline"
              onClick={() => { clearInputs(); setError(''); setStep('idle'); }}>Cancel</button>
          </div>
        </form>
      )}
      {step === 'uncertain' && (
        <button type="button" className="min-h-11 underline" disabled={busy} onClick={checkSession}>
          {busy ? 'Checking…' : 'Check current session'}
        </button>
      )}
      {error && <p role="alert" className="text-sm">{error}</p>}
    </section>
  );
}
