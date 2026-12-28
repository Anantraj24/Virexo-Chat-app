import { create } from 'zustand';

const STABLE_EMPTY_ARRAY = Object.freeze([]);

function latestReceiptDate(current, incoming) {
  if (!incoming || !Number.isFinite(Date.parse(incoming))) return current;
  return !current || Date.parse(incoming) > Date.parse(current) ? incoming : current;
}

export const useSocketStore = create((set, get) => ({
  connected: false,
  onlineUsers: {}, // userId -> 'online' | 'offline'
  typingIndicators: {}, // conversationId -> Map<userId, username>
  unreadCounts: {}, // conversationId -> count
  receipts: {}, // conversationId -> { members: [{ userId, lastReadAt, lastDeliveredAt }] }

  setConnected: (connected) => set({ connected }),

  updateUserPresence: ({ userId, status }) => {
    set((state) => ({
      onlineUsers: {
        ...state.onlineUsers,
        [userId]: status,
      },
    }));
  },

  setTypingIndicator: ({ conversationId, userId, username, isTyping }) => {
    set((state) => {
      const currentConvTyping = { ...(state.typingIndicators[conversationId] || {}) };

      if (isTyping) {
        currentConvTyping[userId] = username;
      } else {
        delete currentConvTyping[userId];
      }

      return {
        typingIndicators: {
          ...state.typingIndicators,
          [conversationId]: currentConvTyping,
        },
      };
    });
  },

  setUnreadCount: (conversationId, count) => {
    set((state) => ({
      unreadCounts: {
        ...state.unreadCounts,
        [conversationId]: count,
      },
    }));
  },

  updateReceipt: ({ conversationId, userId, status, lastReadAt, lastDeliveredAt }) => {
    set((state) => {
      const currentReceipt = state.receipts[conversationId] || { members: [] };
      const updatedMembers = [...currentReceipt.members];

      const idx = updatedMembers.findIndex((member) => String(member.userId?.id ?? member.userId) === String(userId));
      const existing = updatedMembers[idx];
      const mergedRead = latestReceiptDate(existing?.lastReadAt, lastReadAt);
      const mergedDelivered = latestReceiptDate(existing?.lastDeliveredAt, lastDeliveredAt);
      const next = {
        userId,
        lastReadAt: mergedRead,
        lastDeliveredAt: mergedDelivered,
        status: mergedRead ? 'read' : mergedDelivered ? 'delivered' : status,
      };
      if (idx < 0) updatedMembers.push(next);
      else updatedMembers[idx] = next;

      return {
        receipts: {
          ...state.receipts,
          [conversationId]: { members: updatedMembers },
        },
      };
    });
  },

  syncReceiptState: (syncData) => {
    const unreadMap = {};
    const receiptsMap = {};

    Object.entries(syncData).forEach(([convId, data]) => {
      unreadMap[convId] = data.unreadCount || 0;
      receiptsMap[convId] = { members: data.members || [] };
    });

    set({
      unreadCounts: unreadMap,
      receipts: receiptsMap,
    });
  },

  getTypingUsersForConversation: (conversationId) => {
    const map = get().typingIndicators[conversationId];
    if (!map) return STABLE_EMPTY_ARRAY;
    const values = Object.values(map);
    return values.length === 0 ? STABLE_EMPTY_ARRAY : values;
  },
}));
