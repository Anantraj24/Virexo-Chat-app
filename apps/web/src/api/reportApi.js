import { API_ROUTES } from '@virexo/shared';
import { apiClient } from './axiosClient';

export const reportApi = {
  createReport: async (data, signal) => {
    const response = await apiClient.post(`${API_ROUTES.REPORTS}`, data, { signal });
    return response.data;
  },
};
