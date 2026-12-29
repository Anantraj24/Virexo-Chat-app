import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { CommunityPollDialog } from '../components/chat/CommunityPollDialog.jsx';
import { listCommunityPolls, voteCommunityPoll } from '../api/communityPollApi.js';

vi.mock('../api/communityPollApi.js', () => ({
  listCommunityPolls: vi.fn(),
  voteCommunityPoll: vi.fn(),
  closeCommunityPoll: vi.fn(),
  createCommunityPoll: vi.fn(),
}));

const poll = (id, votes = 0, closedAt = null) => ({
  id, question: id, closedAt, options: [{ id: 'yes', text: id + ' yes', votes }],
});
const page = (polls, nextCursor = null) => ({ data: { polls, nextCursor } });
const flush = () => act(async () => {});
const tick = () => act(async () => { await vi.advanceTimersByTimeAsync(4000); });
const showOlder = async () => {
  listCommunityPolls.mockResolvedValueOnce(page([poll('Latest')], 'start'))
    .mockResolvedValueOnce(page([poll('Older')]));
  render(<CommunityPollDialog id="room" currentUserId="user" canPost onClose={vi.fn()} />);
  await flush();
  fireEvent.click(screen.getByRole('button', { name: 'More polls' }));
  await flush();
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  for (const [method, open] of Object.entries({ showModal: true, close: false })) {
    Object.defineProperty(HTMLDialogElement.prototype, method, {
      configurable: true, value() { this.open = open; },
    });
  }
  listCommunityPolls.mockReset();
  voteCommunityPoll.mockReset();
});

afterEach(() => {
  cleanup();
  delete HTMLDialogElement.prototype.showModal;
  delete HTMLDialogElement.prototype.close;
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('updates an older poll and uses the refreshed pagination boundary', async () => {
  await showOlder();
  listCommunityPolls.mockResolvedValueOnce(page([poll('New')], 'updated'))
    .mockResolvedValueOnce(page([poll('Latest'), poll('Older', 2, 'closed')], 'more'));
  await tick();
  expect(listCommunityPolls.mock.calls.map(([, cursor]) => cursor)).toEqual([null, 'start', null, 'updated']);
  expect(screen.getByRole('button', { name: 'Older yes 2 votes' })).toBeDisabled();
  expect(screen.getAllByRole('heading', { name: 'Latest' })).toHaveLength(1);
  expect(screen.getByRole('button', { name: 'More polls' })).toBeVisible();
});

it('clears loaded polls if access is denied during a later page', async () => {
  await showOlder();
  listCommunityPolls.mockResolvedValueOnce(page([poll('New')], 'updated'))
    .mockRejectedValueOnce({ response: { status: 403 } });
  await tick();
  for (const name of ['New', 'Latest', 'Older']) expect(screen.queryByRole('heading', { name })).toBeNull();
  expect(screen.getByRole('alert')).toHaveTextContent('Could not load channel polls');
});

it('ignores an older page response that started before a successful vote', async () => {
  await showOlder();
  let finish;
  listCommunityPolls.mockResolvedValueOnce(page([poll('Latest', 2)], 'start'))
    .mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  voteCommunityPoll.mockResolvedValueOnce({ data: { poll: { ...poll('Older', 1), selectedOptionId: 'yes' } } });
  await tick();
  fireEvent.click(screen.getByRole('button', { name: 'Older yes 0 votes' }));
  await flush();
  await act(async () => finish(page([poll('Older')])));
  expect(screen.getByRole('button', { name: 'Older yes 1 vote' })).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByRole('button', { name: 'Latest yes 0 votes' })).toBeVisible();
});
