import { body, validationResult } from 'express-validator';
import { BadRequestError } from '../utils/errors.js';

export const handleValidationErrors = (req, res, next) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    const details = errors.array().map((err) => ({
      field: err.path || err.param,
      message: err.msg,
    }));
    return next(new BadRequestError('Validation failed for request parameters', 'INVALID_INPUT', details));
  }
  next();
};

export const signupRules = [
  body('username')
    .trim()
    .isLength({ min: 3, max: 30 })
    .withMessage('Username must be between 3 and 30 characters')
    .matches(/^[a-zA-Z0-9_]+$/)
    .withMessage('Username can only contain letters, numbers, and underscores'),
  body('email')
    .trim()
    .toLowerCase()
    .isEmail()
    .withMessage('Must be a valid email address'),
  body('password')
    .isString().bail()
    .custom((value) => Buffer.byteLength(value, 'utf8') <= 72)
    .withMessage('Password exceeds 72 UTF-8 bytes')
    .isLength({ min: 8 })
    .withMessage('Password must be at least 8 characters long')
    .matches(/\d/)
    .withMessage('Password must contain at least one number'),
  handleValidationErrors,
];

export const loginRules = [
  body().custom((value, { req }) => {
    const id = req.body?.identifier || req.body?.email || req.body?.username;
    if (!id || typeof id !== 'string' || !id.trim() || id.length > 254) {
      throw new Error('Username or email is required');
    }
    req.body.identifier = id.trim();
    return true;
  }),
  body('rememberMe').optional().isBoolean({ strict: true }).withMessage('Remember me must be true or false'),
  body('password')
    .isString().bail()
    .notEmpty()
    .withMessage('Password is required')
    .isLength({ max: 1024 }).withMessage('Password is too long'),
  handleValidationErrors,
];

export const verifyEmailRules = [
  body('token')
    .trim()
    .notEmpty()
    .withMessage('Verification token is required')
    .isLength({ max: 128 })
    .withMessage('Token format is invalid'),
  handleValidationErrors,
];

export const forgotPasswordRules = [
  body('email')
    .trim()
    .toLowerCase()
    .isEmail()
    .withMessage('Must be a valid email address'),
  handleValidationErrors,
];

export const resetPasswordRules = [
  body('token')
    .trim()
    .notEmpty()
    .withMessage('Reset token is required')
    .isLength({ max: 128 })
    .withMessage('Token format is invalid'),
  body('password')
    .isString().bail()
    .custom((value) => Buffer.byteLength(value, 'utf8') <= 72)
    .withMessage('Password exceeds 72 UTF-8 bytes')
    .isLength({ min: 8 })
    .withMessage('Password must be at least 8 characters long')
    .matches(/\d/)
    .withMessage('Password must contain at least one number'),
  handleValidationErrors,
];

