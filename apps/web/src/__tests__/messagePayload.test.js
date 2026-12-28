import { describe, expect, it, vi } from 'vitest';
vi.mock('../api/axiosClient.js', () => ({ apiClient: { post: vi.fn(), get: vi.fn() } }));
import { apiClient } from '../api/axiosClient.js';
import { getMessageHistoryRequest, sendMessageRequest } from '../api/messageApi.js';

describe('message payload', () => {
  it('omits null optional IDs so ordinary sends pass API validation', () => {
    sendMessageRequest({ conversationId: 'thread', content: 'hello', idempotencyKey: 'one', replyTo: null });
    expect(apiClient.post).toHaveBeenLastCalledWith('/api/v1/messages', { conversationId: 'thread', content: 'hello', idempotencyKey: 'one', attachments: [] });
  });
  it('retains an actual reply ID', () => {
    sendMessageRequest({ conversationId: 'thread', content: 'reply', replyTo: 'original' });
    expect(apiClient.post.mock.lastCall[1]).toHaveProperty('replyTo', 'original');
  });
});

describe('message history cursor', () => {
  it('transmits both continuation values', () => {
    const cursor = '2026-12-28T09:00:00.000Z';
    getMessageHistoryRequest('thread', { cursor, cursorId: 'message_2', limit: 2 });
    const url = new URL(apiClient.get.mock.lastCall[0], 'https://example.test');
    expect(Object.fromEntries(url.searchParams)).toEqual({ limit: '2', cursor, cursorId: 'message_2' });
  });
});
