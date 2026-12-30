import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CloseAccount } from '../components/settings/CloseAccount';
import { checkClosureSessionRequest, closeAccountRequest, listAuthMethodsRequest } from '../api/authApi.js';
import { clearAccountOutbox } from '../lib/messageOutbox.js';
import { clearAccountPrivateHistory } from '../lib/privateHistoryCache.js';
import { useAuthStore } from '../store/useAuthStore.js';

const { navigate, toast } = vi.hoisted(() => ({ navigate: vi.fn(), toast: vi.fn() }));
vi.mock('react-router-dom', () => ({ useNavigate: () => navigate }));
vi.mock('../components/ui/Toast', () => ({ useToast: () => ({ addToast: toast }) }));
vi.mock('../api/authApi.js', () => ({
  checkClosureSessionRequest: vi.fn(), closeAccountRequest: vi.fn(), listAuthMethodsRequest: vi.fn(),
}));
vi.mock('../lib/messageOutbox.js', () => ({ clearAccountOutbox: vi.fn() }));
vi.mock('../lib/privateHistoryCache.js', () => ({ clearAccountPrivateHistory: vi.fn() }));

beforeEach(() => {
  vi.resetAllMocks();
  useAuthStore.getState().setAuth({ id: 'account-a' }, 'token-a');
  listAuthMethodsRequest.mockResolvedValue({ data: { accountClosure: true } });
});
afterEach(() => useAuthStore.getState().clearAuth());

async function open() {
  render(<CloseAccount accountId="account-a" />);
  fireEvent.click(await screen.findByRole('button', { name: 'Review account closure' }));
  return screen.getByRole('button', { name: 'Close account permanently' });
}

function confirm(password = 'synthetic-password') {
  fireEvent.change(screen.getByLabelText('Type CLOSE ACCOUNT'), { target: { value: 'CLOSE ACCOUNT' } });
  fireEvent.change(screen.getByLabelText('Current Virexo password'), { target: { value: password } });
}

describe('confirmed account closure', () => {
  it('does not show the form without positive backend capability', async () => {
    listAuthMethodsRequest.mockResolvedValue({ data: {} });
    await act(async () => render(<CloseAccount accountId="account-a" />));
    expect(listAuthMethodsRequest).toHaveBeenCalledOnce();
    expect(screen.queryByRole('region', { name: 'Close your account' })).not.toBeInTheDocument();
  });

  it('sends once after both inputs and clears only the confirmed account after HTTP 204', async () => {
    let finish;
    closeAccountRequest.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const button = await open();
    expect(button).toBeDisabled();
    confirm();
    fireEvent.click(button);
    fireEvent.click(button);
    expect(closeAccountRequest).toHaveBeenCalledExactlyOnceWith({
      confirmation: 'CLOSE ACCOUNT', password: 'synthetic-password', accessToken: 'token-a',
    });
    expect(screen.getByLabelText('Current Virexo password')).toHaveValue('');
    expect(useAuthStore.getState().user?.id).toBe('account-a');
    expect(clearAccountOutbox).not.toHaveBeenCalled();
    await act(async () => finish(204));
    expect(useAuthStore.getState().user).toBeNull();
    expect(navigate).toHaveBeenCalledWith('/login', { replace: true });
    expect(clearAccountOutbox).toHaveBeenCalledExactlyOnceWith('account-a');
    expect(clearAccountPrivateHistory).toHaveBeenCalledExactlyOnceWith('account-a');
  });

  it('does not clear auth or local data on rejected reauthentication or ownership', async () => {
    closeAccountRequest.mockRejectedValueOnce({ code: 'ACCOUNT_CLOSURE_REAUTH_REQUIRED', status: 401 })
      .mockRejectedValueOnce({ code: 'ACCOUNT_CLOSURE_OWNERSHIP', status: 409 });
    const button = await open();
    confirm('wrong');
    fireEvent.click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent('Password or login confirmation failed');
    expect(screen.getByLabelText('Current Virexo password')).toHaveValue('');
    confirm();
    fireEvent.click(button);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Resolve group'));
    expect(useAuthStore.getState().user?.id).toBe('account-a');
    expect(clearAccountOutbox).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('treats an unexpected success response as uncertain, checks without resending and preserves local data', async () => {
    closeAccountRequest.mockResolvedValue(200);
    checkClosureSessionRequest.mockResolvedValue({ data: { user: { id: 'account-a' } } });
    const button = await open();
    confirm();
    fireEvent.click(button);
    const check = await screen.findByRole('button', { name: 'Check current session' });
    expect(screen.queryByRole('button', { name: 'Close account permanently' })).not.toBeInTheDocument();
    fireEvent.click(check);
    expect(await screen.findByRole('button', { name: 'Review account closure' })).toBeVisible();
    expect(checkClosureSessionRequest).toHaveBeenCalledExactlyOnceWith('token-a');
    expect(closeAccountRequest).toHaveBeenCalledOnce();
    expect(clearAccountPrivateHistory).not.toHaveBeenCalled();
    expect(useAuthStore.getState().user?.id).toBe('account-a');
  });

  it('does not clear a newly selected account when the original closure response arrives', async () => {
    let finish;
    closeAccountRequest.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const button = await open();
    confirm();
    fireEvent.click(button);
    await act(async () => {
      useAuthStore.getState().setAuth({ id: 'account-b' }, 'token-b');
      finish(204);
    });
    expect(useAuthStore.getState().user?.id).toBe('account-b');
    expect(navigate).not.toHaveBeenCalled();
    expect(clearAccountOutbox).toHaveBeenCalledExactlyOnceWith('account-a');
    expect(clearAccountPrivateHistory).toHaveBeenCalledExactlyOnceWith('account-a');
    expect(toast).not.toHaveBeenCalled();
  });
});
