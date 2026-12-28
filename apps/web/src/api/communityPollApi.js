import { apiClient } from './axiosClient.js';

const location = (roomId) => `/api/v1/conversations/${encodeURIComponent(roomId)}/polls`;
const pollLocation = (roomId, pollId) => `${location(roomId)}/${encodeURIComponent(pollId)}`;
export const listCommunityPolls = (id, cursor, signal) =>
  apiClient.get(location(id), { params: cursor ? { cursor } : {}, signal });
export const createCommunityPoll = (id, question, options, signal) => apiClient.post(location(id), { question, options }, { signal });
export const voteCommunityPoll = (id, pollId, optionId, signal) =>
  apiClient.put(`${pollLocation(id, pollId)}/vote`, { optionId }, { signal });
export const closeCommunityPoll = (id, pollId, signal) =>
  apiClient.post(`${pollLocation(id, pollId)}/close`, {}, { signal });
