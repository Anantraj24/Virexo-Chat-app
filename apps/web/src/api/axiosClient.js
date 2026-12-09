import axios from 'axios';
import { useAuthStore } from '../store/useAuthStore.js';

// Vite forwards /api in local dev, and the production gateway serves both the
// app and API under one HTTPS origin. An explicit base remains supported.
export const apiClient = axios.create({
  baseURL: import.meta.env.VITE_API_URL || '',
  withCredentials: true,
  timeout: 10000,
});

apiClient.interceptors.request.use((config) => {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    config.headers['X-Request-ID'] = crypto.randomUUID();
  }
  const { accessToken: token, user } = useAuthStore.getState();
  if (config._retry && config._authUserId !== user?.id) {
    throw new Error('The account changed before the request could be retried.');
  }
  config._authUserId = user?.id;
  if (token && !config.headers.Authorization) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

let pendingRefresh;
const authPrefix = '/api/v1/auth';
const mayRefresh = (url = '') => {
  const path = url.split('?')[0];
  return !path.startsWith(authPrefix + '/')
    || ['/me', '/logout-all', '/resend-verification'].some(route => path === authPrefix + route);
};

export function withSessionLock(operation) {
  const locks = globalThis.navigator?.locks;
  return locks?.request ? locks.request('virexo:refresh-cookie', operation) : operation();
}

export function refreshSession({ bootstrap = false } = {}) {
  if (pendingRefresh) return pendingRefresh;
  const generation = useAuthStore.getState().sessionGeneration;
  pendingRefresh = withSessionLock(async () => {
    if (useAuthStore.getState().sessionGeneration !== generation) return useAuthStore.getState().accessToken;
    const { data } = await apiClient.post(authPrefix + '/refresh');
    const { user, accessToken } = data || {};
    if (typeof accessToken !== 'string' || !accessToken || (!user && bootstrap)) {
      throw { status: 502, code: 'SESSION_RESPONSE_INVALID', message: 'Could not restore your session.' };
    }
    const current = useAuthStore.getState();
    if (current.sessionGeneration !== generation) return current.accessToken;
    current.setAuth(user || current.user, accessToken);
    return accessToken;
  }).finally(() => { pendingRefresh = undefined; });
  return pendingRefresh;
}

function formatError(error) {
  return {
    message: error.response?.data?.error?.message || error.message || 'An unexpected network error occurred',
    code: error.response?.data?.error?.code || 'NETWORK_ERROR',
    status: error.response?.status || 0,
    details: error.response?.data?.error?.details || null,
  };
}

apiClient.interceptors.response.use(response => response.data, async error => {
  const request = error.config;
  const state = useAuthStore.getState();
  if (error.response?.status !== 401 || !request || request._retry || !state.accessToken || request._authUserId !== state.user?.id || !mayRefresh(request.url)) {
    throw formatError(error);
  }

  request._retry = true;
  const sentToken = request.headers.Authorization;
  try {
    const newToken = sentToken && sentToken !== `Bearer ${state.accessToken}`
      ? state.accessToken
      : await refreshSession();
    if (!newToken || useAuthStore.getState().user?.id !== request._authUserId) throw { status: 401, code: 'SESSION_EXPIRED', message: 'Please sign in again.' };
    request.headers.Authorization = `Bearer ${newToken}`;
  } catch (refreshError) {
    if ([401, 403].includes(refreshError.status)
        && useAuthStore.getState().sessionGeneration === state.sessionGeneration) {
      useAuthStore.getState().clearAuth();
    }
    throw refreshError;
  }
  return apiClient(request);
});
