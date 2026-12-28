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

const invitesPath = (id) => `${root}/${encodeURIComponent(id)}/invitations`;
export const listCommunityInvitesRequest = (id, signal) => apiClient.get(invitesPath(id), { signal });
export const issueCommunityInviteRequest = (id, username, signal) => apiClient.post(invitesPath(id), { username }, { signal });
export const revokeCommunityInviteRequest = (id, inviteId, signal) =>
  apiClient.delete(`${invitesPath(id)}/${encodeURIComponent(inviteId)}`, { signal });
export const acceptCommunityInviteRequest = (code) => apiClient.post(`${root}/invitations/accept`, { code });
