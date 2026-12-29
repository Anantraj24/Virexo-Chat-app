import { apiClient } from './axiosClient.js';

const MSG_BASE = '/api/v1/messages';

export const sendMessageRequest = ({ conversationId, content, idempotencyKey, attachments = [], replyTo, forwardedFrom }, config) => {
  const data = { conversationId, content, idempotencyKey, attachments, ...(replyTo ? { replyTo } : {}), ...(forwardedFrom ? { forwardedFrom } : {}) };
  return config ? apiClient.post(MSG_BASE, data, config) : apiClient.post(MSG_BASE, data);
};

export const getMessageHistoryRequest = (conversationId, { cursor, cursorId, limit = 50 } = {}) => {
  const query = new URLSearchParams();
  if (limit) query.append('limit', limit);
  if (cursor) {
    query.append('cursor', cursor);
    if (cursorId) query.append('cursorId', cursorId);
  }
  return apiClient.get(`${MSG_BASE}/conversation/${conversationId}?${query.toString()}`);
};

export const getMessagesAroundRequest = (conversationId, messageId) => {
  return apiClient.get(`${MSG_BASE}/conversation/${conversationId}/around/${messageId}`);
};

export const markReadRequest = (conversationId) =>
  apiClient.post(`${MSG_BASE}/conversation/${conversationId}/read`);

export const deleteMessageRequest = (messageId) =>
  apiClient.delete(`${MSG_BASE}/${messageId}`);

export const editMessageRequest = (messageId, { content }) =>
  apiClient.put(`${MSG_BASE}/${messageId}`, { content });

export const deleteMessageForEveryoneRequest = (messageId) =>
  apiClient.delete(`${MSG_BASE}/${messageId}/everyone`);

export const pinMessageRequest = (messageId) =>
  apiClient.post(`${MSG_BASE}/${messageId}/pin`);

export const unpinMessageRequest = (messageId) =>
  apiClient.delete(`${MSG_BASE}/${messageId}/pin`);

export const addReactionRequest = (messageId, { emoji }) =>
  apiClient.post(`${MSG_BASE}/${messageId}/reactions`, { emoji });

export const removeReactionRequest = (messageId, { emoji }) =>
  apiClient.delete(`${MSG_BASE}/${messageId}/reactions`, { data: { emoji } });

export const forwardMessageRequest = (messageId, { targetConversationId }) =>
  apiClient.post(`${MSG_BASE}/${encodeURIComponent(messageId)}/forward`, { conversationId: targetConversationId });
export const saveMessageRequest = (messageId) =>
  apiClient.put(`${MSG_BASE}/${encodeURIComponent(messageId)}/save`);

export const removeSavedMessageRequest = (messageId, signal) =>
  apiClient.delete(`${MSG_BASE}/${encodeURIComponent(messageId)}/save`, { signal });

export const getSavedMessagesRequest = (page, signal) =>
  apiClient.get(`${MSG_BASE}/saved`, { params: page ?? undefined, signal });

export const getCommunityThreadRequest = (conversationId, messageId, cursor, signal) =>
  apiClient.get(`${MSG_BASE}/conversation/${encodeURIComponent(conversationId)}/threads/${encodeURIComponent(messageId)}`,
    { params: cursor ?? {}, signal });
