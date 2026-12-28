import { io } from 'socket.io-client';
import { useAuthStore } from '../store/useAuthStore';
import { useSocketStore } from '../store/useSocketStore';

const apiUrl = import.meta.env.VITE_API_URL || 'http://localhost:5000';

class SocketClientManager {
  constructor() {
    this.socket = null;
  }

  connect() {
    const token = useAuthStore.getState().accessToken;
    if (!token) return null;

    if (this.socket) {
      this.socket.auth = { token };
      if (!this.socket.connected && !this.socket.active) this.socket.connect();
      return this.socket;
    }

    this.socket = io(apiUrl, {
      auth: { token },
      transports: ['websocket', 'polling'],
      autoConnect: true,
      reconnectionAttempts: 10,
      reconnectionDelay: 1000,
    });

    const connection = this.socket;
    const setConnected = (connected) => {
      if (this.socket === connection) useSocketStore.getState().setConnected(connected);
    };
    connection.on('connect', () => setConnected(true));
    connection.on('disconnect', () => setConnected(false));
    connection.on('connect_error', () => setConnected(false));
    return connection;
  }

  disconnect() {
    if (this.socket) {
      this.socket.disconnect();
      this.socket = null;
    }
    useSocketStore.setState({ connected: false, onlineUsers: {}, typingIndicators: {}, unreadCounts: {}, receipts: {} });
  }

  getSocket() {
    return this.socket;
  }
}

export const socketClientManager = new SocketClientManager();
