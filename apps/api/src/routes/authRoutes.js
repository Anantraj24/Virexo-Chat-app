import express from 'express';
import { env } from '../config/env.js';
import {
  beginGoogleLink, beginGoogleLogin, finishGoogleLink, finishGoogleLogin, requireGoogleSignIn, disconnectGoogle, getGoogleLinkStatus,
  requireGoogleAndroidSignIn, beginGoogleAndroidLogin, finishGoogleAndroidLogin, beginGoogleAndroidLink, finishGoogleAndroidLink,
} from '../controllers/googleController.js';
import {
  signup,
  login,
  getAuthMethods,
  requireEmailLogin,
  requestEmailLoginCode,
  completeEmailLogin,
  refresh,
  logout,
  logoutAll,
  closeAccount,
  getLoginSessions,
  revokeLoginSession,
  getMe,
  verifyEmail,
  resendVerification,
  forgotPassword,
  resetPassword,
} from '../controllers/authController.js';
import {
  signupRules,
  loginRules,
  requestEmailLoginRules,
  completeEmailLoginRules,
  verifyEmailRules,
  forgotPasswordRules,
  resetPasswordRules,
} from '../middleware/validators.js';
import { apiLimiter, authLimiter } from '../middleware/rateLimiter.js';
import { authenticate } from '../middleware/auth.js';

const router = express.Router();

router.get('/methods', apiLimiter, getAuthMethods);
router.post('/signup', authLimiter, signupRules, signup);
router.post('/login', authLimiter, loginRules, login);
router.post('/google/login/challenge', requireGoogleSignIn, authLimiter, beginGoogleLogin);
router.post('/google/login/complete', requireGoogleSignIn, authLimiter, finishGoogleLogin);
router.post('/google/link/challenge', requireGoogleSignIn, authLimiter, authenticate, beginGoogleLink);
router.post('/google/link/complete', requireGoogleSignIn, authLimiter, authenticate, finishGoogleLink);
router.post('/google/android/login/challenge', requireGoogleAndroidSignIn, authLimiter, beginGoogleAndroidLogin);
router.post('/google/android/login/complete', requireGoogleAndroidSignIn, authLimiter, finishGoogleAndroidLogin);
router.post('/google/android/link/challenge', requireGoogleAndroidSignIn, authLimiter, authenticate, beginGoogleAndroidLink);
router.post('/google/android/link/complete', requireGoogleAndroidSignIn, authLimiter, authenticate, finishGoogleAndroidLink);
router.get('/google/link', apiLimiter, authenticate, getGoogleLinkStatus);
router.delete('/google/link', authLimiter, authenticate, disconnectGoogle);
router.post('/email-code/request', requireEmailLogin, authLimiter, requestEmailLoginRules, requestEmailLoginCode);
router.post('/email-code/verify', requireEmailLogin, authLimiter, completeEmailLoginRules, completeEmailLogin);
router.post('/refresh', authLimiter, refresh);
router.post('/logout', logout);
router.post('/logout-all', authenticate, logoutAll);
router.post('/close-account', (req, res, next) => {
  if (env.ACCOUNT_CLOSURE_ENABLED) return next();
  res.setHeader('Cache-Control', 'no-store');
  return res.status(404).json({ success: false, message: 'Not found.' });
}, authLimiter, authenticate, closeAccount);
router.get('/me', authenticate, getMe);
router.get('/sessions', apiLimiter, authenticate, getLoginSessions);
router.delete('/sessions/:id', apiLimiter, authenticate, revokeLoginSession);

// Email verification & password recovery
router.post('/verify-email', authLimiter, verifyEmailRules, verifyEmail);
router.post('/resend-verification', authLimiter, authenticate, resendVerification);
router.post('/forgot-password', authLimiter, forgotPasswordRules, forgotPassword);
router.post('/reset-password', authLimiter, resetPasswordRules, resetPassword);

export default router;
