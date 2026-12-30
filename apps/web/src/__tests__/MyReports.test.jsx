import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MyReports } from '../components/settings/MyReports.jsx';
import { reportApi } from '../api/reportApi.js';

vi.mock('../api/reportApi.js', () => ({ reportApi: { listOwnReports: vi.fn() } }));
const row = (id, status, kind = 'message') => ({ id, type: kind, reason: 'spam', status, createdAt: '2025-01-01T00:00:00Z' });
const flush = () => act(async () => {});
beforeEach(() => reportApi.listOwnReports.mockReset());
afterEach(cleanup);
it('loads only when requested, paginates and replaces statuses on explicit refresh', async () => {
  reportApi.listOwnReports.mockResolvedValueOnce({ reports: [row('a', 'pending')], next: 'a' })
    .mockResolvedValueOnce({ reports: [row('b', 'investigating', 'user')], next: null })
    .mockResolvedValueOnce({ reports: [row('a', 'resolved')], next: null });
  render(<MyReports />);
  expect(reportApi.listOwnReports).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('View my reports'));
  await flush();
  expect(screen.getByText('Pending')).toBeVisible();
  fireEvent.click(screen.getByText('Load older reports'));
  await flush();
  expect(screen.getByText('Investigating')).toBeVisible();
  expect(reportApi.listOwnReports).toHaveBeenLastCalledWith('a', expect.any(AbortSignal));
  fireEvent.click(screen.getByText('Refresh reports'));
  await flush();
  expect(screen.getByText('Resolved')).toBeVisible();
  expect(screen.queryByText('Pending')).not.toBeInTheDocument();
});
it('discards a previous account request and clears visible rows on denied paging', async () => {
  let finish;
  reportApi.listOwnReports.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
    .mockResolvedValueOnce({ reports: [row('b', 'pending')], next: 'b' })
    .mockRejectedValueOnce({ response: { status: 403 } });
  const { rerender } = render(<MyReports key="account-a" />);
  fireEvent.click(screen.getByText('View my reports'));
  const signal = reportApi.listOwnReports.mock.calls[0][1];
  rerender(<MyReports key="account-b" />);
  expect(signal.aborted).toBe(true);
  await act(async () => finish({ reports: [row('a', 'dismissed')], next: null }));
  expect(screen.queryByText('Dismissed')).not.toBeInTheDocument();
  fireEvent.click(screen.getByText('View my reports'));
  await flush();
  fireEvent.click(screen.getByText('Load older reports'));
  await flush();
  expect(screen.queryByText('Pending')).not.toBeInTheDocument();
  expect(screen.getByRole('alert')).toBeVisible();
});
