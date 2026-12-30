import { createApiResponse } from '@virexo/shared';
import { env, getAllowedOrigins } from '../config/env.js';
import prisma from '../config/prisma.js';
import { BadRequestError, NotFoundError, UnauthorizedError } from '../utils/errors.js';
import { generateAccessToken } from '../utils/token.js';
import { createGoogleChallengeService } from '../services/googleChallenge.js';
import { createGoogleIdentityVerifier } from '../services/googleIdentity.js';
import { linkGoogleAccount, createGoogleLoginSession, unlinkGoogleAccount } from '../services/googleAccounts.js';

const cookie = 'virexoGoogleChallenge';
const providers = new Map();
const nativeScope = 'virexo-native:android';
let nativeProvider;
let nativeAudience;

function getGoogleProvider() {
  if (!env.GOOGLE_SIGN_IN_ENABLED || !env.GOOGLE_CLIENT_ID) return null;
  const origins = getAllowedOrigins();
  const key = JSON.stringify([env.GOOGLE_CLIENT_ID, origins]);
  if (!providers.has(key)) {
    providers.clear();
    providers.set(key, createGoogleChallengeService({
      db: prisma, allowedOrigins: origins, verifyIdentity: createGoogleIdentityVerifier({ audience: env.GOOGLE_CLIENT_ID }),
    }));
  }
  return providers.get(key);
}

function getNativeGoogleProvider() {
  if (!env.GOOGLE_ANDROID_SIGN_IN_ENABLED || !env.GOOGLE_CLIENT_ID) return null;
  if (nativeAudience !== env.GOOGLE_CLIENT_ID) {
    nativeAudience = env.GOOGLE_CLIENT_ID;
    nativeProvider = createGoogleChallengeService({
      db: prisma, allowedOrigins: [nativeScope],
      verifyIdentity: createGoogleIdentityVerifier({ audience: nativeAudience }),
    });
  }
  return nativeProvider;
}

export function googleAndroidSignInAvailable() {
  return Boolean(getNativeGoogleProvider());
}

export function requireGoogleAndroidSignIn(req, res, next) {
  ignoreCache(res);
  const service = getNativeGoogleProvider();
  if (!service) return next(new NotFoundError('Android Google sign-in is unavailable.', 'GOOGLE_ANDROID_UNAVAILABLE'));
  // Browser requests must use the separate origin-bound cookie protocol.
  if (req.get('Origin') || req.get('Sec-Fetch-Site')) {
    return next(new BadRequestError('Use the browser Google sign-in flow.', 'GOOGLE_NATIVE_BROWSER_REQUEST'));
  }
  req.googleChallengeService = service;
  next();
}

export function googleSignInAvailable() {
  return Boolean(getGoogleProvider());
}

function ignoreCache(res) {
  res.setHeader('Cache-Control', 'no-store');
}

function browserCookie(path) {
  return { httpOnly: true, secure: env.isProduction, sameSite: env.isProduction ? 'none' : 'lax', path };
}

function requireProvider(req, res, next) {
  ignoreCache(res);
  const service = getGoogleProvider();
  if (!service) return next(new NotFoundError('Google sign-in is unavailable.', 'GOOGLE_SIGN_IN_UNAVAILABLE'));
  req.googleChallengeService = service;
  next();
}

const proofOptions = () => browserCookie('/api/v1/auth/google');

function boundOperation(purpose, req, native = false) {
  return { purpose, origin: native ? nativeScope : req.get('Origin'), userId: purpose === 'link' ? req.user.id : null };
}

function challenge(purpose, native = false) {
  return async function start(req, res, next) {
    try {
      const { proof, nonce, expiresAt } = await req.googleChallengeService.issue(boundOperation(purpose, req, native));
      if (native) {
        return res.json(createApiResponse(true, { clientId: env.GOOGLE_CLIENT_ID, nonce, proof, expiresAt }));
      }
      res.cookie(cookie, proof, { ...proofOptions(), maxAge: Math.max(0, expiresAt.getTime() - Date.now()) });
      res.json(createApiResponse(true, { clientId: env.GOOGLE_CLIENT_ID, nonce }));
    } catch (error) { next(error); }
  };
}

function complete(purpose, native = false) {
  return async function finish(req, res, next) {
    try {
      const { proof, ...scope } = {
        ...boundOperation(purpose, req, native),
        proof: native ? req.body?.proof : req.cookies?.[cookie],
      };
      const identity = await req.googleChallengeService.consume({ ...scope, proof, credential: req.body?.credential });
      if (!native) res.clearCookie(cookie, proofOptions());

      if (purpose === 'link') {
        await linkGoogleAccount({ userId: req.user.id, subject: identity.subject, password: req.body?.password });
        return res.json(createApiResponse(true, { linked: true }));
      }

      const session = await createGoogleLoginSession(identity.subject);
      if (!session) throw new UnauthorizedError('Could not continue with Google.', 'GOOGLE_ACCOUNT_UNAVAILABLE');
      res.cookie('refreshToken', session.token, {
        ...browserCookie('/api/v1/auth'), maxAge: Math.max(0, session.expiresAt.getTime() - Date.now()),
      });
      res.json(createApiResponse(true, {
        user: session.user, accessToken: generateAccessToken(session.user, session.familyId),
      }));
    } catch (error) { next(error); }
  };
}

export const requireGoogleSignIn = requireProvider;
export const beginGoogleLogin = challenge('login');
export const beginGoogleLink = challenge('link');
export const finishGoogleLogin = complete('login');
export const finishGoogleLink = complete('link');
export const beginGoogleAndroidLogin = challenge('login', true);
export const finishGoogleAndroidLogin = complete('login', true);
export const beginGoogleAndroidLink = challenge('link', true);
export const finishGoogleAndroidLink = complete('link', true);

// Unlinking must remain possible even when the Google provider is disabled.
export async function disconnectGoogle(req, res, next) {
  ignoreCache(res);
  try {
    await unlinkGoogleAccount({
      userId: req.user.id, familyId: req.sessionFamilyId, password: req.body?.password,
    });
    res.clearCookie(cookie, proofOptions());
    res.json(createApiResponse(true, { linked: false }));
  } catch (error) { next(error); }
}

export async function getGoogleLinkStatus(req, res, next) {
  ignoreCache(res);
  try {
    const link = await prisma.googleIdentity.findUnique({ where: { userId: req.user.id }, select: { userId: true } });
    res.json(createApiResponse(true, { linked: Boolean(link) }));
  } catch (error) { next(error); }
}
