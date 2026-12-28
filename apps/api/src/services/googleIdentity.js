import { OAuth2Client } from 'google-auth-library';
import { BadRequestError, UnauthorizedError } from '../utils/errors.js';

const validClientId = /^\d{1,30}-[a-z0-9_-]{8,128}\.apps\.googleusercontent\.com$/i;
const noncePattern = /^[a-z0-9_-]{43}$/i;
const credentialPattern = /^[a-z0-9_-]+\.[a-z0-9_-]+\.[a-z0-9_-]+$/i;

function invalidCredential() {
  return new UnauthorizedError('Google sign-in could not be verified.', 'GOOGLE_IDENTITY_INVALID');
}

export function createGoogleIdentityVerifier({ audience, client = new OAuth2Client() }) {
  if (typeof audience !== 'string' || !validClientId.test(audience)) {
    throw new TypeError('Google sign-in requires a Google OAuth client ID.');
  }
  return async function verifyGoogleIdentity(credential, expectedNonce) {
    if (typeof credential !== 'string' || credential.length > 8192 || !credentialPattern.test(credential)
      || typeof expectedNonce !== 'string' || !noncePattern.test(expectedNonce)) {
      throw new BadRequestError('Google sign-in data is invalid.', 'INVALID_GOOGLE_CREDENTIAL');
    }

    let claims;
    try {
      const ticket = await client.verifyIdToken({ idToken: credential, audience });
      claims = ticket.getPayload();
    } catch {
      throw invalidCredential();
    }
    if (!claims || claims.nonce !== expectedNonce || typeof claims.sub !== 'string'
      || !/^[!-~]{1,255}$/.test(claims.sub)) throw invalidCredential();
    return { subject: claims.sub };
  };
}
