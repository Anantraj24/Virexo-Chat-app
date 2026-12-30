import crypto from 'node:crypto';
import prisma from '../config/prisma.js';
import { googleSignInAvailable, googleAndroidSignInAvailable } from './googleController.js';
import {
  hashPassword,
  comparePassword,
  hashToken,
  generateAccessToken,
  generateRefreshToken,
  verifyRefreshToken,
} from '../utils/token.js';
import { BadRequestError, NotFoundError, UnauthorizedError } from '../utils/errors.js';
import { createApiErrorResponse, createApiResponse } from '@virexo/shared';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';
import { deliverEmailLoginCode, emailLoginAvailable, issueEmailLoginCode, verifyEmailLoginCode } from '../services/emailLoginService.js';
import { closeOwnAccount } from '../services/accountClosure.js';
import { disconnectRevokedSession } from '../socket/socketServer.js';
import { sendVerificationEmail } from '../services/emailService.js';
import { issuePasswordReset, deliverPasswordReset } from '../services/passwordRecoveryService.js';
import { createAuthenticatedRefreshSession, listRefreshSessions, rotateRefreshSession, revokeRefreshSessions, updatePasswordAndRevokeSessions } from '../services/refreshSessionService.js';

// Constants
const VERIFICATION_TOKEN_EXPIRY_HOURS = 24;
const DAY_MS = 24 * 60 * 60 * 1000;
const RESEND_COOLDOWN_SECONDS = 60;

// Helper to generate a cryptographically secure hex token
function generateSecureToken() {
  return crypto.randomBytes(32).toString('hex');
}

// Helper to set HttpOnly refresh token cookie
function setRefreshTokenCookie(res, token, maxAgeMs) {
  res.cookie('refreshToken', token, {
    httpOnly: true,
    secure: env.isProduction,
    sameSite: env.isProduction ? 'none' : 'lax', // Support cross-origin Vercel/Render deployment
    maxAge: maxAgeMs,
    path: '/api/v1/auth',
  });
}

// Helper to clear refresh token cookie
function clearRefreshTokenCookie(res) {
  res.clearCookie('refreshToken', {
    httpOnly: true,
    secure: env.isProduction,
    sameSite: env.isProduction ? 'none' : 'lax',
    path: '/api/v1/auth',
  });
}

// Signup Controller
export async function signup(req, res, next) {
  try {
    const { username, email, password } = req.body;

    const existingUser = await prisma.user.findFirst({
      where: {
        OR: [
          { email: email.toLowerCase() },
          { username: username.toLowerCase() }
        ]
      }
    });

    if (existingUser) {
      if (existingUser.email === email.toLowerCase()) {
        throw new BadRequestError('An account with this email already exists', 'EMAIL_TAKEN');
      }
      throw new BadRequestError('This username is already taken', 'USERNAME_TAKEN');
    }

    const passwordHash = await hashPassword(password);

    // Generate email verification token
    const rawVerificationToken = generateSecureToken();
    const hashedVerificationToken = hashToken(rawVerificationToken);
    const familyId = crypto.randomUUID();
    
    // We need to create the user and their first refresh token in a transaction
    // Or sequentially, since we need user ID for the token
    const user = await prisma.user.create({
      data: {
        username: username.toLowerCase(),
        email: email.toLowerCase(),
        passwordHash,
        isEmailVerified: false,
        emailVerificationToken: hashedVerificationToken,
        emailVerificationExpires: new Date(Date.now() + VERIFICATION_TOKEN_EXPIRY_HOURS * 60 * 60 * 1000),
        lastVerificationSentAt: new Date(),
      }
    });

    const { token: refreshToken, expiresInDays } = generateRefreshToken(user, familyId, true);
    const hashedRefresh = hashToken(refreshToken);

    await prisma.refreshToken.create({
      data: {
        userId: user.id,
        hash: hashedRefresh,
        familyId,
        expiresAt: new Date(Date.now() + expiresInDays * DAY_MS),
      }
    });

    // Fire-and-forget: send verification email (signup succeeds even if email fails)
    sendVerificationEmail(user.email, user.username, rawVerificationToken);

    setRefreshTokenCookie(res, refreshToken, expiresInDays * DAY_MS);
    const accessToken = generateAccessToken(user, familyId);

    const safeUser = { ...user };
    delete safeUser.passwordHash;
    delete safeUser.emailVerificationToken;
    delete safeUser.emailVerificationExpires;
    delete safeUser.passwordResetToken;

    res.status(201).json(
      createApiResponse(true, {
        user: safeUser,
        accessToken,
      })
    );
  } catch (error) {
    next(error);
  }
}

