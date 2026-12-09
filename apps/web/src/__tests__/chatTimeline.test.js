import { describe, expect, it } from 'vitest';
import { applyReceipt, mergeTimeline } from '../lib/chatTimeline';

const sent = {
  id: 'm1', senderId: 'alice', idempotencyKey: 'attempt-1',
  createdAt: '2026-12-09T12:00:00.000Z', content: 'Hello', status: 'sent',
};

describe('chat timeline reconciliation', () => {
  it('reconciles a socket delivery with the optimistic send and HTTP response', () => {
    const optimistic = { ...sent, id: 'temp-attempt-1', status: 'sending' };
    const messages = mergeTimeline([optimistic], [sent, sent]);
    expect(messages).toEqual([sent]);
  });
  it('keeps a higher receipt when another copy of the same message arrives', () => {
    const read = { ...sent, status: 'read' };
    expect(mergeTimeline([read], [sent])).toEqual([read]);
  });
  it('updates only the caller’s messages at or before the read cursor', () => {
    const later = { ...sent, id: 'm2', createdAt: '2026-12-09T12:00:10.000Z' };
    const result = applyReceipt([sent, later], { userId: 'bob', status: 'read', lastReadAt: sent.createdAt }, 'alice');
    expect(result.map((m) => m.status)).toEqual(['read','sent']);
  });
});
