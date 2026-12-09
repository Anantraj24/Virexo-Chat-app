import crypto from 'node:crypto';
import prisma from '../config/prisma.js';
import {
  hashPassword,
  comparePassword,
  hashToken,
  generateAccessToken,
  generateRefreshToken,
  verifyRefreshToken,
} from '../utils/token.js';
import { AppError, BadRequestError, ForbiddenError, UnauthorizedError } from '../utils/errors.js';
import { createApiResponse } from '@virexo/shared';
import { env } from '../config/env.js';
import { sendVerificationEmail, sendPasswordResetEmail } from '../services/emailService.js';
import { getIO } from '../socket/socketServer.js';

// Constants
const VERIFICATION_TOKEN_EXPIRY_HOURS = 24;
const RESET_TOKEN_EXPIRY_MINUTES = 60;
const RESEND_COOLDOWN_SECONDS = 60;
// Public constant used only to give nonexistent accounts the same bcrypt work.
const UNUSED_PASSWORD_HASH = '$2a$12$QTHMHXzarfz0GAGJb93WlO1wJAHAgK1Sjb2OrTfPhztWIg4yGcEk2';

// Helper to generate a cryptographically secure hex token
function generateSecureToken() {
  return crypto.randomBytes(32).toString('hex');
}

// Same-site is the default; cross-site cookies require an explicit deployment opt-in.
const refreshCookieOptions = () => ({
  httpOnly: true,
  secure: env.isProduction,
  sameSite: env.isProduction && process.env.VIREXO_CROSS_SITE_COOKIE === '1' ? 'none' : 'lax',
  path: '/api/v1/auth',
});

function setRefreshTokenCookie(res, token, expiresAt, rememberMe) {
  res.cookie('refreshToken', token, {
    ...refreshCookieOptions(),
    ...(rememberMe ? { maxAge: Math.max(1, expiresAt.getTime() - Date.now()) } : {}),
  });
}

function clearRefreshTokenCookie(res) {
  res.clearCookie('refreshToken', refreshCookieOptions());
}

function disconnectSockets(room) {
  // The API can be exercised without the socket server, and DB revocation is authoritative.
  try { getIO().in(room).disconnectSockets(true); } catch { /* uninitialized in HTTP tests */ }
}

function publicProfile(user) {
  const {
    passwordHash, emailVerificationToken, emailVerificationExpires, lastVerificationSentAt,
    passwordResetToken, passwordResetExpires, ...profile
  } = user;
  return profile;
}

async function startSession(db, user, rememberMe) {
  const familyId = crypto.randomUUID();
  const { token, expiresAt } = generateRefreshToken(user, familyId, rememberMe);
  await db.refreshToken.create({
    data: { userId: user.id, hash: hashToken(token), familyId, expiresAt },
  });
  return { token, expiresAt, familyId };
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
    const { user, session } = await prisma.$transaction(async (db) => {
      const createdUser = await db.user.create({
        data: {
          username: username.toLowerCase(),
          email: email.toLowerCase(),
          passwordHash,
          isEmailVerified: false,
          emailVerificationToken: hashedVerificationToken,
          emailVerificationExpires: new Date(Date.now() + VERIFICATION_TOKEN_EXPIRY_HOURS * 60 * 60 * 1000),
          lastVerificationSentAt: new Date(),
        },
      });

      return { user: createdUser, session: await startSession(db, createdUser, false) };
    });
    void sendVerificationEmail(user.email, user.username, rawVerificationToken);

    setRefreshTokenCookie(res, session.token, session.expiresAt, false);
    const accessToken = generateAccessToken(user, session.familyId);

    res.status(201).json(
      createApiResponse(true, {
        user: publicProfile(user),
        accessToken,
      })
    );
  } catch (error) {
    if (error.code === 'P2002') {
      const target = error.meta?.target;
      const emailTaken = Array.isArray(target) && target.includes('email');
      return next(new BadRequestError(
        emailTaken ? 'An account with this email already exists' : 'This username is already taken',
        emailTaken ? 'EMAIL_TAKEN' : 'USERNAME_TAKEN'
      ));
    }
    next(error);
  }
}

