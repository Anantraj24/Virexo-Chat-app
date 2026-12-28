import { apiClient } from './axiosClient.js';

const root = '/api/v1/communities';

export const listCommunitiesRequest = (cursor, signal) =>
  apiClient.get(root, { params: { ...(cursor ? { cursor } : {}) }, signal });

export const createCommunityRequest = (data) => apiClient.post(root, data);

export const joinCommunityRequest = (id) => apiClient.post(`${root}/${encodeURIComponent(id)}/join`);
