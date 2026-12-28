import { createHash, randomBytes } from 'node:crypto';
import { BadRequestError, UnauthorizedError } from '../utils/errors.js';

export const GOOGLE_CHALLENGE_TTL_MS = 5 * 60 * 1000;
const TOKEN = /^[a-zA-Z0-9_-]{43}$/;
const digest = (value) => createHash('sha256').update(value).digest('hex');
const newToken = () => randomBytes(32).toString('base64url');
const invalid = () => new UnauthorizedError('Google sign-in expired or could not be verified. Start again.', 'GOOGLE_CHALLENGE_INVALID');

export function createGoogleChallengeService({ db, allowedOrigins, verifyIdentity, now = () => new Date() }) {
  const origins = new Set(allowedOrigins);
  function validateOrigin(origin) {
    if (!origins.has(origin)) throw new BadRequestError('This origin cannot use Google sign-in.', 'GOOGLE_ORIGIN_NOT_ALLOWED');
  }

  function validateScope(purpose, userId) {
    return (purpose === 'login' && userId === null) || (purpose === 'link' && typeof userId === 'string' && userId.length > 0);
  }

  async function issue({ origin, purpose, userId = null }) {
    validateOrigin(origin);
    if (!validateScope(purpose, userId)) throw invalid();
    const proof = newToken();
    const nonce = newToken();
    const issuedAt = now();
    const expiresAt = new Date(issuedAt.getTime() + GOOGLE_CHALLENGE_TTL_MS);
    await db.googleIdentityChallenge.create({ data: {
      proofDigest: digest(proof), origin, purpose, userId, nonce, expiresAt,
    } });
    return { proof, nonce, expiresAt };
  }

  async function consume({ proof, origin, purpose, userId = null, credential }) {
    validateOrigin(origin);
    if (typeof proof !== 'string' || !TOKEN.test(proof) || !validateScope(purpose, userId)) throw invalid();
    const scope = { proofDigest: digest(proof), origin, purpose, userId };
    const challenge = await db.googleIdentityChallenge.findFirst({
      where: { ...scope, expiresAt: { gt: now() } }, select: { nonce: true },
    });
    if (!challenge) throw invalid();
    const identity = await verifyIdentity(credential, challenge.nonce);
    const removed = await db.googleIdentityChallenge.deleteMany({ where: { ...scope, expiresAt: { gt: now() } } });
    if (removed.count !== 1) throw invalid();
    return identity;
  }

  async function retireExpired() {
    const expired = await db.googleIdentityChallenge.findMany({
      where: { expiresAt: { lte: now() } }, take: 100,
      orderBy: [{ expiresAt: 'asc' }, { proofDigest: 'asc' }], select: { proofDigest: true },
    });
    if (!expired.length) return 0;
    const removed = await db.googleIdentityChallenge.deleteMany({
      where: { proofDigest: { in: expired.map((row) => row.proofDigest) }, expiresAt: { lte: now() } },
    });
    return removed.count;
  }

  return { issue, consume, retireExpired };
}
