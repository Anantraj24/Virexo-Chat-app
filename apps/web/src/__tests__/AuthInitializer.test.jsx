import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthInitializer } from '../App';
import { getMeRequest, refreshRequest } from '../api/authApi';
import { useAuthStore } from '../store/useAuthStore';

vi.mock('../api/authApi', () => ({ getMeRequest: vi.fn(), refreshRequest: vi.fn() }));

beforeEach(() => {
  vi.resetAllMocks();
  useAuthStore.getState().clearAuth();
  useAuthStore.getState().setInitializing(true);
});
afterEach(() => vi.restoreAllMocks());

describe('Authentication recovery shell', () => {
  it('waits for the network on a cold offline start and restores the session on reconnect', async () => {
    const online = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(false);
    refreshRequest.mockResolvedValue({ data: { accessToken: 'synthetic' } });
    getMeRequest.mockResolvedValue({ data: { user: { id: 'synthetic-user' } } });
    render(<AuthInitializer><div>Workspace route</div></AuthInitializer>);
    expect(await screen.findByRole('heading', { name: 'Can’t reach Virexo' })).toBeVisible();
    expect(screen.queryByText('Workspace route')).toBeNull();
    expect(refreshRequest).not.toHaveBeenCalled();
    online.mockReturnValue(true);
    await act(async () => { fireEvent(window, new Event('online')); });
    await waitFor(() => expect(useAuthStore.getState().user?.id).toBe('synthetic-user'));
    expect(screen.getByText('Workspace route')).toBeVisible();
  });

  it('keeps a transient failure locked but lets a definitive rejection reach signed-out routing', async () => {
    vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true);
    refreshRequest.mockRejectedValueOnce({ status: 503, code: 'TEMPORARY' })
      .mockRejectedValueOnce({ status: 401, code: 'SESSION_EXPIRED' });
    render(<AuthInitializer><div>Signed-out router can show login</div></AuthInitializer>);
    expect(await screen.findByRole('heading', { name: 'Can’t reach Virexo' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Signed-out router can show login')).toBeVisible();
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(refreshRequest).toHaveBeenCalledTimes(2);
  });
});
