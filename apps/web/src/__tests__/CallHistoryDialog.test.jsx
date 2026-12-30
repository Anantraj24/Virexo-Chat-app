import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { CallHistoryDialog } from '../components/calls/CallHistoryDialog.jsx';
import { getDirectCallHistory } from '../api/callApi.js';

vi.mock('../api/callApi.js', () => ({ getDirectCallHistory: vi.fn() }));
const record = (id, name, override = {}) => ({
  id, kind: 'audio', direction: 'outgoing', missed: false, peer: { id: name, displayName: name },
  createdAt: 1000, acceptedAt: 2000, endedAt: 65000, reason: 'hangup', ...override,
});
const page = (calls, next = null) => ({ data: { calls, next } });
const flush = () => act(async () => {});
beforeEach(() => {
  getDirectCallHistory.mockReset();
  for (const [method, open] of Object.entries({ showModal: true, close: false })) {
    Object.defineProperty(HTMLDialogElement.prototype, method, {
      configurable: true, value() { this.open = open; },
    });
  }
});
afterEach(() => {
  cleanup();
  delete HTMLDialogElement.prototype.showModal;
  delete HTMLDialogElement.prototype.close;
});
it('shows bounded personal history, duration and missed calls, paginates and refreshes', async () => {
  getDirectCallHistory.mockResolvedValueOnce(page([record('a', 'Test peer')], 'a'))
    .mockResolvedValueOnce(page([record('b', 'Older peer', { direction: 'incoming', missed: true, acceptedAt: null, reason: 'timeout' })]))
    .mockResolvedValueOnce(page([]));
  render(<CallHistoryDialog onClose={vi.fn()} />);
  await flush();
  expect(screen.getByText('Outgoing voice call')).toBeVisible();
  expect(screen.getByText(/1m 3s/)).toBeVisible();
  fireEvent.click(screen.getByText('Load older calls'));
  await flush();
  expect(getDirectCallHistory).toHaveBeenLastCalledWith('a', expect.any(AbortSignal));
  expect(screen.getByText('Missed voice call')).toBeVisible();
  expect(screen.getByText('Test peer')).toBeVisible();
  fireEvent.click(screen.getByText('Refresh history'));
  await flush();
  expect(screen.getByText('No completed calls yet.')).toBeVisible();
  expect(screen.queryByText('Test peer')).not.toBeInTheDocument();
});
it('clears displayed personal records if paging access is denied', async () => {
  getDirectCallHistory.mockResolvedValueOnce(page([record('a', 'Private peer')], 'a'))
    .mockRejectedValueOnce({ response: { status: 403 } });
  render(<CallHistoryDialog onClose={vi.fn()} />);
  await flush();
  fireEvent.click(screen.getByText('Load older calls'));
  await flush();
  expect(screen.queryByText('Private peer')).not.toBeInTheDocument();
  expect(screen.getByRole('alert')).toBeVisible();
});
it('aborts pending private requests on close or account replacement', async () => {
  let finish;
  getDirectCallHistory.mockReturnValueOnce(new Promise(resolve => { finish = resolve; })).mockResolvedValueOnce(page([]));
  const { rerender } = render(<CallHistoryDialog key="account-a" onClose={vi.fn()} />);
  const signal = getDirectCallHistory.mock.calls[0][1];
  rerender(<CallHistoryDialog key="account-b" onClose={vi.fn()} />);
  expect(signal.aborted).toBe(true);
  await act(async () => finish(page([record('a', 'Previous account peer')])));
  expect(screen.queryByText('Previous account peer')).not.toBeInTheDocument();
  expect(screen.getByText('No completed calls yet.')).toBeVisible();
});
it('rejects malformed data rather than rendering it', async () => {
  getDirectCallHistory.mockResolvedValueOnce(page([record('a', 'Bad peer', { peer: { id: 'bad', displayName: {} } })]));
  render(<CallHistoryDialog onClose={vi.fn()} />);
  await flush();
  expect(screen.getByRole('alert')).toBeVisible();
});
