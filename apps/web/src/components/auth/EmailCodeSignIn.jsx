import { useEffect, useRef, useState } from 'react';
import { Input } from '../ui/Input';
import { Button } from '../ui/Button';
import { requestEmailCode, verifyEmailCode } from '../../api/authApi';
import { validateEmail } from '../../lib/validation';

export function EmailCodeSignIn({ initialEmail, onSignedIn, onPassword }) {
  const [email, setEmail] = useState(initialEmail);
  const [sentTo, setSentTo] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [retryAt, setRetryAt] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const form = useRef(null);

  useEffect(() => {
    form.current?.querySelector('input')?.focus();
  }, [sentTo]);

  useEffect(() => {
    if (!retryAt) return;
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((retryAt - Date.now()) / 1000));
      setSeconds(remaining);
      if (!remaining) setRetryAt(0);
    };
    const interval = setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [retryAt]);

  async function sendCode() {
    const destination = email.trim();
    const problem = validateEmail(destination);
    if (busy || seconds) return;
    setError(problem || '');
    if (problem) return;
    setBusy(true);
    try {
      const response = await requestEmailCode(destination);
      setSentTo(destination);
      setCode('');
      setNotice(response.data.message);
      setSeconds(60);
      setRetryAt(Date.now() + 60000);
    } catch (err) {
      setError(err.message || 'Could not request a code. Try again.');
    } finally {
      setBusy(false);
    }
  }

  async function submit(event) {
    event.preventDefault();
    if (!sentTo) return sendCode();
    if (busy) return;
    setError('');
    if (!/^\d{6}$/.test(code)) {
      setError('Enter the six-digit sign-in code.');
      return;
    }
    setBusy(true);
    try {
      onSignedIn(await verifyEmailCode(sentTo, code));
    } catch (err) {
      setError(err.message || 'Could not verify the code. Try again.');
      setCode('');
      form.current?.querySelector('input')?.focus();
    } finally {
      setBusy(false);
    }
  }

  return (
    <form ref={form} onSubmit={submit} className="space-y-4" aria-label="Email-code sign-in">
      {sentTo ? (
        <>
          <p role="status" className="text-sm text-zinc-300">{notice}</p>
          <Input label="Sign-in code" type="text" inputMode="numeric" autoComplete="one-time-code"
            value={code} onChange={(event) => setCode(event.target.value.replace(/[^0-9]/g, '').slice(0, 6))}
            maxLength={6} readOnly={busy} required />
          <div className="flex flex-wrap justify-between gap-2 text-sm text-teal-300">
            <button className="min-h-11" type="button" disabled={busy} onClick={() => {
              setSentTo('');
              setCode('');
              setError('');
              setNotice('');
              setSeconds(0);
              setRetryAt(0);
            }}>Change email</button>
            <button className="min-h-11 disabled:text-zinc-400" type="button" onClick={sendCode} disabled={busy || seconds > 0}>
              {seconds ? `Resend in ${seconds}s` : 'Resend code'}
            </button>
          </div>
        </>
      ) : (
        <Input label="Email address" type="email" autoComplete="email" value={email}
          onChange={(event) => setEmail(event.target.value)} readOnly={busy} maxLength={254} required />
      )}
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      <Button type="submit" className="w-full" size="lg" isLoading={busy}>{sentTo ? 'Verify and sign in' : 'Send sign-in code'}</Button>
      <button className="w-full min-h-11 text-sm text-teal-300 hover:underline" type="button" disabled={busy} onClick={onPassword}>Use password instead</button>
    </form>
  );
}
