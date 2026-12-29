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
  body('password').isString().bail()
    .isLength({ min: 8 })
    .withMessage('Password must be at least 8 characters long')
    .matches(/\d/)
    .withMessage('Password must contain at least one number'),
  handleValidationErrors,
];

export const loginRules = [
  body().custom((value, { req }) => {
    const id = req.body?.identifier || req.body?.email || req.body?.username;
    if (!id || typeof id !== 'string' || !id.trim()) {
      throw new Error('Username or email is required');
    }
    req.body.identifier = id.trim();
    return true;
  }),
  body('password')
    .notEmpty()
    .withMessage('Password is required'),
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
  body('email').isString().bail()
    .trim()
    .toLowerCase()
    .isEmail()
    .withMessage('Must be a valid email address'),
  handleValidationErrors,
];

export const resetPasswordRules = [
  body('token').isString().bail()
    .trim()
    .notEmpty()
    .withMessage('Reset token is required')
    .isLength({ max: 128 })
    .withMessage('Token format is invalid'),
  body('password').isString().bail()
    .isLength({ min: 8 })
    .withMessage('Password must be at least 8 characters long')
    .matches(/\d/)
    .withMessage('Password must contain at least one number'),
  handleValidationErrors,
];


const emailLoginField = () => body('email').isString().bail().trim().isEmail().bail().toLowerCase();

export const requestEmailLoginRules = [emailLoginField(), handleValidationErrors];
export const completeEmailLoginRules = [
  emailLoginField(),
  body('code').isString().bail().isLength({ min: 6, max: 6 }).matches(/^[0-9]{6}$/),
  handleValidationErrors,
];
