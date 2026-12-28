import prisma from './prisma.js';
import { env } from './env.js';

export const connectDB = async () => {
  try {
    await prisma.$connect();
    console.log(`[PostgreSQL] Connected successfully to database via Prisma`);
    return prisma;
  } catch (error) {
    console.error('[PostgreSQL] Connection error:', error.message);
    if (!env.isTest) {
      process.exit(1);
    }
    throw error;
  }
};

export const disconnectDB = async () => {
  await prisma.$disconnect();
  console.log('[PostgreSQL] Disconnected cleanly');
};

// Coalesce simultaneous probes so a stalled pool does not queue a query for every caller.
let databaseProbe;

export const isDBConnected = async () => {
  if (!databaseProbe) {
    databaseProbe = prisma.$queryRaw`SELECT 1`.then(
      () => true,
      () => false
    ).finally(() => { databaseProbe = undefined; });
  }

  let timeout;
  try {
    return await Promise.race([
      databaseProbe,
      new Promise((resolve) => { timeout = setTimeout(resolve, 2000, false); }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
};
