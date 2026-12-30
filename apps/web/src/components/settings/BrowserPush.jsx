import { useEffect, useState } from 'react';
import { getBrowserPushRequest, enableBrowserPushRequest, disableBrowserPushRequest } from '../../api/notificationApi';
import { canUseBrowserPush, enableBrowserPush, disableBrowserPush } from '../../lib/browserPush';
import { Button } from '../ui/Button';
import { useAuthStore } from '../../store/useAuthStore';

export function BrowserPush({ accountId }) {
  const [registration, setRegistration] = useState(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    let active = true;
    getBrowserPushRequest().then(({ data }) => {
      if (active) setRegistration(data);
    }).catch(() => {
      if (active) setMessage('Background notifications are unavailable right now.');
    });
    return () => { active = false; };
  }, []);

  async function update() {
    if (saving || !registration) return;
    setSaving(true);
    setMessage('');
    const verifyAccount = () => {
      if (useAuthStore.getState().user?.id !== accountId) throw new Error('Account changed.');
    };
    try {
      verifyAccount();
      if (registration.enabled) {
        await disableBrowserPush(disableBrowserPushRequest);
        setMessage('Background notifications turned off for this login.');
      } else {
        await enableBrowserPush(registration.publicKey, (subscription) => {
          verifyAccount();
          return enableBrowserPushRequest(subscription);
        });
        setMessage('This browser is registered for background notifications.');
      }
      setRegistration({ ...registration, enabled: !registration.enabled });
    } catch {
      setMessage('Could not update notifications. Check browser permissions or try again.');
      try { setRegistration((await getBrowserPushRequest()).data); } catch { /* Keep prior state if refresh also fails. */ }
    } finally { setSaving(false); }
  }

  const supported = canUseBrowserPush();
  return (
    <section className="rounded-xl border border-zinc-800 p-4 space-y-3" aria-labelledby="browser-push-heading">
      <h2 id="browser-push-heading" className="text-sm font-semibold">Background notifications</h2>
      <p className="text-sm text-zinc-400">Get generic alerts about new direct messages on this browser. Group and channel alerts require a separate opt-in. Alerts don’t include message text.</p>
      {!supported && !registration?.enabled && <p className="text-sm">Your browser does not allow background notifications.</p>}
      {registration && (supported || registration.enabled) && (
        <Button type="button" variant="outline" onClick={update} isLoading={saving}>
          {registration.enabled ? 'Turn off for this browser' : 'Enable for this browser'}
        </Button>
      )}
      <p role="status" className="text-sm">{message}</p>
    </section>
  );
}