// Login Controller
export async function login(req, res, next) {
  try {
    const { password, rememberMe = true } = req.body;
    const rawId = req.body.identifier || req.body.email || req.body.username || '';
    const identifier = rawId.trim();

    const user = await prisma.user.findFirst({
      where: {
        OR: [
          { email: identifier.toLowerCase() },
          { username: identifier.toLowerCase() },
        ],
      },
    });
    if (!user) {
      throw new UnauthorizedError('Invalid username/email or password', 'INVALID_CREDENTIALS');
    }

    const isMatch = await comparePassword(password, user.passwordHash);
    if (!isMatch) {
      throw new UnauthorizedError('Invalid username/email or password', 'INVALID_CREDENTIALS');
    }

    const familyId = crypto.randomUUID();
    const { token: refreshToken, expiresInDays } = generateRefreshToken(user, familyId, rememberMe);
    const created = await createAuthenticatedRefreshSession(user.id, user.passwordHash, {
      token: refreshToken,
      familyId,
      expiresAt: new Date(Date.now() + expiresInDays * DAY_MS),
    });
    if (!created) throw new UnauthorizedError('Invalid username/email or password', 'INVALID_CREDENTIALS');

    setRefreshTokenCookie(res, refreshToken, expiresInDays * DAY_MS);
    const accessToken = generateAccessToken(user, familyId);

    const safeUser = { ...user };
    delete safeUser.passwordHash;
    delete safeUser.emailVerificationToken;
    delete safeUser.passwordResetToken;

    res.status(200).json(
      createApiResponse(true, {
        user: safeUser,
        accessToken,
      })
    );
  } catch (error) {
    next(error);
  }
}

export async function closeAccount(req, res, next) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const { confirmation, password } = req.body ?? {};
    if (confirmation !== 'CLOSE ACCOUNT' || typeof password !== 'string' || !password || password.length > 128 ||
        Object.keys(req.body).length !== 2) {
      throw new BadRequestError('Enter CLOSE ACCOUNT and your current password.', 'ACCOUNT_CLOSURE_CONFIRMATION');
    }
    await closeOwnAccount({ userId: req.user.id, familyId: req.sessionFamilyId, password });
    clearRefreshTokenCookie(res);
    disconnectRevokedSession(req.user.id);
    res.status(204).end();
  } catch (error) { next(error); }
}

export function getAuthMethods(_req, res) {
  res.setHeader('Cache-Control', 'no-store');
  return res.json(createApiResponse(true, { emailCode: emailLoginAvailable(), ...(env.ACCOUNT_CLOSURE_ENABLED && { accountClosure: true }), ...(googleSignInAvailable() && { google: true }), ...(googleAndroidSignInAvailable() && { googleAndroid: true }) }));
}

export function requireEmailLogin(req, res, next) {
  res.setHeader('Cache-Control', 'no-store');
  if (emailLoginAvailable()) return next();
  return res.status(503).json(createApiErrorResponse({
    code: 'EMAIL_LOGIN_UNAVAILABLE',
    message: 'Email-code sign-in is unavailable. You can still sign in with your password.',
    requestId: req.id,
  }));
}

export async function requestEmailLoginCode(req, res, next) {
  try {
    const delivery = await issueEmailLoginCode(req.body.email);
    res.status(202).json(createApiResponse(true, {
      message: 'If this account supports email-code sign-in, a code will be sent.',
    }));
    if (delivery) {
      void deliverEmailLoginCode(delivery).catch(() => {
        logger.warn('Email login code delivery failed');
      });
    }
  } catch (error) {
    next(error);
  }
}

export async function completeEmailLogin(req, res, next) {
  try {
    const session = await verifyEmailLoginCode(req.body.email, req.body.code);
    if (!session) throw new UnauthorizedError('Sign-in code is invalid or expired', 'INVALID_EMAIL_CODE');
    setRefreshTokenCookie(res, session.token, Math.max(0, session.expiresAt.getTime() - Date.now()));
    const { id, username, email, avatarUrl, displayName, role } = session.user;
    res.status(200).json(createApiResponse(true, {
      user: { id, username, email, avatarUrl, displayName, role },
      accessToken: generateAccessToken(session.user, session.familyId),
    }));
  } catch (error) {
    next(error);
  }
}

