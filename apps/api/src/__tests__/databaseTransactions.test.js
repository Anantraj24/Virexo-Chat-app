import { afterAll, describe, expect, it } from 'vitest';
import prisma from '../config/prisma.js';
import { env } from '../config/env.js';
import { assertDisposableDatabase } from './disposableDatabase.js';

afterAll(() => prisma.$disconnect());

describe('PostgreSQL transaction boundary', () => {
  it('rolls back both the conversation and membership when a write fails', async () => {
    assertDisposableDatabase({ nodeEnv: env.NODE_ENV, databaseUrl: env.DATABASE_URL });

    const user = await prisma.user.create({
      data: {
        username: 'rollback_fixture',
        email: 'rollback_fixture@example.test',
        passwordHash: 'unused fixture',
      },
    });

    const abort = new Error('Synthetic transaction abort');
    let provisionalId;
    try {
      await expect(prisma.$transaction(async (tx) => {
        const conversation = await tx.conversation.create({
          data: { type: 'group', name: 'Rollback fixture' },
        });
        provisionalId = conversation.id;
        await tx.conversationMember.create({
          data: { conversationId: provisionalId, userId: user.id, role: 'owner' },
        });
        throw abort;
      })).rejects.toBe(abort);

      expect(provisionalId).toBeTruthy();
      expect(await prisma.conversation.count({ where: { id: provisionalId } })).toBe(0);
      expect(await prisma.conversationMember.count({ where: { userId: user.id } })).toBe(0);
      expect(await prisma.user.count({ where: { id: user.id } })).toBe(1);
    } finally {
      await prisma.user.delete({ where: { id: user.id } });
    }
  });
});
