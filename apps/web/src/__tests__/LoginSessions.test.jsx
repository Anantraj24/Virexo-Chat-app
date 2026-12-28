import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LoginSessions } from '../components/settings/LoginSessions';
import { listLoginSessionsRequest, revokeLoginSessionRequest } from '../api/authApi';

vi.mock('../api/authApi', () => ({
  listLoginSessionsRequest: vi.fn(),
  revokeLoginSessionRequest: vi.fn(),
}));

describe('LoginSessions', () => {
  beforeEach(() => vi.resetAllMocks());

  it('marks this browser and removes only the revoked session', async () => {
    listLoginSessionsRequest.mockResolvedValue({ data: { sessions: [
      { id: 'current', current: true, expiresAt: '2027-01-02T00:00:00Z' },
      { id: 'other', current: false, expiresAt: '2027-01-03T00:00:00Z' },
    ] } });
    revokeLoginSessionRequest.mockResolvedValue({ data: { id: 'other', revoked: true } });
    render(<LoginSessions />);
    expect(await screen.findByText('This browser')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /revoke session/i })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Revoke session 2' }));
    await waitFor(() => expect(revokeLoginSessionRequest).toHaveBeenCalledWith('other'));
    expect(await screen.findByText('The session can no longer refresh.')).toBeInTheDocument();
    expect(screen.queryByText('Session 2')).not.toBeInTheDocument();
    expect(screen.getByText('This browser')).toBeInTheDocument();
  });

  it('lets the user retry when loading sessions fails', async () => {
    listLoginSessionsRequest.mockRejectedValueOnce(new Error('Unavailable'));
    listLoginSessionsRequest.mockResolvedValueOnce({ data: { sessions: [] } });
    render(<LoginSessions />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load your sessions');
    fireEvent.click(screen.getByRole('button', { name: 'Refresh list' }));
    expect(await screen.findByText('No active login sessions.')).toBeInTheDocument();
  });
});
