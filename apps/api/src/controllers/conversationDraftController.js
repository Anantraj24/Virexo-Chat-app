import { createApiResponse } from '@virexo/shared';
import { env } from '../config/env.js';
import prisma from '../config/prisma.js';
import { AppError, BadRequestError, ForbiddenError, NotFoundError } from '../utils/errors.js';

const maxBodyLength = 2000;
const fieldNames = new Set(['body', 'revision', 'scope']);
const notMember = () => new ForbiddenError('This conversation is not available.', 'NOT_A_MEMBER');
const conflict = () => new AppError('The draft changed on another device. Load it before saving again.', 409, 'DRAFT_CONFLICT');
const draftFields = { body: true, revision: true };

export function requireDraftSync(_req, res, next) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (!env.DRAFT_SYNC_ENABLED) return next(new NotFoundError('Draft sync is unavailable.', 'DRAFT_SYNC_UNAVAILABLE'));
  next();
}

function readInput(values) {
  if (!values || Array.isArray(values) || Object.keys(values).some((key) => !fieldNames.has(key))) {
    throw new BadRequestError('Invalid draft update.', 'INVALID_DRAFT');
  }
  const { scope, revision, body } = values;
  if (typeof scope !== 'string' || !/^[a-z0-9_-]{1,100}$/i.test(scope)
    || !Number.isInteger(revision) || revision < 0 || revision >= 2147483647
    || (body !== null && (typeof body !== 'string' || body.length > maxBodyLength || body.includes('\u0000')))) {
    throw new BadRequestError('Provide a draft scope, revision and up to 2000 characters of text.', 'INVALID_DRAFT');
  }
  return { scope, revision, body: body?.trim() ? body : null };
}

export async function getDraft(req, res, next) {
  try {
    const member = await prisma.conversationMember.findUnique({
      where: { userId_conversationId: { userId: req.user.id, conversationId: req.params.id } },
      select: { id: true, draft: { select: draftFields } },
    });
    if (!member) throw notMember();
    const draft = { scope: member.id, revision: member.draft?.revision ?? 0, body: member.draft?.body ?? null };
    res.json(createApiResponse(true, { draft }));
  } catch (error) {
    next(error);
  }
}

export async function putDraft(req, res, next) {
  try {
    const { scope, revision, body } = readInput(req.body);
    const draft = await prisma.$transaction(async (tx) => {
      const [member] = await tx.$queryRaw`
        SELECT "id" FROM "ConversationMember"
        WHERE "userId" = ${req.user.id} AND "conversationId" = ${req.params.id}
        FOR UPDATE
      `;
      if (!member) throw notMember();
      if (member.id !== scope) throw conflict();

      const previous = await tx.conversationDraft.findUnique({ where: { memberId: scope }, select: draftFields });
      const currentRevision = previous?.revision ?? 0;
      if (currentRevision === revision + 1 && previous.body === body) return { scope, ...previous };
      if (revision !== currentRevision) throw conflict();
      if (body !== null && previous?.body === body) return { scope, body, revision: currentRevision };

      const nextRevision = currentRevision + 1;
      const written = await tx.conversationDraft.upsert({
        where: { memberId: scope },
        create: { memberId: scope, body, revision: nextRevision },
        update: { body, revision: nextRevision },
        select: draftFields,
      });
      return { scope, ...written };
    }, { isolationLevel: 'ReadCommitted' });
    res.json(createApiResponse(true, { draft }));
  } catch (error) {
    next(error);
  }
}
