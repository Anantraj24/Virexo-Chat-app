import { apiClient } from './axiosClient.js';

const AUTH_BASE = '/api/v1/auth';

export const signupRequest = ({ username, email, password }) =>
  apiClient.post(`${AUTH_BASE}/signup`, { username, email, password });

export const loginRequest = ({ identifier, password, rememberMe = true }) =>
  apiClient.post(`${AUTH_BASE}/login`, { identifier, password, rememberMe });

export const listAuthMethodsRequest = (signal) =>
  apiClient.get(`${AUTH_BASE}/methods`, { signal });

export const requestEmailCode = (email) =>
  apiClient.post(`${AUTH_BASE}/email-code/request`, { email }, { skipAuthRefresh: true });

export const verifyEmailCode = (email, code) =>
  apiClient.post(`${AUTH_BASE}/email-code/verify`, { email, code }, { skipAuthRefresh: true });

export const refreshRequest = () =>
  apiClient.post(`${AUTH_BASE}/refresh`);

export const logoutRequest = () =>
  apiClient.post(`${AUTH_BASE}/logout`);

export const logoutAllRequest = () =>
  apiClient.post(`${AUTH_BASE}/logout-all`);

export const closeAccountRequest = ({ confirmation, password, accessToken }) =>
  apiClient.post(`${AUTH_BASE}/close-account`, { confirmation, password }, {
    headers: { Authorization: `Bearer ${accessToken}` }, skipAuthRefresh: true, returnResponseStatus: true,
  });

export const checkClosureSessionRequest = (accessToken) =>
  apiClient.get(`${AUTH_BASE}/me`, { headers: { Authorization: `Bearer ${accessToken}` }, skipAuthRefresh: true });

export const listLoginSessionsRequest = (signal) =>
  apiClient.get(`${AUTH_BASE}/sessions`, { signal });

export const revokeLoginSessionRequest = (id) =>
  apiClient.delete(`${AUTH_BASE}/sessions/${encodeURIComponent(id)}`);

export const getMeRequest = (accessToken) =>
  apiClient.get(`${AUTH_BASE}/me`, accessToken ? { headers: { Authorization: `Bearer ${accessToken}` } } : undefined);

export const verifyEmailRequest = ({ token }) =>
  apiClient.post(`${AUTH_BASE}/verify-email`, { token });

export const resendVerificationRequest = () =>
  apiClient.post(`${AUTH_BASE}/resend-verification`);

export const forgotPasswordRequest = ({ email }) =>
  apiClient.post(`${AUTH_BASE}/forgot-password`, { email }, { skipAuthRefresh: true });

export const resetPasswordRequest = ({ token, password }) =>
  apiClient.post(`${AUTH_BASE}/reset-password`, { token, password }, { skipAuthRefresh: true });

export const beginGoogleRequest = (mode, options) =>
  apiClient.post(`${AUTH_BASE}/google/${mode === 'link' ? 'link' : 'login'}/challenge`, {}, options);

export const completeGoogleRequest = (mode, credential, password, options) =>
  apiClient.post(`${AUTH_BASE}/google/${mode === 'link' ? 'link' : 'login'}/complete`, { credential, password }, options);

export const getGoogleLinkRequest = (options) =>
  apiClient.get(`${AUTH_BASE}/google/link`, options);

export const disconnectGoogleRequest = (password, options) =>
  apiClient.delete(`${AUTH_BASE}/google/link`, { ...options, data: { password }, skipAuthRefresh: true });
