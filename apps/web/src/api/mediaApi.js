import { apiClient } from './axiosClient';

export const uploadMediaRequest = async (file, conversationId, onUploadProgress) => {
  const formData = new FormData();
  formData.append('file', file);
  return apiClient.post('/api/v1/media/upload', formData, {
    params: { conversationId }, timeout: 30000, onUploadProgress,
  });
};

export const getAttachmentAccess = (id) =>
  apiClient.get(`/api/v1/media/${encodeURIComponent(id)}/access`);
