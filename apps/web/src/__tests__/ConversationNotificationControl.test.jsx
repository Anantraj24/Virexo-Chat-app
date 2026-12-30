import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ConversationNotificationControl } from '../components/chat/ConversationNotificationControl.jsx';
import { getConversationNotificationPreference, putConversationNotificationPreference } from '../api/conversationApi.js';
import { useAuthStore } from '../store/useAuthStore';

vi.mock('../api/conversationApi.js', () => ({
  getConversationNotificationPreference: vi.fn(), putConversationNotificationPreference: vi.fn(),
}));

const value = (muted) => ({ data: { muted } });
const flush = () => act(async () => {});
beforeEach(() => {
  getConversationNotificationPreference.mockReset();
  putConversationNotificationPreference.mockReset();
  useAuthStore.getState().setAuth({ id: 'account-a' }, 'synthetic');
});
afterEach(() => {
  cleanup();
  useAuthStore.getState().clearAuth();
});

it('loads from the server, changes only after confirmation and refreshes persisted state', async () => {
  getConversationNotificationPreference.mockResolvedValueOnce(value(false)).mockResolvedValueOnce(value(true));
  let complete;
  putConversationNotificationPreference.mockReturnValueOnce(new Promise(resolve => { complete = resolve; }));
  render(<ConversationNotificationControl accountId="account-a" conversationId="room-a" />);
  await flush();
  const button = screen.getByRole('switch', { name: 'Mute message notifications' });
  expect(button).toHaveAttribute('aria-checked', 'false');
  fireEvent.click(button);
  expect(button).toBeDisabled();
  expect(button).toHaveAttribute('aria-checked', 'false');
  expect(putConversationNotificationPreference).toHaveBeenCalledWith('room-a', true, expect.any(AbortSignal));
  await act(async () => complete(value(true)));
  expect(button).toHaveAttribute('aria-checked', 'true');
  fireEvent.click(screen.getByRole('button', { name: 'Refresh notification preference' }));
  await flush();
  expect(button).toHaveAttribute('aria-checked', 'true');
});

it('aborts old scope, never accepts an ambiguous mutation response, and hides denied state', async () => {
  let old;
  getConversationNotificationPreference.mockReturnValueOnce(new Promise(resolve => { old = resolve; })).mockResolvedValueOnce(value(false));
  const { rerender } = render(<ConversationNotificationControl key="a" accountId="account-a" conversationId="room-a" />);
  const signal = getConversationNotificationPreference.mock.calls[0][1];
  act(() => useAuthStore.getState().setAuth({ id: 'account-b' }, 'synthetic-b'));
  rerender(<ConversationNotificationControl key="b" accountId="account-b" conversationId="room-b" />);
  expect(signal.aborted).toBe(true);
  await act(async () => old(value(true)));
  expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'false');
  putConversationNotificationPreference.mockResolvedValueOnce(value(false));
  fireEvent.click(screen.getByRole('switch'));
  await flush();
  expect(screen.queryByRole('switch')).toBeNull();
  expect(screen.getByRole('alert')).toBeVisible();
  getConversationNotificationPreference.mockRejectedValueOnce({ response: { status: 404 } });
  fireEvent.click(screen.getByRole('button', { name: 'Refresh notification preference' }));
  await flush();
  expect(screen.queryByRole('switch')).toBeNull();
  expect(screen.getByRole('alert')).toBeVisible();
});
