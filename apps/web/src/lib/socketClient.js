import { io } from 'socket.io-client';
import { SOCKET_EVENTS } from '@virexo/shared';
import { useAuthStore } from '../store/useAuthStore';
import { useSocketStore } from '../store/useSocketStore';
import { refreshSession } from '../api/axiosClient';

const apiUrl = import.meta.env.VITE_API_URL || undefined;

class SocketClientManager {
  socket = null;
  renewing = null;

  connect() {
    const token = useAuthStore.getState().accessToken;
    if (!token) return null;
    if (this.socket) return this.socket;

    const socket = io(apiUrl, {
      auth: (callback) => callback({ token: useAuthStore.getState().accessToken }),
      transports: ['websocket', 'polling'],
      autoConnect: false,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
    });
    this.socket = socket;
    const state = () => useSocketStore.getState();
    const restore = async () => {
      if (this.socket !== socket || !useAuthStore.getState().accessToken) return;
      if (!this.renewing) {
        this.renewing = refreshSession().then((accessToken) => {
          if (accessToken && this.socket === socket) socket.connect();
        }).catch(() => {}).finally(() => { this.renewing = null; });
      }
      await this.renewing;
    };
    socket.on('connect', () => {
      state().setConnected(true);
      socket.timeout(6000).emit(SOCKET_EVENTS.RECEIPTS_SYNC, (err, reply) => {
        if (!err && reply?.success && reply.syncData) state().syncReceiptState(reply.syncData);
      });
    });
    socket.on('disconnect', (reason) => {
      state().setConnected(false);
      state().clearTypingIndicators();
      if (reason === 'io server disconnect') void restore();
    });
    socket.on('connect_error', (error) => {
      state().setConnected(false);
      if (error?.data?.code === 'AUTH_REQUIRED') void restore();
    });
    socket.on(SOCKET_EVENTS.USER_PRESENCE, (event) => state().updateUserPresence(event));
    socket.on(SOCKET_EVENTS.TYPING_INDICATOR, (event) => state().setTypingIndicator(event));
    socket.on(SOCKET_EVENTS.UNREAD_UPDATE, ({ conversationId, unreadCount }) => state().setUnreadCount(conversationId, unreadCount));
    socket.on(SOCKET_EVENTS.RECEIPT_UPDATE, (event) => state().updateReceipt(event));
    socket.connect();
    return socket;
  }

  disconnect() {
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      socket.removeAllListeners?.();
      socket.disconnect();
    }
    useSocketStore.getState().setConnected(false);
    useSocketStore.getState().clearTypingIndicators();
  }

  getSocket() { return this.socket; }
}
export const socketClientManager = new SocketClientManager();

useAuthStore.subscribe((next, previous) => {
  if (!next.accessToken || (previous.user?.id && next.user?.id !== previous.user?.id)) {
    socketClientManager.disconnect();
  }
});
