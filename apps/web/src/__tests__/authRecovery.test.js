import { expect, it } from 'vitest';
import { shouldWaitForAuthRecovery } from '../lib/authRecovery';

it('waits after a transport or server error without treating an unverified session as signed in', () => {
  expect(shouldWaitForAuthRecovery({ code: 'NETWORK_ERROR' }, true)).toBe(true);
  expect(shouldWaitForAuthRecovery({ status: 503 }, true)).toBe(true);
  expect(shouldWaitForAuthRecovery(undefined, false)).toBe(true);
});

it('does not use connectivity to override a definitive credential rejection', () => {
  expect(shouldWaitForAuthRecovery({ status: 401, code: 'SESSION_EXPIRED' }, false)).toBe(false);
  expect(shouldWaitForAuthRecovery({ status: 403 }, true)).toBe(false);
  expect(shouldWaitForAuthRecovery({ status: 400 }, true)).toBe(false);
});
