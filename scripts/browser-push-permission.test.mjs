import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import { Buffer } from 'node:buffer';
import { disableBrowserPush, enableBrowserPush } from '../apps/web/src/lib/browserPush.js';

const publicKey = Buffer.from([4, ...Array(64).fill(7)]).toString('base64url');

function fixture() {
  const subscription = { toJSON: () => ({ endpoint: 'synthetic' }), unsubscribe: mock.fn(async () => true) };
  const ownWorker = {
    scope: 'https://test.example/push/',
    active: { state: 'activated' },
    pushManager: { getSubscription: mock.fn(async () => null), subscribe: mock.fn(async () => subscription) },
  };
  const surface = {
    isSecureContext: true, location: { origin: 'https://test.example' },
    Notification: { permission: 'default', requestPermission: mock.fn(async () => 'granted') },
    PushManager: {},
    navigator: { serviceWorker: { register: mock.fn(async () => ownWorker), getRegistration: mock.fn(async () => ownWorker) } },
  };
  return { subscription, ownWorker, surface };
}

test('does not subscribe when permission is denied; mounts only the dedicated worker on explicit consent', async () => {
  const denied = fixture();
  denied.surface.Notification.requestPermission = async () => 'denied';
  await assert.rejects(enableBrowserPush(publicKey, async () => {}, denied.surface), /not granted/);
  assert.equal(denied.surface.navigator.serviceWorker.register.mock.callCount(), 0);
  const { surface, ownWorker } = fixture();
  const submit = mock.fn(async () => {});
  await enableBrowserPush(publicKey, submit, surface);
  assert.deepEqual(surface.navigator.serviceWorker.register.mock.calls[0].arguments, ['/push/sw.js', { scope: '/push/' }]);
  assert.equal(ownWorker.pushManager.subscribe.mock.calls[0].arguments[0].userVisibleOnly, true);
  assert.deepEqual(submit.mock.calls[0].arguments[0], { endpoint: 'synthetic' });
});

test('cleans up a new subscription after the API declines enrollment', async () => {
  const { surface, subscription } = fixture();
  await assert.rejects(enableBrowserPush(publicKey, async () => { throw new Error('fixture registration declined'); }, surface), /declined/);
  assert.equal(subscription.unsubscribe.mock.callCount(), 1);
});

test('revokes on the API before clearing its subscription; does not touch the offline shell', async () => {
  const { surface, ownWorker, subscription } = fixture();
  ownWorker.pushManager.getSubscription = async () => subscription;
  const revoke = mock.fn(async () => assert.equal(subscription.unsubscribe.mock.callCount(), 0));
  await disableBrowserPush(revoke, surface);
  assert.equal(subscription.unsubscribe.mock.callCount(), 1);
  ownWorker.scope = 'https://test.example/';
  ownWorker.pushManager.getSubscription = mock.fn(async () => subscription);
  await disableBrowserPush(async () => {}, surface);
  assert.equal(ownWorker.pushManager.getSubscription.mock.callCount(), 0);
});

test('does not request permission on insecure origins or invalid server configuration', async () => {
  const { surface } = fixture();
  surface.isSecureContext = false;
  await assert.rejects(enableBrowserPush(publicKey, async () => {}, surface), /unavailable/);
  surface.isSecureContext = true;
  await assert.rejects(enableBrowserPush('bogus', async () => {}, surface), /not configured/);
  assert.equal(surface.Notification.requestPermission.mock.callCount(), 0);
});

test('leaves the subscription in place if the application cannot confirm revocation', async () => {
  const { surface, ownWorker, subscription } = fixture();
  ownWorker.pushManager.getSubscription = async () => subscription;
  await assert.rejects(disableBrowserPush(async () => { throw new Error('try again'); }, surface), /try again/);
  assert.equal(subscription.unsubscribe.mock.callCount(), 0);
});
