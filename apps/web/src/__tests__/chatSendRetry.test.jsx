import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useChat } from '../hooks/useChat';
import { useSocketStore } from '../store/useSocketStore';
import { useAuthStore } from '../store/useAuthStore';
import { getConversationRequest } from '../api/conversationApi';
import { getMessageHistoryRequest, markReadRequest, sendMessageRequest } from '../api/messageApi';
import { uploadMediaRequest } from '../api/mediaApi';

const { addToast } = vi.hoisted(() => ({ addToast: vi.fn() }));
vi.mock('../components/ui/Toast', () => ({ useToast: () => ({ addToast }) }));
vi.mock('../lib/socketClient', () => ({ socketClientManager: { connect: () => null, getSocket: () => null } }));
vi.mock('../api/messageApi', () => ({
  getMessageHistoryRequest: vi.fn(), getMessagesAroundRequest: vi.fn(), markReadRequest: vi.fn(),
  sendMessageRequest: vi.fn(), editMessageRequest: vi.fn(), deleteMessageRequest: vi.fn(),
  deleteMessageForEveryoneRequest: vi.fn(), pinMessageRequest: vi.fn(), unpinMessageRequest: vi.fn(),
  addReactionRequest: vi.fn(), removeReactionRequest: vi.fn(),
}));
vi.mock('../api/conversationApi', () => ({ getConversationRequest: vi.fn() }));
vi.mock('../api/mediaApi', () => ({ uploadMediaRequest: vi.fn() }));

const file = { filename: 'sample.pdf', type: 'document', size: 7, url: 'https://example.test/sample.pdf' };

describe('Chat send retries', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    useAuthStore.getState().setAuth({ id: 'account-a', username: 'demo' }, 'synthetic');
    getConversationRequest.mockImplementation(async (id) => ({ data: { conversation: { id } } }));
    getMessageHistoryRequest.mockResolvedValue({ data: { messages: [] } });
    markReadRequest.mockResolvedValue({});
    uploadMediaRequest.mockResolvedValue({ data: { attachment: file } });
  });
  afterEach(() => act(() => useAuthStore.getState().clearAuth()));

  it('retries the same key, attachment and reply without overwriting the new draft', async () => {
    sendMessageRequest.mockRejectedValueOnce(new Error('Response lost')).mockResolvedValueOnce({
      data: { message: { id: 'server-message', conversationId: 'thread-a', content: 'first' } },
    });
    const { result } = renderHook(() => useChat('thread-a'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    await act(() => result.current.uploadAttachment(new File(['test'], 'sample.pdf')));
    act(() => {
      result.current.setInputText('first');
      result.current.setReplyingTo({ id: 'original-reply' });
    });
    await act(() => result.current.handleSendMessage());
    expect(result.current.failedMessages).toHaveLength(1);
    expect(result.current.inputText).toBe('');
    const payload = sendMessageRequest.mock.calls[0][0];
    expect(payload).toMatchObject({ content: 'first', attachments: [file], replyTo: 'original-reply', conversationId: 'thread-a' });
    act(() => {
      result.current.setInputText('next draft');
      result.current.setReplyingTo({ id: 'second-reply' });
    });
    await act(() => result.current.handleRetryMessage(result.current.failedMessages[0]));
    expect(sendMessageRequest).toHaveBeenNthCalledWith(2, payload);
    expect(result.current.inputText).toBe('next draft');
    expect(result.current.replyingTo.id).toBe('second-reply');
    expect(result.current.messages.map(({ id }) => id)).toEqual(['server-message']);
    expect(result.current.failedMessages).toHaveLength(0);
  });

  it('updates outgoing bubble status without a conversation reload', async () => {
    useSocketStore.setState({ receipts: {} });
    const createdAt = '2026-12-28T09:00:00.000Z';
    getMessageHistoryRequest.mockResolvedValue({ data: { messages: [
      { id: 'sent_message', senderId: 'account-a', createdAt, status: 'sent' },
      { id: 'received_message', senderId: 'account-b', createdAt, status: 'sent' },
    ] } });
    const { result } = renderHook(() => useChat('thread-a'));
    await waitFor(() => expect(result.current.messages).toHaveLength(2));
    const event = { conversationId: 'thread-a', userId: 'account-b' };
    act(() => useSocketStore.getState().updateReceipt({ ...event, status: 'delivered', lastDeliveredAt: createdAt }));
    expect(result.current.messages.map(({ status }) => status)).toEqual(['delivered', 'sent']);
    act(() => useSocketStore.getState().updateReceipt({ ...event, status: 'read', lastReadAt: createdAt }));
    expect(result.current.messages.map(({ status }) => status)).toEqual(['read', 'sent']);
    expect(getMessageHistoryRequest).toHaveBeenCalledTimes(1);
  });

  it('does not display or retry a failed message in another conversation', async () => {
    sendMessageRequest.mockRejectedValueOnce(new Error('Offline'));
    const { result, rerender } = renderHook(({ room }) => useChat(room), { initialProps: { room: 'thread-a' } });
    await waitFor(() => expect(result.current.loading).toBe(false));
    act(() => result.current.setInputText('room A'));
    await act(() => result.current.handleSendMessage());
    const failed = result.current.failedMessages[0];
    expect(failed).toBeDefined();
    rerender({ room: 'thread-b' });
    await waitFor(() => expect(result.current.conversation?.id).toBe('thread-b'));
    expect(result.current.failedMessages).toHaveLength(0);
    await act(() => result.current.handleRetryMessage(failed));
    expect(sendMessageRequest).toHaveBeenCalledTimes(1);
  });
});
