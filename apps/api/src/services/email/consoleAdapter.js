import { logger } from '../../utils/logger.js';

/**
 * Console email adapter for local development and testing.
 * Logs email details to structured console output.
 * Do not expose sample links in shared logs.
 */
export async function sendEmail({ subject }) {
  logger.info(`[Email:Console] Sending email`, {
    subject,
  });

  // In test environment, keep output minimal
  return { success: true, provider: 'console', messageId: `console-${Date.now()}` };
}
