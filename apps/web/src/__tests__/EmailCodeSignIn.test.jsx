import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { LoginPage } from '../pages/LoginPage';
import { listAuthMethodsRequest, loginRequest, requestEmailCode, verifyEmailCode } from '../api/authApi';
import { useAuthStore } from '../store/useAuthStore';

vi.mock('../api/authApi', () => ({
  listAuthMethodsRequest: vi.fn(),
  loginRequest: vi.fn(),
  requestEmailCode: vi.fn(),
  verifyEmailCode: vi.fn(),
}));
vi.mock('../components/ui/Toast', () => ({ useToast: () => ({ addToast: vi.fn() }) }));

const reply = { data: { user: { id: 'account-id', username: 'demo' }, accessToken: 'synthetic-access' } };
function page() {
  render(<MemoryRouter initialEntries={['/login']}><Routes>
    <Route path="/login" element={<LoginPage />} />
    <Route path="/" element={<p>Inbox</p>} />
  </Routes></MemoryRouter>);
}
function type(label, value) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

describe('Email-code sign-in', () => {
  beforeEach(() => vi.resetAllMocks());
  afterEach(() => useAuthStore.getState().clearAuth());

  it('preserves password sign-in when email codes are unavailable', async () => {
    listAuthMethodsRequest.mockRejectedValue(new Error('Old API'));
    loginRequest.mockResolvedValue(reply);
    page();
    expect(screen.queryByRole('button', { name: 'Use an email code instead' })).not.toBeInTheDocument();
    type('Username or Email', 'demo');
    type('Password', 'test-password');
    fireEvent.click(screen.getByRole('button', { name: 'Sign In' }));
    expect(await screen.findByText('Inbox')).toBeInTheDocument();
    expect(loginRequest).toHaveBeenCalledWith({ identifier: 'demo', password: 'test-password', rememberMe: true });
  });

  it('handles a wrong code without losing the email and preserves the leading zero on retry', async () => {
    listAuthMethodsRequest.mockResolvedValue({ data: { emailCode: true } });
    requestEmailCode.mockResolvedValue({ data: { message: 'If this account supports email-code sign-in, a code will be sent.' } });
    verifyEmailCode.mockRejectedValueOnce({ message: 'Sign-in code is invalid or expired' }).mockResolvedValueOnce(reply);
    page();
    fireEvent.click(await screen.findByRole('button', { name: 'Use an email code instead' }));
    type('Email address', 'demo@example.test');
    fireEvent.click(screen.getByRole('button', { name: 'Send sign-in code' }));
    expect(await screen.findByText(/If this account supports email-code sign-in/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /resend in/i })).toBeDisabled();
    expect(requestEmailCode).toHaveBeenCalledWith('demo@example.test');
    type('Sign-in code', '654321');
    fireEvent.click(screen.getByRole('button', { name: 'Verify and sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('invalid or expired');
    expect(verifyEmailCode).toHaveBeenNthCalledWith(1, 'demo@example.test', '654321');
    type('Sign-in code', '012345');
    fireEvent.click(screen.getByRole('button', { name: 'Verify and sign in' }));
    expect(await screen.findByText('Inbox')).toBeInTheDocument();
    expect(verifyEmailCode).toHaveBeenNthCalledWith(2, 'demo@example.test', '012345');
    expect(useAuthStore.getState().user.username).toBe('demo');
  });

  it('keeps password sign-in available when delivery becomes unavailable', async () => {
    listAuthMethodsRequest.mockResolvedValue({ data: { emailCode: true } });
    requestEmailCode.mockRejectedValue({ message: 'Email-code sign-in is unavailable.' });
    page();
    fireEvent.click(await screen.findByRole('button', { name: 'Use an email code instead' }));
    type('Email address', 'demo@example.test');
    fireEvent.click(screen.getByRole('button', { name: 'Send sign-in code' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('unavailable');
    fireEvent.click(screen.getByRole('button', { name: 'Use password instead' }));
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
  });
});
