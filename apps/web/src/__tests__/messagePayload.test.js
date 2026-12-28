import { describe, expect, it, vi } from 'vitest';
vi.mock('../api/axiosClient.js', () => ({ apiClient: { post: vi.fn() } }));
import { apiClient } from '../api/axiosClient.js';
import { sendMessageRequest } from '../api/messageApi.js';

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
