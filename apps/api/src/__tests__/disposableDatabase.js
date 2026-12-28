const localHosts = new Set(['localhost', '127.0.0.1', '[::1]']);

export function assertDisposableDatabase({ nodeEnv, databaseUrl }) {
  if (nodeEnv !== 'test') throw new Error('Database cleanup is limited to NODE_ENV=test.');
  let connection;
  try {
    connection = new URL(databaseUrl);
  } catch {
    throw new Error('Database cleanup requires a local virexo_test database.');
  }
  if (!['postgresql:', 'postgres:'].includes(connection.protocol) ||
      !localHosts.has(connection.hostname) || connection.pathname !== '/virexo_test' ||
      connection.search || connection.hash) {
    throw new Error('Database cleanup requires a local virexo_test database without URL options.');
  }
}
