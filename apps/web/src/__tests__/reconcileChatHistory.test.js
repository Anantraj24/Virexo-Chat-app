import { describe, expect, it } from 'vitest';
import { reconcileChatHistory } from '../lib/reconcileChatHistory';

function msg(id, second, extra = {}) {
  return { id, conversationId: 'active-room', createdAt: new Date(second * 1000).toISOString(), content: id, ...extra };
}

describe('reconnecting chat history', () => {
  it('deduplicates, preserves an in-flight edit, and orders same-time messages consistently', () => {
    const a = msg('a', 1);
    const b = msg('b', 2, { content: 'new edit' });
    const c = msg('c', 2);
    const d = msg('d', 2);
    const wrongRoom = msg('other', 2, { conversationId: 'another-room' });
    const output = reconcileChatHistory([a, b, d, wrongRoom], [{ ...b, content: 'old edit' }, c, d], 'active-room', new Set(['b']));
    expect(output.map(({ id }) => id)).toEqual(['a', 'b', 'c', 'd']);
    expect(output[1].content).toBe('new edit');
  });

  it('replaces a disconnected window but keeps pending messages and live arrivals', () => {
    const old = msg('old', 1);
    const next = msg('next', 70);
    const pending = msg('pending', 71, { status: 'sending' });
    const live = msg('live', 72);
    expect(reconcileChatHistory([old, pending, live], [next], 'active-room', new Set(['live'])))
      .toEqual([next, pending, live]);
  });

  it('applies an authoritative deletion that happened while disconnected', () => {
    const original = msg('message', 1, { content: 'Before deletion' });
    const deleted = { ...original, content: '', isDeleted: true };
    expect(reconcileChatHistory([original], [deleted], 'active-room', new Set())).toEqual([deleted]);
  });
});
