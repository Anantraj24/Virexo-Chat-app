import { generateKeyPairSync } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { OAuth2Client } from 'google-auth-library';
import { describe, expect, it, vi } from 'vitest';
import { createGoogleIdentityVerifier } from '../services/googleIdentity.js';

const audience = '1234567-abcdefghijklmnop.apps.googleusercontent.com';
const nonce = 'a'.repeat(43);
const credential = 'synthetic.header.signature';

const sdk = (payload) => ({
  verifyIdToken: vi.fn().mockResolvedValue({ getPayload: () => payload }),
});

describe('Google ID verification boundary', () => {
  it('uses the official SDK for token verification, validates the challenge and returns only the stable subject', async () => {
    const client = sdk({ nonce, sub: 'verified-google-subject', email: 'unused@example.test', email_verified: true });
    const verify = createGoogleIdentityVerifier({ audience, client });
    expect(await verify(credential, nonce)).toEqual({ subject: 'verified-google-subject' });
    expect(client.verifyIdToken).toHaveBeenCalledExactlyOnceWith({ idToken: credential, audience });
  });

  it('rejects mismatched nonces, invalid subjects and SDK failures with a sanitized error', async () => {
    const client = sdk({ nonce: 'b'.repeat(43), sub: 'verified-google-subject' });
    const verify = createGoogleIdentityVerifier({ audience, client });
    await expect(verify(credential, nonce)).rejects.toMatchObject({ statusCode: 401, code: 'GOOGLE_IDENTITY_INVALID' });
    client.verifyIdToken.mockResolvedValueOnce({ getPayload: () => ({ nonce, sub: 'subject with spaces' }) });
    await expect(verify(credential, nonce)).rejects.toMatchObject({ statusCode: 401 });
    client.verifyIdToken.mockRejectedValueOnce(new Error('synthetic-provider-debug-detail'));
    await expect(verify(credential, nonce)).rejects.toMatchObject({
      message: 'Google sign-in could not be verified.', statusCode: 401,
    });
  });

  it('rejects malformed credentials and bad configuration before the provider is contacted', async () => {
    const client = sdk({ nonce, sub: 'synthetic' });
    expect(() => createGoogleIdentityVerifier({ audience: 'not-a-client-id', client })).toThrow(TypeError);
    const verify = createGoogleIdentityVerifier({ audience, client });
    await expect(verify('a'.repeat(8193), nonce)).rejects.toMatchObject({ statusCode: 400 });
    await expect(verify(credential, 'short-nonce')).rejects.toMatchObject({ statusCode: 400 });
    expect(client.verifyIdToken).not.toHaveBeenCalled();
  });
});

it('verifies a signed fixture through the real SDK without contacting Google', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const client = new OAuth2Client();
  const certificateFetch = vi.spyOn(client, 'getFederatedSignonCertsAsync').mockResolvedValue({
    format: 'PEM', certs: { fixture: publicKey.export({ type: 'spki', format: 'pem' }) },
  });
  const sign = (expectedAudience) => jwt.sign({ nonce }, privateKey, {
    algorithm: 'RS256', keyid: 'fixture', issuer: 'https://accounts.google.com',
    audience: expectedAudience, subject: 'synthetic-subject', expiresIn: '2m',
  });
  const verify = createGoogleIdentityVerifier({ audience, client });
  expect(await verify(sign(audience), nonce)).toEqual({ subject: 'synthetic-subject' });
  await expect(verify(sign('another-audience'), nonce)).rejects.toMatchObject({ statusCode: 401 });
  expect(certificateFetch).toHaveBeenCalledTimes(2);
});
