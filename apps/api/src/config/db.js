import prisma from './prisma.js';

export async function connectDB() {
  await prisma.$connect();
  await prisma.$queryRaw`SELECT 1`;
  return prisma;
}

export async function disconnectDB() {
  await prisma.$disconnect();
}

export async function isDBConnected() {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return true;
  } catch {
    return false;
  }
}
