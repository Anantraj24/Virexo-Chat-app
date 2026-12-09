import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient, refreshSession } from '../api/axiosClient';
import { loginRequest } from '../api/authApi';
import { useAuthStore } from '../store/useAuthStore';

const realAdapter = apiClient.defaults.adapter;
const profile = { id: 'local-test-account', username: 'alex' };
const success = (config, data) => ({ data: { success: true, data }, status: 200, statusText: 'OK', config, headers: {} });

beforeEach(() => useAuthStore.getState().clearAuth());
afterEach(() => { apiClient.defaults.adapter = realAdapter; });

describe('session renewal client', () => {
  it('restores a reload with one refresh even when called concurrently', async () => {
    const adapter = vi.fn(async config => success(config, { user: profile, accessToken: 'restored' }));
    apiClient.defaults.adapter = adapter;
    await Promise.all([refreshSession({ bootstrap: true }), refreshSession({ bootstrap: true })]);
    expect(adapter).toHaveBeenCalledTimes(1);
    expect(adapter.mock.calls[0][0].url).toBe('/api/v1/auth/refresh');
    expect(useAuthStore.getState().user).toEqual(profile);
    expect(useAuthStore.getState().accessToken).toBe('restored');
  });

  it('keeps a rejected login error without requesting a cookie refresh', async () => {
    useAuthStore.getState().setAuth(profile, 'earlier-session');
    const adapter = vi.fn(async config => Promise.reject({
      config, response: { status: 401, data: { error: { code: 'INVALID_CREDENTIALS', message: 'Incorrect credentials' } } },
    }));
    apiClient.defaults.adapter = adapter;
    await expect(loginRequest({ identifier: profile.username, password: 'wrong-example' }))
      .rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expect(adapter).toHaveBeenCalledTimes(1);
  });

  it('renews an expired session and retries two requests without rotating twice', async () => {
    useAuthStore.getState().setAuth(profile, 'expired');
    const adapter = vi.fn(async config => {
      if (config.url.endsWith('/refresh')) return success(config, { user: profile, accessToken: 'new-token' });
      if (config.headers.Authorization === 'Bearer new-token') return success(config, { ok: true });
      throw { config, response: { status: 401, data: { error: { code: 'TOKEN_EXPIRED' } } } };
    });
    apiClient.defaults.adapter = adapter;
    await Promise.all([apiClient.get('/api/v1/messages'), apiClient.get('/api/v1/conversations')]);
    expect(adapter.mock.calls.filter(([config]) => config.url.endsWith('/refresh'))).toHaveLength(1);
    expect(adapter).toHaveBeenCalledTimes(5);
  });
});
