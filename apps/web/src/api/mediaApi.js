import { apiClient } from './axiosClient.js';

export const localPrivateMedia = import.meta.env.VITE_PRIVATE_MEDIA_LOCAL === 'true';

export async function uploadMediaRequest(file, onUploadProgress, { conversationId, signal } = {}) {
  const formData = new FormData();
  formData.append('file', file);
  const url = localPrivateMedia
    ? `/api/v1/media/conversations/${encodeURIComponent(conversationId)}/drafts`
    : '/api/v1/media/upload';
  const response = await apiClient.post(url, formData, {
    headers: { 'Content-Type': 'multipart/form-data' },
    onUploadProgress,
    signal,
  });
  if (!localPrivateMedia) return response;
  const draft = response.data.draft;
  return { data: { attachment: { ...draft, draftId: draft.id } } };
}

export const discardPrivateDraftRequest = (id) =>
  apiClient.delete(`/api/v1/media/drafts/${encodeURIComponent(id)}`);

export function isPrivateAttachmentPath(path) {
  return typeof path === 'string' && /^\/api\/v1\/media\/attachments\/[a-zA-Z0-9_-]{1,64}\/content$/.test(path);
}

export function getPrivateAttachmentRequest(path, signal) {
  if (!isPrivateAttachmentPath(path)) throw new Error('Invalid private attachment.');
  return apiClient.get(path, { responseType: 'blob', signal });
}

export const getConversationMediaRequest = (roomId, params, signal) =>
  apiClient.get(`/api/v1/conversations/${encodeURIComponent(roomId)}/media`, { params, signal });
