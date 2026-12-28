import { describe, expect, it } from 'vitest';
import { assertDisposableDatabase } from './disposableDatabase.js';

describe('destructive test cleanup guard', () => {
  it('allows an explicitly named disposable loopback database in test mode', () => {
    expect(() => assertDisposableDatabase({ nodeEnv: 'test', databaseUrl: 'postgresql://test@127.0.0.1:5432/virexo_test' })).not.toThrow();
  });
  it.each([
    ['production', 'postgresql://test@localhost/virexo_test'],
    ['test', 'postgresql://test@shared.test/virexo_test'],
    ['test', 'postgresql://test@localhost/virexo'],
    ['test', 'postgresql://test@localhost/virexo_test?host=shared.test'],
    ['test', undefined],
  ])('rejects unsafe or unknown environment %s', (nodeEnv, databaseUrl) => {
    expect(() => assertDisposableDatabase({ nodeEnv, databaseUrl })).toThrow();
  });
});
