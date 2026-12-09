import { body, param, query } from 'express-validator';
import { handleValidationErrors } from './validators.js';

export const createMessageRules = [
  body('conversationId')
    .trim()
    .notEmpty()
    .withMessage('Conversation ID is required')
    .isString()
    .withMessage('Conversation ID must be a valid ID'),
  body('content')
    .optional()
    .isString()
    .bail()
    .trim()
    .isLength({ max: 2000 })
    .withMessage('Message content cannot exceed 2000 characters'),
  body('idempotencyKey')
    .optional()
    .trim()
    .isLength({ max: 100 })
    .withMessage('Idempotency key is too long'),
  body('replyTo')
    .optional({ values: 'null' })
    .isString()
    .withMessage('ReplyTo must be a valid ID'),
  body('attachments').optional().isArray({ max: 4 }).withMessage('You can attach up to four files per message'),
  body('attachments.*.ticket').isString().isLength({ min: 16, max: 2500 }).withMessage('Upload each attachment before sending it'),
  body().custom((value, { req }) => {
    const hasContent = typeof req.body.content === 'string' && req.body.content.trim().length > 0;
    const hasAttachments = Array.isArray(req.body.attachments) && req.body.attachments.length > 0;

    if (!hasContent && !hasAttachments) {
      throw new Error('Message must contain either text content or attachments');
    }
    return true;
  }),
  handleValidationErrors,
];

export const getMessageHistoryRules = [
  param('conversationId')
    .isString()
    .withMessage('Invalid ID'),
  query('limit')
    .optional()
    .isInt({ min: 1, max: 100 })
    .withMessage('Limit must be an integer between 1 and 100'),
  query('cursor')
    .optional()
    .custom((value) => {
      if (typeof value !== 'string' || value.length > 126) return false;
      const [time, id, extra] = value.split('|');
      return !extra && !value.endsWith('|') && Number.isFinite(Date.parse(time))
        && /^\d{4}-\d{2}-\d{2}T/.test(time) && (id === undefined || /^[a-z0-9_-]{1,100}$/i.test(id));
    })
    .withMessage('Cursor must be a valid message cursor'),
  handleValidationErrors,
];

export const getMessagesAroundRules = [
  param('conversationId')
    .isString()
    .withMessage('Invalid ID'),
  param('messageId')
    .isString()
    .withMessage('Invalid ID'),
  handleValidationErrors,
];

export const deleteMessageRules = [
  param('id')
    .isString()
    .withMessage('Invalid ID'),
  handleValidationErrors,
];

export const markReadRules = [
  param('conversationId')
    .isString()
    .withMessage('Invalid ID'),
  handleValidationErrors,
];

export const editMessageRules = [
  param('id')
    .isString()
    .withMessage('Invalid ID'),
  body('content')
    .trim()
    .notEmpty()
    .withMessage('Message content is required')
    .isLength({ max: 2000 })
    .withMessage('Message content cannot exceed 2000 characters'),
  handleValidationErrors,
];

export const deleteForEveryoneRules = [
  param('id')
    .isString()
    .withMessage('Invalid ID'),
  handleValidationErrors,
];

export const pinMessageRules = [
  param('id')
    .isString()
    .withMessage('Invalid ID'),
  handleValidationErrors,
];

export const unpinMessageRules = [
  param('id')
    .isString()
    .withMessage('Invalid ID'),
  handleValidationErrors,
];

export const addReactionRules = [
  param('id')
    .isString()
    .withMessage('Invalid ID'),
  body('emoji')
    .trim()
    .notEmpty()
    .withMessage('Emoji is required')
    .isLength({ max: 2 })
    .withMessage('Emoji must be a single character or emoji'),
  handleValidationErrors,
];

export const removeReactionRules = [
  param('id')
    .isString()
    .withMessage('Invalid ID'),
  body('emoji')
    .trim()
    .notEmpty()
    .withMessage('Emoji is required'),
  handleValidationErrors,
];

export const forwardMessageRules = [
  param('id')
    .isString()
    .withMessage('Invalid ID'),
  body('conversationId')
    .trim()
    .notEmpty()
    .withMessage('Target conversation ID is required')
    .isString()
    .withMessage('Target conversation ID must be a valid ID'),
  handleValidationErrors,
];