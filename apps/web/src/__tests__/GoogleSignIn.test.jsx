import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GoogleSignIn } from '../components/auth/GoogleSignIn';
import { beginGoogleRequest, completeGoogleRequest } from '../api/authApi';
import { useAuthStore } from '../store/useAuthStore';

vi.mock('../api/authApi', () => ({ beginGoogleRequest: vi.fn(), completeGoogleRequest: vi.fn() }));

const controls = () => {
  const initialize = vi.fn();
  const renderButton = vi.fn();
  window.google = { accounts: { id: { initialize, renderButton } } };
  return { initialize, renderButton };
};

beforeEach(() => {
  vi.resetAllMocks();
  beginGoogleRequest.mockResolvedValue({ data: { clientId: 'test-client', nonce: 'test-nonce' } });
});
afterEach(() => {
  delete window.google;
  useAuthStore.getState().clearAuth();
});

describe('Opt-in Google sign-in web control', () => {
  it('does not start automatically and forwards the server nonce and official SDK credential', async () => {
    const { initialize, renderButton } = controls();
    const onComplete = vi.fn();
    const result = { data: { user: { id: 'synthetic' }, accessToken: 'synthetic-token' } };
    completeGoogleRequest.mockResolvedValue(result);
    render(<GoogleSignIn mode="login" onComplete={onComplete} />);
    expect(beginGoogleRequest).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Use Google sign-in' }));
    await waitFor(() => expect(renderButton).toHaveBeenCalledTimes(1));
    const options = initialize.mock.calls[0][0];
    expect(options).toMatchObject({ client_id: 'test-client', nonce: 'test-nonce', ux_mode: 'popup' });
    await act(async () => options.callback({ credential: 'synthetic-credential' }));
    expect(completeGoogleRequest).toHaveBeenCalledWith('login', 'synthetic-credential', undefined, expect.objectContaining({ skipAuthRefresh: true }));
    expect(onComplete).toHaveBeenCalledExactlyOnceWith(result);
  });

  it('requires the local password for linking and never sends a credential after the account changes', async () => {
    const { initialize, renderButton } = controls();
    useAuthStore.getState().setAuth({ id: 'account-a' }, 'synthetic-token-a');
    render(<GoogleSignIn mode="link" />);
    const start = screen.getByRole('button', { name: 'Start linking Google' });
    expect(start).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Confirm your Virexo password'), { target: { value: 'synthetic' } });
    fireEvent.click(start);
    await waitFor(() => expect(renderButton).toHaveBeenCalledTimes(1));
    expect(beginGoogleRequest).toHaveBeenCalledWith('link', expect.objectContaining({
      headers: { Authorization: 'Bearer synthetic-token-a' },
    }));
    const options = initialize.mock.calls[0][0];
    await act(async () => {
      useAuthStore.getState().setAuth({ id: 'account-b' }, 'synthetic-token-b');
      await options.callback({ credential: 'synthetic-credential' });
    });
    expect(completeGoogleRequest).not.toHaveBeenCalled();
  });
});
