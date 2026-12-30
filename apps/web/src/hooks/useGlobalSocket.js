import { useEffect } from 'react';
import { SOCKET_EVENTS } from '@virexo/shared';
import { socketClientManager } from '../lib/socketClient';
import { useAuthStore } from '../store/useAuthStore';
import { useNotificationStore } from '../store/useNotificationStore';
import { getUnreadNotificationCountRequest } from '../api/notificationApi';
import { playNotificationSound, showDesktopNotification } from '../lib/notificationHelper';

export function useGlobalSocket() {
  const accountId = useAuthStore((state) => state.user?.id);

  useEffect(() => {
    if (!accountId) return;
    const socket = socketClientManager.connect();
    if (!socket) return;
    let active = true;
    let timer;
    let controller;
    const seen = new Set();

    const inScope = () => active && useAuthStore.getState().user?.id === accountId;
    function invalidate(reload = true) {
      if (!inScope()) return;
      clearTimeout(timer);
      controller?.abort();
      const store = useNotificationStore.getState();
      store.invalidateForAccount(accountId);
      const revision = useNotificationStore.getState().scopeRevision;
      if (!reload) return;
      // Batch bursts and avoid showing stale counts after access changes.
      timer = setTimeout(async () => {
        if (!inScope()) return;
        controller = new AbortController();
        try {
          const { data } = await getUnreadNotificationCountRequest({ signal: controller.signal });
          if (inScope() && Number.isInteger(data?.unreadCount) && data.unreadCount >= 0) {
            useNotificationStore.getState().setScopedUnread(accountId, revision, data.unreadCount);
          }
        } catch { /* Keep the invalidated count clear until another refresh. */ }
      }, 150);
    }

    function handleNewNotification(payload) {
      const notification = payload?.notification ?? payload;
      if (!inScope() || notification?.recipientId !== accountId || typeof notification.id !== 'string' ||
          notification.id.length < 1 || seen.has(notification.id)) return;
      seen.add(notification.id);
      if (seen.size > 100) seen.delete(seen.values().next().value);
      invalidate();
      const settings = useAuthStore.getState().user?.notificationSettings;
      if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return;
      if (settings.soundEnabled === undefined || settings.soundEnabled === true) playNotificationSound();
      // System previews must not expose sender or conversation contents.
      if (settings.desktopNotifications === undefined || settings.desktopNotifications === true) showDesktopNotification('Virexo', { body: 'You have a new notification.' });
    }

    const refresh = () => invalidate();
    const disconnected = () => invalidate(false);
    const visibilityChanged = () => invalidate(document.visibilityState === 'visible');
    socket.on(SOCKET_EVENTS.NOTIFICATION_NEW, handleNewNotification);
    socket.on(SOCKET_EVENTS.NOTIFICATION_READ, refresh);
    socket.on(SOCKET_EVENTS.CONVERSATION_ACCESS_REVOKED, refresh);
    socket.on(SOCKET_EVENTS.MESSAGE_DELETED, refresh);
    socket.on('connect', refresh);
    socket.on('disconnect', disconnected);
    document.addEventListener('visibilitychange', visibilityChanged);
    invalidate();
    return () => {
      active = false;
      clearTimeout(timer);
      controller?.abort();
      document.removeEventListener('visibilitychange', visibilityChanged);
      socket.off(SOCKET_EVENTS.NOTIFICATION_NEW, handleNewNotification);
      socket.off(SOCKET_EVENTS.NOTIFICATION_READ, refresh);
      socket.off(SOCKET_EVENTS.CONVERSATION_ACCESS_REVOKED, refresh);
      socket.off(SOCKET_EVENTS.MESSAGE_DELETED, refresh);
      socket.off('connect', refresh);
      socket.off('disconnect', disconnected);
      socketClientManager.disconnect();
      useNotificationStore.getState().clearNotifications();
    };
  }, [accountId]);
}
