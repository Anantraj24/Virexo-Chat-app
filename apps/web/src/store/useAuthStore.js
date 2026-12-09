import { create } from 'zustand';
import { queryClient } from '../api/queryClient.js';
import { useNotificationStore } from './useNotificationStore.js';
import { useSocketStore } from './useSocketStore.js';

function clearPrivateState() {
  queryClient.clear();
  useNotificationStore.getState().clearNotifications();
  useSocketStore.setState({ onlineUsers: {}, typingIndicators: {}, unreadCounts: {}, receipts: {} });
}

/**
 * Authentication store — in-memory only.
 * Access tokens are NEVER persisted to localStorage or sessionStorage.
 * Refresh tokens are managed as HttpOnly cookies by the browser.
 */
export const useAuthStore = create((set, get) => ({
  user: null,
  accessToken: null,
  isInitializing: true,
  sessionGeneration: 0,

  // Derived getter — not reactive, use for interceptors
  getAccessToken: () => get().accessToken,

  isAuthenticated: false,

  setAuth: (user, accessToken) => {
    if (get().user?.id !== user?.id) clearPrivateState();
    set((state) => ({
      user,
      accessToken,
      isAuthenticated: Boolean(user && accessToken),
      isInitializing: false,
      sessionGeneration: state.sessionGeneration + 1,
    }));
  },

  setUser: (user) => set({ user }),

  clearAuth: () => {
    clearPrivateState();
    set((state) => ({
      user: null,
      accessToken: null,
      isAuthenticated: false,
      isInitializing: false,
      sessionGeneration: state.sessionGeneration + 1,
    }));
  },

  setInitializing: (isInitializing) => set({ isInitializing }),
}));
