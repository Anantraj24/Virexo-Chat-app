import { create } from 'zustand';

export const useNotificationStore = create((set) => ({
  notifications: [],
  unreadCount: 0,
  hasNextPage: false,
  nextCursor: null,
  scopeAccount: null,
  scopeRevision: 0,

  setNotifications: (notifications) => set({ notifications }),

  // Any privacy-sensitive event invalidates the snapshot immediately. In-flight
  // reads may populate only the same account and exact revision.
  invalidateForAccount: (accountId) => set((state) => ({
    scopeAccount: accountId, scopeRevision: state.scopeRevision + 1,
    notifications: [], unreadCount: 0, hasNextPage: false, nextCursor: null,
  })),
  setScopedSnapshot: (accountId, revision, { notifications, unreadCount, pagination }) => set((state) =>
    state.scopeAccount !== accountId || state.scopeRevision !== revision ? state : {
      notifications, unreadCount, hasNextPage: pagination.hasNextPage, nextCursor: pagination.nextCursor,
    }),
  setScopedUnread: (accountId, revision, unreadCount) => set((state) =>
    state.scopeAccount !== accountId || state.scopeRevision !== revision ? state : { unreadCount }),
  
  addNotification: (notification) => set((state) => {
    // Prevent duplicate adds if already present (e.g. from race conditions)
    if (state.notifications.some(n => n.id === notification.id)) return state;
    return {
      notifications: [notification, ...state.notifications],
      unreadCount: notification.isRead ? state.unreadCount : state.unreadCount + 1
    };
  }),

  setUnreadCount: (count) => set({ unreadCount: count }),
  
  incrementUnread: () => set((state) => ({ unreadCount: state.unreadCount + 1 })),
  
  setPagination: ({ hasNextPage, nextCursor }) => set({ hasNextPage, nextCursor }),

  appendNotifications: (newNotifications) => set((state) => {
    const existingIds = new Set(state.notifications.map(n => n.id));
    const filtered = newNotifications.filter(n => !existingIds.has(n.id));
    return { notifications: [...state.notifications, ...filtered] };
  }),

  markAsReadLocally: (id) => set((state) => ({
    notifications: state.notifications.map(n => 
      n.id === id ? { ...n, isRead: true } : n
    ),
    unreadCount: Math.max(0, state.unreadCount - 1)
  })),

  markAllAsReadLocally: () => set((state) => ({
    notifications: state.notifications.map(n => ({ ...n, isRead: true })),
    unreadCount: 0
  })),

  clearNotifications: () => set((state) => ({
    scopeAccount: null, scopeRevision: state.scopeRevision + 1,
    notifications: [],
    unreadCount: 0,
    hasNextPage: false,
    nextCursor: null
  }))
}));
