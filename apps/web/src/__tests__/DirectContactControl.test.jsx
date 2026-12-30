import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DirectContactControl } from '../components/chat/DirectContactControl.jsx';
import { BlockedContacts } from '../components/settings/BlockedContacts.jsx';
import { getBlockedContacts, getOwnContactBlock, putOwnContactBlock } from '../api/userApi.js';
import { useAuthStore } from '../store/useAuthStore';

vi.mock('../api/userApi.js', () => ({
  getOwnContactBlock: vi.fn(), putOwnContactBlock: vi.fn(), getBlockedContacts: vi.fn(),
}));
const state = blocked => ({ data: { blocked } });
const flush = () => act(async () => {});
beforeEach(() => {
  vi.resetAllMocks();
  useAuthStore.getState().setAuth({ id: 'a' }, 'synthetic');
});
afterEach(() => { cleanup(); useAuthStore.getState().clearAuth(); });

it('requires explicit block confirmation and trusts only an exact server acknowledgement', async () => {
  getOwnContactBlock.mockResolvedValue(state(false));
  putOwnContactBlock.mockResolvedValueOnce(state(true)).mockResolvedValueOnce(state(true));
  render(<DirectContactControl accountId="a" peerId="b" />);
  await flush();
  fireEvent.click(screen.getByRole('button', { name: 'Block direct contact' }));
  expect(putOwnContactBlock).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(putOwnContactBlock).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Block direct contact' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm block' }));
  await flush();
  expect(putOwnContactBlock).toHaveBeenCalledWith('b', true, expect.any(AbortSignal));
  expect(screen.getByText('You blocked this contact.')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Unblock direct contact' }));
  await flush();
  expect(screen.getByRole('alert')).toBeVisible();
  expect(screen.queryByText('You blocked this contact.')).toBeNull();
});

it('aborts a prior account or peer request instead of displaying stale private state', async () => {
  let resolveOld;
  getOwnContactBlock.mockReturnValueOnce(new Promise(resolve => { resolveOld = resolve; })).mockResolvedValueOnce(state(false));
  const { rerender } = render(<DirectContactControl key="a:b" accountId="a" peerId="b" />);
  const old = getOwnContactBlock.mock.calls[0][1];
  act(() => useAuthStore.getState().setAuth({ id: 'c' }, 'synthetic-c'));
  rerender(<DirectContactControl key="c:d" accountId="c" peerId="d" />);
  expect(old.aborted).toBe(true);
  await act(async () => resolveOld(state(true)));
  expect(screen.getByText('You have not blocked this contact.')).toBeVisible();
});

it('loads bounded own contacts, pages and refreshes after confirmed unblocking', async () => {
  const one = { id: 'b', username: 'beth', displayName: 'Beth' };
  const two = { id: 'c', username: 'charlie', displayName: 'Charlie' };
  getBlockedContacts.mockResolvedValueOnce({ data: { contacts: [one], next: 'b' } })
    .mockResolvedValueOnce({ data: { contacts: [two], next: null } })
    .mockResolvedValueOnce({ data: { contacts: [two], next: null } });
  putOwnContactBlock.mockResolvedValueOnce(state(false));
  render(<BlockedContacts accountId="a" />);
  fireEvent.click(screen.getByRole('button', { name: 'View blocked contacts' }));
  await flush();
  expect(screen.getByRole('button', { name: 'Unblock beth' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Load more contacts' }));
  await flush();
  expect(getBlockedContacts).toHaveBeenLastCalledWith('b', expect.any(AbortSignal));
  expect(screen.getByRole('button', { name: 'Unblock charlie' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Unblock beth' }));
  await flush();
  expect(putOwnContactBlock).toHaveBeenCalledWith('b', false, expect.any(AbortSignal));
  expect(screen.queryByRole('button', { name: 'Unblock beth' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Unblock charlie' })).toBeVisible();
});
