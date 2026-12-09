import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

// Password Hashing
export async function hashPassword(password) {
  const salt = await bcrypt.genSalt(12);
  return bcrypt.hash(password, salt);
}

export async function comparePassword(password, passwordHash) {
  return bcrypt.compare(password, passwordHash);
}

// SHA-256 Refresh Token Hashing for DB Storage
export function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

// JWT Token Generation
export function generateAccessToken(user, familyId) {
  const payload = {
    userId: user.id,
    username: user.username,
    email: user.email,
    role: user.role,
    ...(familyId ? { familyId } : {}),
  };
  return jwt.sign(payload, env.JWT_ACCESS_SECRET, { expiresIn: '15m' });
}

export function generateRefreshToken(user, familyId, rememberMe = true, expires) {
  const exp = expires ?? Math.floor(Date.now() / 1000) + (rememberMe ? 7 : 1) * 86400;
  return {
    token: jwt.sign({ userId: user.id, familyId, rememberMe, jti: crypto.randomUUID(), exp }, env.JWT_REFRESH_SECRET),
    expiresAt: new Date(exp * 1000),
    expiresInDays: rememberMe ? 7 : 1,
  };
}

// JWT Token Verification
export function verifyAccessToken(token) {
  try {
    return jwt.verify(token, env.JWT_ACCESS_SECRET, { algorithms: ['HS256'] });
  } catch {
    return null;
  }
}

export function verifyRefreshToken(token) {
  try {
    const claims = jwt.verify(token, env.JWT_REFRESH_SECRET, { algorithms: ['HS256'] });
    return claims && typeof claims.userId === 'string' && typeof claims.familyId === 'string'
      && Number.isInteger(claims.exp) ? claims : null;
  } catch {
    return null;
  }
}
