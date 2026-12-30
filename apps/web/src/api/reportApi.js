import { API_ROUTES } from '@virexo/shared';
import { apiClient } from './axiosClient';

export const reportApi = {
  listOwnReports: async (before, signal) => {
    const response = await apiClient.get(API_ROUTES.REPORTS, { params: { limit: 20, ...(before ? { before } : {}) }, signal });
    return response.data;
  },
  createReport: async (data, signal) => {
    const response = await apiClient.post(`${API_ROUTES.REPORTS}`, data, { signal });
    return response.data;
  },
};
