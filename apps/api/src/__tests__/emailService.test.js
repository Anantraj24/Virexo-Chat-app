import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { sendVerificationEmail, sendPasswordResetEmail } from '../services/emailService.js';

const original = { EMAIL_PROVIDER: env.EMAIL_PROVIDER, CLIENT_URL: env.CLIENT_URL, BREVO_API_KEY: env.BREVO_API_KEY };
beforeEach(() => {
  env.EMAIL_PROVIDER = 'console';
  env.CLIENT_URL = 'http://localhost:5173, http://127.0.0.1:5173';
  env.BREVO_API_KEY = 'synthetic-key';
});
afterEach(() => {
  Object.assign(env, original);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Account email delivery', () => {
  it('does not write private message content, recipient or tokens to the console adapter logs', async () => {
    const info = vi.spyOn(logger, 'info').mockImplementation(() => {});
    expect(await sendVerificationEmail('user@example.test', 'testuser', 'verification-secret')).toMatchObject({ success: true, provider: 'console' });
    expect(await sendPasswordResetEmail('user@example.test', 'testuser', 'reset-secret')).toMatchObject({ success: true, provider: 'console' });
    expect(info).toHaveBeenCalledTimes(2);
    const logs = JSON.stringify(info.mock.calls);
    expect(logs).not.toMatch(/user@example.test|verification-secret|reset-secret|http:/);
  });

  it('sends through the real adapter contract with bounded fetch and canonical links (isolated fetch)', async () => {
    env.EMAIL_PROVIDER = 'brevo';
    const fetchMock = vi.fn().mockResolvedValue(new Response('{"messageId":"synthetic"}', { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await sendPasswordResetEmail('user@example.test', 'testuser', 'reset-secret')).toEqual({ success: true, provider: 'brevo' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.brevo.com/v3/smtp/email');
    expect(options.method).toBe('POST');
    expect(options.signal).toBeInstanceOf(AbortSignal);
    const body = JSON.parse(options.body);
    expect(body.to).toEqual([{ email: 'user@example.test' }]);
    expect(body.textContent).toContain('http://localhost:5173/reset-password?token=reset-secret');
    expect(body.textContent).not.toContain('127.0.0.1');
  });

  it('returns a sanitized failure when the provider rejects the request', async () => {
    env.EMAIL_PROVIDER = 'brevo';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('provider echoed reset-secret and user@example.test', { status: 400 })));
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    const error = vi.spyOn(logger, 'error').mockImplementation(() => {});
    expect(await sendPasswordResetEmail('user@example.test', 'testuser', 'reset-secret')).toEqual({ success: false });
    expect(warn).toHaveBeenCalledExactlyOnceWith('Password reset email delivery failed');
    expect(error).not.toHaveBeenCalled();
  });
});
