import prisma from '../config/prisma.js';
import { createApiResponse } from '@virexo/shared';
import { BadRequestError, NotFoundError } from '../utils/errors.js';

const targetFields = ['reportedUserId', 'reportedMessageId', 'reportedConversationId'];
const reasons = new Set(['spam', 'harassment', 'inappropriate', 'other']);
const unavailable = () => new NotFoundError('Report target not found.', 'REPORT_TARGET_NOT_FOUND');

function parseReport(body) {
  const targets = targetFields.filter(field => body?.[field] != null);
  if (targets.length !== 1 || typeof body[targets[0]] !== 'string' ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(body[targets[0]]) || !reasons.has(body.reason) ||
      (body.description !== undefined && (typeof body.description !== 'string' || body.description.length > 2000))) {
    throw new BadRequestError('Provide one report target, a supported reason and an optional description of up to 2000 characters.', 'INVALID_REPORT');
  }
  return { target: targets[0], id: body[targets[0]], reason: body.reason, description: body.description?.trim() ?? '' };
}

async function requireVisibleTarget(tx, { target, id }, reporterId) {
  if (target === 'reportedUserId') {
    if (!await tx.user.findFirst({ where: { id, accountStatus: 'active' }, select: { id: true } })) throw unavailable();
    return;
  }
  let conversationId = id;
  if (target === 'reportedMessageId') {
    const message = await tx.message.findFirst({
      where: { id, isDeleted: false, conversation: { members: { some: { userId: reporterId } } } },
      select: { conversationId: true },
    });
    if (!message) throw unavailable();
    conversationId = message.conversationId;
  }
  const members = await tx.$queryRaw`
    SELECT "id" FROM "ConversationMember"
    WHERE "conversationId" = ${conversationId} AND "userId" = ${reporterId}
    FOR KEY SHARE
  `;
  if (!members.length) throw unavailable();
}

export const createReport = async (req, res, next) => {
  try {
    const input = parseReport(req.body);
    const reporterId = req.user.id;
    const { report, created } = await prisma.$transaction(async tx => {
      // Serialize submissions by the same account without requiring a destructive schema change.
      const owner = await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${reporterId} AND "accountStatus" = 'active' FOR UPDATE`;
      if (!owner.length) throw unavailable();
      await requireVisibleTarget(tx, input, reporterId);
      const scope = { reporterId, ...Object.fromEntries(targetFields.map(field => [field, field === input.target ? input.id : null])), status: 'pending' };
      const existing = await tx.report.findFirst({ where: scope, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
      if (existing) return { report: existing, created: false };
      const report = await tx.report.create({ data: { ...scope, reason: input.reason, description: input.description } });
      return { report, created: true };
    });
    res.status(created ? 201 : 200).json(createApiResponse(true, { report }));
  } catch (error) {
    next(error);
  }
};

// Only the reporter can see their submission's status. Do not expand private
// target records or expose internal moderator notes, even after access changes.
export const listOwnReports = async (req, res, next) => {
  try {
    const { before, limit: requested = '20' } = req.query;
    const limit = typeof requested === 'string' && /^[0-9]{1,2}$/.test(requested) ? Number(requested) : 0;
    if (limit < 1 || limit > 50 || (before !== undefined &&
       (typeof before !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(before)))) {
      throw new BadRequestError('Invalid report history page.', 'INVALID_REPORT_PAGE');
    }
    const reporterId = req.user.id;
    const scope = { reporterId };
    const boundary = before
      ? await prisma.report.findFirst({ where: { ...scope, id: before }, select: { id: true, createdAt: true } })
      : null;
    if (before && !boundary) throw new NotFoundError('Report history page not found.', 'REPORT_PAGE_NOT_FOUND');
    const rows = await prisma.report.findMany({
      where: { ...scope, ...(boundary ? { OR: [
        { createdAt: { lt: boundary.createdAt } },
        { createdAt: boundary.createdAt, id: { lt: boundary.id } },
      ] } : {}) },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: limit + 1,
      select: { id: true, reportedUserId: true, reportedMessageId: true, reportedConversationId: true,
        reason: true, status: true, createdAt: true, updatedAt: true },
    });
    const reports = rows.slice(0, limit).map(row => ({
      id: row.id, type: row.reportedMessageId ? 'message' : row.reportedConversationId ? 'conversation' : row.reportedUserId ? 'user' : 'unknown',
      reason: row.reason, status: row.status, createdAt: row.createdAt, updatedAt: row.updatedAt,
    }));
    res.set('Cache-Control', 'private, no-store');
    res.status(200).json(createApiResponse(true, { reports, next: rows.length > limit ? reports.at(-1).id : null }));
  } catch (error) {
    next(error);
  }
};
