import { describe, it, expect, beforeEach } from 'vitest';
import { useSocketStore } from '../store/useSocketStore';

describe('Receipt Store & Sync Helpers', () => {
  beforeEach(() => {
    useSocketStore.setState({
      connected: false,
      onlineUsers: {},
      typingIndicators: {},
      unreadCounts: {},
      receipts: {},
    });
  });

  it('should update unread count for conversation', () => {
    useSocketStore.getState().setUnreadCount('conv_1', 5);
    expect(useSocketStore.getState().unreadCounts.conv_1).toBe(5);
  });

  it('should update member receipt status', () => {
    useSocketStore.getState().updateReceipt({
      conversationId: 'conv_1',
      userId: 'user_1',
      status: 'read',
      lastReadAt: '2026-08-03T15:45:00.000Z',
    });

    const receipts = useSocketStore.getState().receipts.conv_1;
    expect(receipts).toBeDefined();
    expect(receipts.members.length).toBe(1);
    expect(receipts.members[0].status).toBe('read');
  });

  it('does not rewind either cursor when socket packets arrive late', () => {
    const latest = '2026-08-03T15:50:00.000Z';
    const older = '2026-08-03T15:40:00.000Z';
    const { updateReceipt } = useSocketStore.getState();
    const identity = { conversationId: 'conv_1', userId: 'user_1' };
    updateReceipt({ ...identity, status: 'read', lastReadAt: latest });
    updateReceipt({ ...identity, status: 'read', lastReadAt: older });
    updateReceipt({ ...identity, status: 'delivered', lastDeliveredAt: latest });
    updateReceipt({ ...identity, status: 'delivered', lastDeliveredAt: older });
    expect(useSocketStore.getState().receipts.conv_1.members[0]).toMatchObject({
      lastReadAt: latest, lastDeliveredAt: latest, status: 'read',
    });
  });

  it('should synchronize receipt state on reconnect', () => {
    const syncData = {
      conv_100: {
        unreadCount: 3,
        members: [{ userId: 'u1', lastReadAt: '2026-08-03T15:00:00.000Z' }],
      },
    };

    useSocketStore.getState().syncReceiptState(syncData);
    expect(useSocketStore.getState().unreadCounts.conv_100).toBe(3);
    expect(useSocketStore.getState().receipts.conv_100.members.length).toBe(1);
  });
});
