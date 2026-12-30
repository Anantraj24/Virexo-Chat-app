import { Prisma } from '@prisma/client';

// Serialize membership mutations with account closure before locking rooms or members.
// Use the same sorted order for operations touching multiple accounts.
export async function lockActiveAccounts(tx, userIds) {
  const ids = [...new Set(userIds)];
  if (!ids.length) return true;
  const users = await tx.$queryRaw`
    SELECT id FROM "User" WHERE id IN (${Prisma.join(ids)}) AND "accountStatus" = 'active'
    ORDER BY id FOR KEY SHARE
  `;
  return users.length === ids.length;
}
