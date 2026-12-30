import { apiClient } from './axiosClient.js';

const root = '/api/v1/calls';
const endpoint = (id) => `${root}/${encodeURIComponent(id)}`;
export const startDirectCall = (conversationId, kind) => apiClient.post(root, { conversationId, kind });
export const getDirectCall = (id, signal) => apiClient.get(endpoint(id), { signal });
export const getOpenDirectCall = (signal) => apiClient.get(`${root}/active`, { signal });
export const getDirectCallIce = (id, signal) => apiClient.get(`${endpoint(id)}/ice`, { signal });
export const actOnDirectCall = (id, action) => apiClient.post(`${endpoint(id)}/actions`, { action });
export const getDirectCallHistory = (before, signal) => apiClient.get(`${root}/history`, {
  params: { limit: 20, ...(before ? { before } : {}) }, signal,
});

export const checkIncomingCallWake = (signal) => apiClient.get(`${root}/incoming-wake`, { params: { platform: 'browser' }, signal });