// Refresh Token Controller (with Rotation & Reuse Detection)
export async function refresh(req, res, next) {
  try {
    const rawRefreshToken = req.cookies?.refreshToken;
    if (!rawRefreshToken) {
      throw new UnauthorizedError('Refresh token missing', 'NO_REFRESH_TOKEN');
    }

    const decoded = verifyRefreshToken(rawRefreshToken);
    if (!decoded || typeof decoded.userId !== 'string' || !decoded.userId ||
        typeof decoded.familyId !== 'string' || !decoded.familyId || !Number.isSafeInteger(decoded.exp)) {
      clearRefreshTokenCookie(res);
      throw new UnauthorizedError('Refresh token invalid or expired', 'INVALID_REFRESH_TOKEN');
    }

    const session = await rotateRefreshSession(decoded, rawRefreshToken);
    if (!session || session.error) {
      clearRefreshTokenCookie(res);
      if (session?.error) disconnectRevokedSession(decoded.userId, decoded.familyId);
      const code = session?.error || 'USER_NOT_FOUND';
      const message = code === 'TOKEN_REUSE_DETECTED'
        ? 'This session was revoked. Please sign in again.'
        : 'Refresh token invalid or expired';
      throw new UnauthorizedError(message, code);
    }

    setRefreshTokenCookie(res, session.token, Math.max(0, session.expiresAt.getTime() - Date.now()));
    const accessToken = generateAccessToken(session.user, decoded.familyId);

    res.status(200).json(
      createApiResponse(true, {
        accessToken,
      })
    );
  } catch (error) {
    next(error);
  }
}

// Logout Current Session Controller
export async function logout(req, res, next) {
  try {
    const rawRefreshToken = req.cookies?.refreshToken;
    if (rawRefreshToken) {
      const decoded = verifyRefreshToken(rawRefreshToken);
      if (typeof decoded?.userId === 'string' && decoded.userId &&
          typeof decoded.familyId === 'string' && decoded.familyId) {
        await revokeRefreshSessions(decoded.userId, decoded.familyId);
        disconnectRevokedSession(decoded.userId, decoded.familyId);
      }
    }

    clearRefreshTokenCookie(res);
    res.status(200).json(createApiResponse(true, { message: 'Logged out successfully' }));
  } catch (error) {
    next(error);
  }
}

// Logout All Sessions Controller
export async function logoutAll(req, res, next) {
  try {
    const userId = req.user.id || req.user.id;
    await revokeRefreshSessions(userId);
    disconnectRevokedSession(userId);

    clearRefreshTokenCookie(res);
    res.status(200).json(createApiResponse(true, { message: 'Logged out of all active sessions' }));
  } catch (error) {
    next(error);
  }
}

// The verified bearer session identifies the current login without needing a refresh cookie.
export async function getLoginSessions(req, res, next) {
  try {
    const raw = req.cookies?.refreshToken;
    const claims = raw ? verifyRefreshToken(raw) : null;
    const currentHash = claims?.userId === req.user.id ? hashToken(raw) : null;
    const sessions = await listRefreshSessions(req.user.id, currentHash, req.sessionFamilyId);

    res.setHeader('Cache-Control', 'private, no-store');
    res.status(200).json(createApiResponse(true, { sessions }));
  } catch (error) {
    next(error);
  }
}

export async function revokeLoginSession(req, res, next) {
  try {
    const id = req.params.id;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      throw new BadRequestError('Invalid login session ID', 'INVALID_SESSION_ID');
    }
    const result = await revokeRefreshSessions(req.user.id, id);
    if (!result?.count) throw new NotFoundError('Login session not found', 'SESSION_NOT_FOUND');
    disconnectRevokedSession(req.user.id, id);

    const claims = req.cookies?.refreshToken ? verifyRefreshToken(req.cookies.refreshToken) : null;
    const matchingCookie = claims?.userId === req.user.id && claims.familyId === id;
    if (matchingCookie) clearRefreshTokenCookie(res);
    const current = req.sessionFamilyId !== undefined ? req.sessionFamilyId === id : Boolean(matchingCookie);
    res.setHeader('Cache-Control', 'private, no-store');
    res.status(200).json(createApiResponse(true, { id, revoked: true, current }));
  } catch (error) {
    next(error);
  }
}