// Login Controller
export async function login(req, res, next) {
  try {
    const { password, rememberMe = false } = req.body;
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
    const isMatch = await comparePassword(password, user?.passwordHash ?? UNUSED_PASSWORD_HASH);
    if (!user || !isMatch) {
      throw new UnauthorizedError('Invalid username/email or password', 'INVALID_CREDENTIALS');
    }

    if (user.accountStatus !== 'active') {
      throw new ForbiddenError('This account is not active', 'ACCOUNT_SUSPENDED');
    }

    const session = await prisma.$transaction(async (db) => {
      await db.refreshToken.deleteMany({ where: { userId: user.id, expiresAt: { lte: new Date() } } });
      const expiredSessions = await db.refreshToken.findMany({
        where: { userId: user.id },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: 9, select: { id: true },
      });
      if (expiredSessions.length) {
        await db.refreshToken.deleteMany({ where: { id: { in: expiredSessions.map(({ id }) => id) } } });
      }
      return startSession(db, user, rememberMe);
    });
    setRefreshTokenCookie(res, session.token, session.expiresAt, rememberMe);
    const accessToken = generateAccessToken(user, session.familyId);

    res.status(200).json(
      createApiResponse(true, {
        user: publicProfile(user),
        accessToken,
      })
    );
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
    if (!decoded) {
      clearRefreshTokenCookie(res);
      throw new UnauthorizedError('Refresh token invalid or expired', 'INVALID_REFRESH_TOKEN');
    }

    const user = await prisma.user.findUnique({ where: { id: decoded.userId } });
    if (!user || user.accountStatus !== 'active') {
      clearRefreshTokenCookie(res);
      throw new UnauthorizedError('User session not found', 'USER_NOT_FOUND');
    }

    const rememberMe = decoded.rememberMe !== false;
    const { token, expiresAt } = generateRefreshToken(user, decoded.familyId, rememberMe, decoded.exp);
    const now = new Date();
    const family = { userId: user.id, familyId: decoded.familyId };
    const consumed = await prisma.$transaction(async (db) => {
      const result = await db.refreshToken.updateMany({
        where: { ...family, hash: hashToken(rawRefreshToken), expiresAt: { gt: now } },
        data: { hash: hashToken(token), expiresAt },
      });
      if (result.count === 1) return true;
      // Clear the affected session only. Other devices stay signed in.
      await db.refreshToken.deleteMany({ where: family });
      return false;
    });
    if (!consumed) {
      disconnectSockets(`session:${decoded.familyId}`);
      clearRefreshTokenCookie(res);
      throw new UnauthorizedError('This session is no longer valid. Please sign in again.', 'TOKEN_REUSE_DETECTED');
    }

    setRefreshTokenCookie(res, token, expiresAt, rememberMe);
    res.status(200).json(createApiResponse(true, {
      user: publicProfile(user),
      accessToken: generateAccessToken(user, decoded.familyId),
    }));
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

      if (decoded?.userId) {
        await prisma.refreshToken.deleteMany({
          where: {
            userId: decoded.userId,
            familyId: decoded.familyId
          }
        });
        disconnectSockets(`session:${decoded.familyId}`);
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
    const userId = req.user.id;
    await prisma.refreshToken.deleteMany({
      where: { userId }
    });
    disconnectSockets(`user:${userId}`);

    clearRefreshTokenCookie(res);
    res.status(200).json(createApiResponse(true, { message: 'Logged out of all active sessions' }));
  } catch (error) {
    next(error);
  }
}

// Get Current User Profile Controller
export async function getMe(req, res) {
  res.status(200).json(createApiResponse(true, { user: publicProfile(req.user) }));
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
    const userId = req.user.id;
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
      await prisma.user.updateMany({
        where: { id: user.id, emailVerificationToken: hashedToken },
        data: { emailVerificationToken: null, emailVerificationExpires: null, lastVerificationSentAt: null },
      });
      throw new AppError('Could not send a verification email. Please try again later.', 503, 'EMAIL_UNAVAILABLE');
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
  try {
    const { email } = req.body;

    // Always return success to prevent user enumeration
    const successResponse = createApiResponse(true, {
      message: 'If an account with that email exists, a password reset link has been sent',
    });

    const user = await prisma.user.findUnique({ where: { email: email.toLowerCase() } });
    if (!user) {
      return res.status(200).json(successResponse);
    }

    const rawToken = generateSecureToken();
    const hashedToken = hashToken(rawToken);

    await prisma.user.update({
      where: { id: user.id },
      data: {
        passwordResetToken: hashedToken,
        passwordResetExpires: new Date(Date.now() + RESET_TOKEN_EXPIRY_MINUTES * 60 * 1000),
      }
    });

    await sendPasswordResetEmail(user.email, user.username, rawToken);

    res.status(200).json(successResponse);
  } catch (error) {
    next(error);
  }
}

// Reset Password Controller
export async function resetPassword(req, res, next) {
  try {
    const { token, password } = req.body;
    const hashedToken = hashToken(token);

    const user = await prisma.user.findFirst({
      where: {
        passwordResetToken: hashedToken,
        passwordResetExpires: { gt: new Date() },
      }
    });

    if (!user) {
      throw new BadRequestError('Reset token is invalid or has expired', 'INVALID_RESET_TOKEN');
    }

    // Update password and clear reset token
    const passwordHash = await hashPassword(password);

    const reset = await prisma.$transaction(async (db) => {
      const updated = await db.user.updateMany({
        where: { id: user.id, passwordResetToken: hashedToken, passwordResetExpires: { gt: new Date() } },
        data: { passwordHash, passwordResetToken: null, passwordResetExpires: null },
      });
      if (!updated.count) return false;
      await db.refreshToken.deleteMany({ where: { userId: user.id } });
      return true;
    });
    if (!reset) {
      throw new BadRequestError('Reset token is invalid or has expired', 'INVALID_RESET_TOKEN');
    }
    disconnectSockets(`user:${user.id}`);

    res.status(200).json(
      createApiResponse(true, { message: 'Password reset successfully. Please log in with your new password.' })
    );
  } catch (error) {
    next(error);
  }
}
