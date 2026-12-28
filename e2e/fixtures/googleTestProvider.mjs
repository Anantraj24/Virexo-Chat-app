import { registerHooks } from 'node:module';
import process from 'node:process';
import { URL } from 'node:url';

const database = new URL(process.env.DATABASE_URL ?? 'invalid://denied');
if (process.env.NODE_ENV !== 'test' || !['postgresql:', 'postgres:'].includes(database.protocol)
  || database.hostname !== '127.0.0.1' || database.pathname !== '/virexo_test') {
  throw new Error('The Google fixture requires a disposable test database on IPv4 loopback.');
}

const stub = 'data:text/javascript,' + encodeURIComponent(`
  export function createGoogleIdentityVerifier() {
    return async (credential, nonce) => {
      if (credential !== 'virexo-test-only.' + nonce) throw new Error('Invalid fixture Google credential');
      return { subject: 'virexo-browser-fixture-subject' };
    };
  }
`);

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '../services/googleIdentity.js' && context.parentURL?.endsWith('/controllers/googleController.js')) {
      return { url: stub, shortCircuit: true };
    }
    return next(specifier, context);
  },
});
