import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GoogleAccount } from '../components/settings/GoogleAccount';
import { getGoogleLinkRequest, disconnectGoogleRequest, listAuthMethodsRequest } from '../api/authApi';
import { useAuthStore } from '../store/useAuthStore';

vi.mock('../api/authApi', () => ({
  getGoogleLinkRequest: vi.fn(), disconnectGoogleRequest: vi.fn(), listAuthMethodsRequest: vi.fn(),
  beginGoogleRequest: vi.fn(), completeGoogleRequest: vi.fn(),
}));

beforeEach(() => {
  vi.resetAllMocks();
  useAuthStore.getState().setAuth({ id: 'account-a' }, 'token-a');
  getGoogleLinkRequest.mockResolvedValue({ data: { linked: true } });
  listAuthMethodsRequest.mockResolvedValue({ data: {} });
});
afterEach(() => useAuthStore.getState().clearAuth());

describe('Google account settings', () => {
  it('disconnects with the password even if Google sign-in is disabled, without firing twice', async () => {
    let finish;
    disconnectGoogleRequest.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    render(<GoogleAccount accountId="account-a" />);
    const button = await screen.findByRole('button', { name: 'Disconnect Google' });
    expect(button).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Confirm your Virexo password'), { target: { value: 'synthetic-password' } });
    fireEvent.click(button);
    expect(button).toBeDisabled();
    expect(disconnectGoogleRequest).toHaveBeenCalledTimes(1);
    expect(disconnectGoogleRequest).toHaveBeenCalledWith('synthetic-password', expect.objectContaining({
      headers: { Authorization: 'Bearer token-a' },
    }));
    await act(async () => finish({ data: { linked: false } }));
    expect(screen.getByText('Google account disconnected.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Disconnect Google' })).not.toBeInTheDocument();
  });

  it('keeps the linked state if password verification fails and clears the input', async () => {
    disconnectGoogleRequest.mockRejectedValue(new Error('Confirm your current password.'));
    render(<GoogleAccount accountId="account-a" />);
    const button = await screen.findByRole('button', { name: 'Disconnect Google' });
    const input = screen.getByLabelText('Confirm your Virexo password');
    fireEvent.change(input, { target: { value: 'wrong' } });
    fireEvent.click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent('Confirm your current password.');
    expect(input).toHaveValue('');
    expect(button).toBeDisabled();
  });

  it('does not publish a stale disconnection result after the account changes', async () => {
    let finish;
    disconnectGoogleRequest.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    render(<GoogleAccount accountId="account-a" />);
    fireEvent.change(await screen.findByLabelText('Confirm your Virexo password'), { target: { value: 'synthetic' } });
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect Google' }));
    await waitFor(() => expect(disconnectGoogleRequest).toHaveBeenCalledTimes(1));
    await act(async () => {
      useAuthStore.getState().setAuth({ id: 'account-b' }, 'token-b');
      finish({ data: { linked: false } });
    });
    expect(screen.queryByText('Google account disconnected.')).not.toBeInTheDocument();
  });

  it('never assumes the account is unlinked when the server status is invalid', async () => {
    getGoogleLinkRequest.mockResolvedValue({ data: {} });
    listAuthMethodsRequest.mockResolvedValue({ data: { google: true } });
    render(<GoogleAccount accountId="account-a" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not check your Google account');
    expect(screen.queryByRole('button', { name: 'Start linking Google' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Disconnect Google' })).not.toBeInTheDocument();
    getGoogleLinkRequest.mockResolvedValue({ data: { linked: true } });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: 'Disconnect Google' })).toBeDisabled();
  });

});
