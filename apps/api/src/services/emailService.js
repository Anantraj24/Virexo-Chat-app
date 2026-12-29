import { env, getAllowedOrigins } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { verificationEmailTemplate, passwordResetEmailTemplate } from './email/templates.js';

/**
 * Provider-independent email service.
 * Selects the adapter based on EMAIL_PROVIDER env var.
 */

function getAdapter() {
  if (env.isProduction && (env.EMAIL_PROVIDER !== 'brevo' || !env.BREVO_API_KEY || !env.EMAIL_FROM_ADDRESS)) {
    throw new Error('Transactional email is not configured');
  }
  return env.EMAIL_PROVIDER === 'brevo' ? import('./email/brevoAdapter.js') : import('./email/consoleAdapter.js');
}

function accountLink(path, token) {
  // The first configured client origin is canonical, not a caller-supplied Origin or Host.
  const origin = new URL(getAllowedOrigins()[0]);
  if (!['http:', 'https:'].includes(origin.protocol) || (env.isProduction && origin.protocol !== 'https:') ||
      origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) {
    throw new Error('Account email origin is invalid');
  }
  const url = new URL(path, origin);
  url.searchParams.set('token', token);
  return url.href;
}

export async function sendVerificationEmail(to, username, token) {
  try {
    const template = verificationEmailTemplate({ username, verifyUrl: accountLink('/verify-email', token) });
    const adapter = await getAdapter();
    return await adapter.sendEmail({ to, ...template, privateDelivery: true });
  } catch {
    logger.warn('Verification email delivery failed');
    // Don't throw — signup should succeed even if email fails
    return { success: false };
  }
}

/**
 * Send a password reset email.
 * @param {string} to - Recipient email address
 * @param {string} username - Display name for personalization
 * @param {string} token - Raw reset token (included in URL, not logged)
 */
export async function sendPasswordResetEmail(to, username, token) {
  try {
    const template = passwordResetEmailTemplate({ username, resetUrl: accountLink('/reset-password', token) });
    const adapter = await getAdapter();
    return await adapter.sendEmail({ to, ...template, privateDelivery: true });
  } catch {
    logger.warn('Password reset email delivery failed');
    // Don't throw — forgot-password should always return success
    return { success: false };
  }
}
