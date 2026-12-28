import { apiClient } from './axiosClient.js';

const root = '/api/v1/communities';

export const listCommunitiesRequest = (cursor, signal) =>
  apiClient.get(root, { params: { ...(cursor ? { cursor } : {}) }, signal });

export const createCommunityRequest = (data) => apiClient.post(root, data);

export const joinCommunityRequest = (id) => apiClient.post(`${root}/${encodeURIComponent(id)}/join`);

const channelsPath = (id) => `${root}/${encodeURIComponent(id)}/channels`;

export const listChannelsRequest = (id, signal) => apiClient.get(channelsPath(id), { signal });
export const createChannelRequest = (id, data) => apiClient.post(channelsPath(id), data);
export const joinChannelRequest = (id, channelId, signal) =>
  apiClient.post(`${channelsPath(id)}/${encodeURIComponent(channelId)}/join`, {}, { signal });
