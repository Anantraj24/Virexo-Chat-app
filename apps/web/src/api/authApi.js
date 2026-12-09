import { apiClient, withSessionLock } from './axiosClient.js';

const AUTH_BASE = '/api/v1/auth';

export const signupRequest = ({ username, email, password }) =>
  withSessionLock(() => apiClient.post(`${AUTH_BASE}/signup`, { username, email, password }));

export const loginRequest = ({ identifier, password, rememberMe = false }) =>
  withSessionLock(() => apiClient.post(`${AUTH_BASE}/login`, { identifier, password, rememberMe }));

export const refreshRequest = () =>
  withSessionLock(() => apiClient.post(`${AUTH_BASE}/refresh`));

export const logoutRequest = () =>
  withSessionLock(() => apiClient.post(`${AUTH_BASE}/logout`));

export const logoutAllRequest = () =>
  apiClient.post(`${AUTH_BASE}/logout-all`);

export const getMeRequest = () =>
  apiClient.get(`${AUTH_BASE}/me`);

const pendingVerifications = new Map();
export const verifyEmailRequest = ({ token }) => {
  if (!pendingVerifications.has(token)) {
    pendingVerifications.set(token, apiClient.post(`${AUTH_BASE}/verify-email`, { token })
      .finally(() => pendingVerifications.delete(token)));
  }
  return pendingVerifications.get(token);
};

export const resendVerificationRequest = () =>
  apiClient.post(`${AUTH_BASE}/resend-verification`);

export const forgotPasswordRequest = ({ email }) =>
  apiClient.post(`${AUTH_BASE}/forgot-password`, { email });

export const resetPasswordRequest = ({ token, password }) =>
  apiClient.post(`${AUTH_BASE}/reset-password`, { token, password });
