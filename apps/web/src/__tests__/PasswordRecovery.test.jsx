import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ForgotPasswordPage } from '../pages/ForgotPasswordPage';
import { ResetPasswordPage } from '../pages/ResetPasswordPage';
import { forgotPasswordRequest, resetPasswordRequest } from '../api/authApi';

vi.mock('../api/authApi', () => ({ forgotPasswordRequest: vi.fn(), resetPasswordRequest: vi.fn() }));
beforeEach(() => vi.resetAllMocks());

describe('Password recovery screens', () => {
  it('does not pretend to send an email when the request fails and permits retry', async () => {
    forgotPasswordRequest.mockRejectedValueOnce({ status: 503 }).mockResolvedValue({ success: true });
    render(<MemoryRouter><ForgotPasswordPage /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText('Email Address'), { target: { value: 'synthetic@example.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send Reset Link' }));
    expect(await screen.findByText('Could not request a reset link. Please try again.')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Send Reset Link' }));
    expect(await screen.findByText(/If the account is eligible, check the inbox/)).toBeVisible();
    expect(forgotPasswordRequest).toHaveBeenCalledTimes(2);
  });

  it('shows throttling rather than a sent confirmation', async () => {
    forgotPasswordRequest.mockRejectedValue({ status: 429 });
    render(<MemoryRouter><ForgotPasswordPage /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText('Email Address'), { target: { value: 'synthetic@example.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send Reset Link' }));
    expect(await screen.findByText('Too many requests. Please try again later.')).toBeVisible();
  });

  it('validates password confirmation and shows a real server rejection before successful retry', async () => {
    resetPasswordRequest.mockRejectedValueOnce(new Error('Reset token is invalid or has expired')).mockResolvedValue({ success: true });
    render(<MemoryRouter initialEntries={['/reset-password?token=synthetic']}><ResetPasswordPage /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText('New Password', { exact: true }), { target: { value: 'NewPassword123!' } });
    fireEvent.change(screen.getByLabelText('Confirm New Password'), { target: { value: 'DifferentPassword123!' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reset Password' }));
    expect(await screen.findByText('Passwords do not match')).toBeVisible();
    expect(resetPasswordRequest).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Confirm New Password'), { target: { value: 'NewPassword123!' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reset Password' }));
    expect(await screen.findByText('Reset token is invalid or has expired')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Reset Password' }));
    expect(await screen.findByText('Password Reset Complete')).toBeVisible();
    expect(resetPasswordRequest).toHaveBeenLastCalledWith({ token: 'synthetic', password: 'NewPassword123!' });
  });
});
