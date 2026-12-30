import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SOCKET_EVENTS } from '@virexo/shared';
import { NotificationBell } from '../components/notifications/NotificationBell';
import { useGlobalSocket } from '../hooks/useGlobalSocket';
import { useAuthStore } from '../store/useAuthStore';
import { useNotificationStore } from '../store/useNotificationStore';
import { getNotificationsRequest, getUnreadNotificationCountRequest, markNotificationAsReadRequest } from '../api/notificationApi';
import { showDesktopNotification, playNotificationSound } from '../lib/notificationHelper';

const { handlers, socket } = vi.hoisted(() => {
  const handlers = new Map();
  return { handlers, socket: {
    on: (event, handler) => handlers.set(event, handler),
    off: (event, handler) => { if (handlers.get(event) === handler) handlers.delete(event); },
  } };
});
vi.mock('../lib/socketClient', () => ({ socketClientManager: { connect: () => socket, disconnect: vi.fn() } }));
vi.mock('../api/notificationApi', () => ({
  getNotificationsRequest: vi.fn(), getUnreadNotificationCountRequest: vi.fn(),
  markNotificationAsReadRequest: vi.fn(), markAllNotificationsAsReadRequest: vi.fn(),
}));
vi.mock('../lib/notificationHelper', () => ({ playNotificationSound: vi.fn(), showDesktopNotification: vi.fn() }));
vi.mock('../components/ui/Toast', () => ({ useToast: () => ({ addToast: vi.fn() }) }));

const account = (id) => ({ id, notificationSettings: { soundEnabled: true, desktopNotifications: true } });
const item = (id, owner = 'a') => ({
  id, recipientId: owner, content: 'Private fixture', isRead: false,
  actor: { displayName: 'Synthetic actor' }, createdAt: '2026-01-01T00:00:00Z',
});
const result = (rows, count = rows.length) => ({ data: {
  notifications: rows, unreadCount: count, pagination: { hasNextPage: false, nextCursor: null },
} });
function Harness() {
  useGlobalSocket();
  return <NotificationBell />;
}
const flush = () => act(async () => {});
beforeEach(() => {
  handlers.clear();
  vi.clearAllMocks();
  useAuthStore.getState().setAuth(account('a'), 'synthetic-a');
  useNotificationStore.getState().clearNotifications();
  getNotificationsRequest.mockReset().mockResolvedValue(result([]));
  getUnreadNotificationCountRequest.mockReset().mockResolvedValue({ data: { unreadCount: 0 } });
});
afterEach(() => {
  cleanup();
  useAuthStore.getState().clearAuth();
  useNotificationStore.getState().clearNotifications();
});

it('treats socket notifications as scoped invalidation and sends only generic desktop previews', async () => {
  render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: 'Notifications' }));
  await flush();
  getNotificationsRequest.mockResolvedValueOnce(result([item('first')]));
  act(() => handlers.get(SOCKET_EVENTS.NOTIFICATION_NEW)({ notification: item('first') }));
  await flush();
  expect(showDesktopNotification).toHaveBeenCalledExactlyOnceWith('Virexo', { body: 'You have a new notification.' });
  expect(playNotificationSound).toHaveBeenCalledTimes(1);
  expect(screen.getByText('Private fixture', { exact: false })).toBeVisible();
  act(() => handlers.get(SOCKET_EVENTS.NOTIFICATION_NEW)({ notification: item('first') }));
  act(() => handlers.get(SOCKET_EVENTS.NOTIFICATION_NEW)({ notification: item('foreign', 'b') }));
  expect(showDesktopNotification).toHaveBeenCalledTimes(1);
  getNotificationsRequest.mockResolvedValueOnce(result([]));
  act(() => handlers.get(SOCKET_EVENTS.CONVERSATION_ACCESS_REVOKED)({ conversationId: 'room' }));
  await flush();
  expect(screen.queryByText('Private fixture', { exact: false })).not.toBeInTheDocument();
  expect(screen.getByText('No notifications')).toBeVisible();
});

it('rejects stale in-flight data after revocation or account switch and denial clears visible rows', async () => {
  let finish;
  getNotificationsRequest.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  render(<Harness />);
  fireEvent.click(screen.getByRole('button', { name: 'Notifications' }));
  const firstSignal = getNotificationsRequest.mock.calls[0][0].signal;
  getNotificationsRequest.mockResolvedValueOnce(result([]));
  act(() => handlers.get(SOCKET_EVENTS.CONVERSATION_ACCESS_REVOKED)({ conversationId: 'room' }));
  expect(firstSignal.aborted).toBe(true);
  await act(async () => finish(result([item('late')])));
  expect(screen.queryByText('Private fixture', { exact: false })).not.toBeInTheDocument();
  getNotificationsRequest.mockResolvedValueOnce(result([item('allowed')]));
  act(() => handlers.get(SOCKET_EVENTS.NOTIFICATION_READ)({ all: true }));
  await flush();
  expect(screen.getByText('Private fixture', { exact: false })).toBeVisible();
  markNotificationAsReadRequest.mockRejectedValueOnce({ response: { status: 404 } });
  getNotificationsRequest.mockRejectedValueOnce({ response: { status: 403 } });
  fireEvent.click(screen.getByRole('button', { name: 'Mark notification read' }));
  await flush();
  expect(screen.queryByText('Private fixture', { exact: false })).not.toBeInTheDocument();
  act(() => useAuthStore.getState().setAuth(account('b'), 'synthetic-b'));
  await flush();
  expect(screen.queryByText('Private fixture', { exact: false })).not.toBeInTheDocument();
});
