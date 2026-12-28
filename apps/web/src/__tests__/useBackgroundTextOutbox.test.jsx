import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useBackgroundTextOutbox } from '../hooks/useBackgroundTextOutbox';
import { sendMessageRequest } from '../api/messageApi';
import { listQueuedTexts, removeQueuedText } from '../lib/messageOutbox';
import { useAuthStore } from '../store/useAuthStore';

vi.mock('../api/messageApi', () => ({ sendMessageRequest: vi.fn() }));
vi.mock('../lib/messageOutbox', () => ({ listQueuedTexts: vi.fn(), removeQueuedText: vi.fn() }));

const row = (conversationId, idempotencyKey) => ({ conversationId, idempotencyKey, content: 'synthetic', replyTo: null });
const options = (overrides = {}) => ({ accountId: 'account-a', activeRoom: 'current', online: true, onFlushed: vi.fn(), ...overrides });

beforeEach(() => {
  vi.resetAllMocks();
  useAuthStore.getState().setAuth({ id: 'account-a' }, 'test-token-a');
  sendMessageRequest.mockResolvedValue({});
  removeQueuedText.mockResolvedValue(undefined);
});
afterEach(() => act(() => useAuthStore.getState().clearAuth()));

it('replays text from other rooms with the original account and keys after reconnect', async () => {
  listQueuedTexts.mockResolvedValue([row('current', 'keep'), row('another', 'first'), row('another', 'second')]);
  const props = options({ online: false });
  const { rerender } = renderHook((value) => useBackgroundTextOutbox(value), { initialProps: props });
  expect(listQueuedTexts).not.toHaveBeenCalled();
  rerender({ ...props, online: true });
  await waitFor(() => expect(props.onFlushed).toHaveBeenCalledTimes(1));
  expect(listQueuedTexts).toHaveBeenCalledWith('account-a');
  expect(sendMessageRequest.mock.calls.map(([body]) => body.idempotencyKey)).toEqual(['first', 'second']);
  expect(sendMessageRequest.mock.calls[0][1]).toMatchObject({
    headers: { Authorization: 'Bearer test-token-a' }, skipAuthRefresh: true,
  });
  expect(removeQueuedText.mock.calls).toEqual([['account-a', 'first'], ['account-a', 'second']]);
});

it('keeps a denied room queued without blocking other rooms', async () => {
  listQueuedTexts.mockResolvedValue([row('denied', 'keep'), row('denied', 'later'), row('available', 'send')]);
  sendMessageRequest.mockRejectedValueOnce({ status: 403 });
  const props = options();
  renderHook(() => useBackgroundTextOutbox(props));
  await waitFor(() => expect(props.onFlushed).toHaveBeenCalledTimes(1));
  expect(sendMessageRequest.mock.calls.map(([body]) => body.idempotencyKey)).toEqual(['keep', 'send']);
  expect(removeQueuedText.mock.calls).toEqual([['account-a', 'send']]);
});

it('never sends queued text after the account changes during retrieval', async () => {
  let finish;
  listQueuedTexts.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const props = options();
  renderHook(() => useBackgroundTextOutbox(props));
  await waitFor(() => expect(finish).toBeTypeOf('function'));
  await act(async () => {
    useAuthStore.getState().setAuth({ id: 'account-b' }, 'test-token-b');
    finish([row('another', 'private-a')]);
  });
  expect(sendMessageRequest).not.toHaveBeenCalled();
  expect(removeQueuedText).not.toHaveBeenCalled();
});
