import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { SavedMessagesDialog } from '../components/chat/SavedMessagesDialog.jsx';
import { getSavedMessagesRequest, removeSavedMessageRequest } from '../api/messageApi.js';

vi.mock('../api/messageApi.js', () => ({
  getSavedMessagesRequest: vi.fn(),
  removeSavedMessageRequest: vi.fn(),
}));

const saved = (id, content) => ({ message: { id, content, conversationId: 'room-1' } });
const page = (items, hasMore = false) => ({ data: {
  saved: items,
  pagination: { hasNextPage: hasMore, nextCursor: hasMore ? 'time' : null, nextCursorId: hasMore ? 'id-1' : null },
} });
const show = () => render(<MemoryRouter><SavedMessagesDialog onClose={vi.fn()} /></MemoryRouter>);
const flush = () => act(async () => {});
const tick = () => act(async () => { await vi.advanceTimersByTimeAsync(4000); });
let hidden;
const dialogMethods = { showModal: true, close: false };

beforeEach(() => {
  vi.useFakeTimers();
  hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  for (const [method, open] of Object.entries(dialogMethods)) {
    Object.defineProperty(HTMLDialogElement.prototype, method, {
      configurable: true, value() { this.open = open; },
    });
  }
  getSavedMessagesRequest.mockReset();
  removeSavedMessageRequest.mockReset();
});
afterEach(() => {
  cleanup();
  for (const method of Object.keys(dialogMethods)) delete HTMLDialogElement.prototype[method];
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('refreshes all pages loaded by the visible panel and drops a remotely deleted item', async () => {
  getSavedMessagesRequest.mockResolvedValueOnce(page([saved('1', 'Keep this')], true))
    .mockResolvedValueOnce(page([saved('2', 'Delete remotely'), saved('3', 'Keep older')]))
    .mockResolvedValueOnce(page([saved('1', 'Keep this')], true))
    .mockResolvedValueOnce(page([saved('3', 'Keep older')]));
  show();
  await flush();
  fireEvent.click(screen.getByText('Load more saved messages'));
  await flush();
  expect(screen.getByText('Delete remotely')).toBeVisible();
  await tick();
  expect(screen.queryByText('Delete remotely')).not.toBeInTheDocument();
  expect(screen.getByText('Keep this')).toBeVisible();
  expect(screen.getByText('Keep older')).toBeVisible();
  expect(getSavedMessagesRequest).toHaveBeenCalledTimes(4);
  expect(screen.queryByText('Load more saved messages')).not.toBeInTheDocument();
});

it('pauses in a hidden tab, then clears prior results when visible if access is denied', async () => {
  getSavedMessagesRequest.mockResolvedValueOnce(page([saved('1', 'Previously visible')]))
    .mockRejectedValueOnce({ response: { status: 403 } });
  show();
  await flush();
  hidden.mockReturnValue(true);
  await tick();
  expect(getSavedMessagesRequest).toHaveBeenCalledTimes(1);
  hidden.mockReturnValue(false);
  await act(async () => document.dispatchEvent(new Event('visibilitychange')));
  expect(screen.queryByText('Previously visible')).not.toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent('Saved messages are unavailable');
});

it('does not restore an item when an earlier background read resolves after a removal', async () => {
  let publishStale;
  const response = page([saved('1', 'Bookmark to remove')]);
  getSavedMessagesRequest.mockResolvedValueOnce(response)
    .mockReturnValueOnce(new Promise((resolve) => { publishStale = resolve; }));
  removeSavedMessageRequest.mockResolvedValueOnce({});
  show();
  await flush();
  await tick();
  fireEvent.click(screen.getByText('Remove bookmark'));
  await flush();
  await act(async () => publishStale(response));
  expect(screen.queryByText('Bookmark to remove')).not.toBeInTheDocument();
  expect(screen.getByText('No saved messages yet.')).toBeVisible();
});
