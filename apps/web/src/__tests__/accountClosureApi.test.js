import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { closeAccountRequest } from '../api/authApi.js';
import { apiClient } from '../api/axiosClient.js';
import { useAuthStore } from '../store/useAuthStore.js';

const originalAdapter = apiClient.defaults.adapter;
const input = { confirmation: 'CLOSE ACCOUNT', password: 'fixture-password', accessToken: 'fixture-token' };

beforeEach(() => useAuthStore.getState().setAuth({ id: 'fixture-account' }, input.accessToken));
afterEach(() => {
  apiClient.defaults.adapter = originalAdapter;
  useAuthStore.getState().clearAuth();
});

it('returns actual HTTP 204 and sends only confirmation and current password in the body', async () => {
  const adapter = vi.fn(async config => ({ config, status: 204, data: '', headers: {} }));
  apiClient.defaults.adapter = adapter;
  await expect(closeAccountRequest(input)).resolves.toBe(204);
  expect(adapter).toHaveBeenCalledOnce();
  const config = adapter.mock.calls[0][0];
  expect(config.url).toBe('/api/v1/auth/close-account');
  expect(config.headers.Authorization).toBe('Bearer fixture-token');
  expect(JSON.parse(config.data)).toEqual({ confirmation: input.confirmation, password: input.password });
});

it('never refreshes or replays a rejected destructive request and keeps current auth intact', async () => {
  const adapter = vi.fn(async config => {
    throw Object.assign(new Error('Credentials not confirmed'), { config, response: {
      status: 401, data: { error: { code: 'ACCOUNT_CLOSURE_REAUTH_REQUIRED', message: 'Credentials not confirmed' } },
    } });
  });
  apiClient.defaults.adapter = adapter;
  await expect(closeAccountRequest(input)).rejects.toMatchObject({ code: 'ACCOUNT_CLOSURE_REAUTH_REQUIRED', status: 401 });
  expect(adapter).toHaveBeenCalledOnce();
  expect(useAuthStore.getState().user?.id).toBe('fixture-account');
});
