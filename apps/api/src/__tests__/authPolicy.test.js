import { describe, expect, it, vi } from 'vitest';
import { generateAccessToken, generateRefreshToken, verifyAccessToken, verifyRefreshToken } from '../utils/token.js';
import { guardAuthOrigin } from '../middleware/auth.js';
import { getAllowedOrigins } from '../config/env.js';

const user = { id: 'local-user', username: 'alex', email: 'alex@example.com', role: 'user' };

describe('authentication policy', () => {
  it('keeps the original session expiration across ordinary rotations', () => {
    const initial = generateRefreshToken(user, 'local-family', false);
    const claims = verifyRefreshToken(initial.token);
    const rotated = generateRefreshToken(user, claims.familyId, claims.rememberMe, claims.exp);
    expect(verifyRefreshToken(rotated.token)).toMatchObject({
      userId: user.id, familyId: claims.familyId, rememberMe: false, exp: claims.exp,
    });
    expect(rotated.expiresAt).toEqual(initial.expiresAt);
    expect(rotated.token).not.toBe(initial.token);
  });

  it('associates normal access tokens with the supplying session', () => {
    expect(verifyAccessToken(generateAccessToken(user, 'local-family'))).toMatchObject({
      userId: user.id, familyId: 'local-family',
    });
  });

  it('permits a routine browser POST from the configured chat web origin', () => {
    const headers = { Origin: getAllowedOrigins()[0], 'Sec-Fetch-Site': 'same-origin' };
    const next = vi.fn();
    guardAuthOrigin({ get: (name) => headers[name] }, null, next);
    expect(next).toHaveBeenCalledOnce();
    expect(next).toHaveBeenCalledWith();
  });
});
