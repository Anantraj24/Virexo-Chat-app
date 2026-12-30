import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ReportModal } from '../components/modals/ReportModal.jsx';
import { reportApi } from '../api/reportApi.js';

vi.mock('../api/reportApi.js', () => ({ reportApi: { createReport: vi.fn() } }));
const props = { isOpen: true, onClose: vi.fn(), targetType: 'message', targetId: 'message-a' };
const flush = () => act(async () => {});
beforeEach(() => {
  reportApi.createReport.mockReset();
  for (const [method, open] of Object.entries({ showModal: true, close: false })) {
    Object.defineProperty(HTMLDialogElement.prototype, method, { configurable: true, value() { this.open = open; } });
  }
});
afterEach(() => {
  cleanup();
  delete HTMLDialogElement.prototype.showModal;
  delete HTMLDialogElement.prototype.close;
});
it('submits exactly one scoped target and only shows success for a validated receipt', async () => {
  reportApi.createReport.mockResolvedValue({ report: { id: 'report-a', reportedMessageId: 'message-a' } });
  render(<ReportModal {...props} />);
  fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'harassment' } });
  fireEvent.change(screen.getByLabelText('Description (optional)'), { target: { value: 'Synthetic context' } });
  fireEvent.click(screen.getByText('Submit report'));
  await flush();
  expect(reportApi.createReport).toHaveBeenCalledWith({ reportedMessageId: 'message-a', reason: 'harassment', description: 'Synthetic context' }, expect.any(AbortSignal));
  expect(screen.getByRole('status')).toHaveTextContent('Report submitted.');
  expect(screen.queryByText('Submit report')).not.toBeInTheDocument();
});
it('does not retain a previous target response when the target changes', async () => {
  let finish;
  reportApi.createReport.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const { rerender } = render(<ReportModal {...props} />);
  fireEvent.click(screen.getByText('Submit report'));
  const signal = reportApi.createReport.mock.calls[0][1];
  rerender(<ReportModal {...props} targetId="message-b" />);
  expect(signal.aborted).toBe(true);
  await act(async () => finish({ report: { id: 'r', reportedMessageId: 'message-a' } }));
  expect(screen.queryByText('Report submitted.')).not.toBeInTheDocument();
  expect(screen.getByText('Submit report')).toBeEnabled();
});
it('reports a missing target and does not display fake success', async () => {
  reportApi.createReport.mockRejectedValueOnce({ response: { status: 404 } })
    .mockResolvedValueOnce({ report: { id: 'r', reportedMessageId: 'wrong' } });
  render(<ReportModal {...props} />);
  fireEvent.click(screen.getByText('Submit report'));
  await flush();
  expect(screen.getByRole('alert')).toHaveTextContent('no longer available');
  fireEvent.click(screen.getByText('Submit report'));
  await flush();
  expect(screen.getByRole('alert')).toHaveTextContent('Could not submit');
  expect(screen.queryByText('Report submitted.')).not.toBeInTheDocument();
});