// Get Current User Profile Controller
export async function getMe(req, res) {
  // Ensure req.user doesn't have sensitive data if it's already stripped, but for safety:
  const safeUser = { ...req.user };
  delete safeUser.passwordHash;
  delete safeUser.emailVerificationToken;
  delete safeUser.passwordResetToken;
  
  res.status(200).json(createApiResponse(true, { user: safeUser }));
}

// ─── Email Verification & Password Recovery ─────────────────────────────

// Verify Email Controller
export async function verifyEmail(req, res, next) {
  try {
    const { token } = req.body;
    const hashedToken = hashToken(token);

    const user = await prisma.user.findFirst({
      where: {
        emailVerificationToken: hashedToken,
        emailVerificationExpires: { gt: new Date() },
      }
    });

    if (!user) {
      throw new BadRequestError('Verification token is invalid or has expired', 'INVALID_VERIFICATION_TOKEN');
    }

    await prisma.user.update({
      where: { id: user.id },
      data: {
        isEmailVerified: true,
        emailVerificationToken: null,
        emailVerificationExpires: null,
      }
    });

    res.status(200).json(
      createApiResponse(true, { message: 'Email verified successfully' })
    );
  } catch (error) {
    next(error);
  }
}

// Resend Verification Email Controller
export async function resendVerification(req, res, next) {
  try {
    const userId = req.user.id || req.user.id;
    const user = await prisma.user.findUnique({ where: { id: userId } });

    if (user.isEmailVerified) {
      throw new BadRequestError('Email is already verified', 'ALREADY_VERIFIED');
    }

    // Enforce cooldown
    if (user.lastVerificationSentAt) {
      const elapsed = (Date.now() - user.lastVerificationSentAt.getTime()) / 1000;
      if (elapsed < RESEND_COOLDOWN_SECONDS) {
        const remaining = Math.ceil(RESEND_COOLDOWN_SECONDS - elapsed);
        throw new BadRequestError(
          `Please wait ${remaining} seconds before requesting another verification email`,
          'RESEND_COOLDOWN'
        );
      }
    }

    const rawToken = generateSecureToken();
    const hashedToken = hashToken(rawToken);

    await prisma.user.update({
      where: { id: user.id },
      data: {
        emailVerificationToken: hashedToken,
        emailVerificationExpires: new Date(Date.now() + VERIFICATION_TOKEN_EXPIRY_HOURS * 60 * 60 * 1000),
        lastVerificationSentAt: new Date(),
      }
    });

    const delivery = await sendVerificationEmail(user.email, user.username, rawToken);
    if (!delivery?.success) {
      return res.status(503).json(createApiErrorResponse({
        code: 'VERIFICATION_EMAIL_UNAVAILABLE', message: 'Could not send the verification email. Try again later.', requestId: req.id,
      }));
    }

    res.status(200).json(
      createApiResponse(true, { message: 'Verification email sent' })
    );
  } catch (error) {
    next(error);
  }
}

// Forgot Password Controller
export async function forgotPassword(req, res, next) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const email = req.body.email.toLowerCase();
    const response = createApiResponse(true, {
      message: 'If the account is eligible, check your email for a password reset link.',
    });

    const delivery = await issuePasswordReset(email);
    // Return the same public response before calling the provider, regardless of eligibility.
    res.status(200).json(response);
    if (delivery) void deliverPasswordReset(delivery).catch(() => logger.warn('Password reset delivery cleanup failed'));
  } catch (error) {
    next(error);
  }
}

// Reset Password Controller
export async function resetPassword(req, res, next) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const { token, password } = req.body;
    const hashedToken = hashToken(token);

    const user = await prisma.user.findFirst({
      where: {
        accountStatus: 'active',
        passwordResetToken: hashedToken,
        passwordResetExpires: { gt: new Date() },
      }
    });

    if (!user) {
      throw new BadRequestError('Reset token is invalid or has expired', 'INVALID_RESET_TOKEN');
    }

    const passwordHash = await hashPassword(password);
    const updated = await updatePasswordAndRevokeSessions({ userId: user.id, resetHash: hashedToken, passwordHash });
    if (!updated) throw new BadRequestError('Reset token is invalid or has expired', 'INVALID_RESET_TOKEN');
    disconnectRevokedSession(user.id);

    res.status(200).json(
      createApiResponse(true, { message: 'Password reset successfully. Please log in with your new password.' })
    );
  } catch (error) {
    next(error);
  }
}
