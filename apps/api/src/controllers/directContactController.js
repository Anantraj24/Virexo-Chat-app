import { createApiResponse } from '@virexo/shared';
import prisma from '../config/prisma.js';
import { BadRequestError, NotFoundError } from '../utils/errors.js';
import { notifyCallChanged } from '../socket/callSignalHandler.js';
import { ACTIVE_MS } from '../services/calls/directCallContract.js';
import { getIO } from '../socket/socketServer.js';

const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const unavailable = () => new NotFoundError('Contact unavailable.', 'CONTACT_UNAVAILABLE');

export async function getBlockedContacts(req, res, next) {
  res.setHeader('Cache-Control', 'private, no-store');
  try {
    const { before, limit = '20' } = req.query;
    if (typeof limit !== 'string' || !/^(?:[1-9]|[1-4][0-9]|50)$/.test(limit)
      || (before !== undefined && !validId(before))) {
      throw new BadRequestError('Invalid blocked contacts page.', 'INVALID_BLOCK_PAGE');
    }
    const size = Number(limit);
    const ownerId = req.user.id;
    if (before && !await prisma.directContactBlock.findUnique({
      where: { ownerId_peerId: { ownerId, peerId: before } }, select: { ownerId: true },
    })) throw unavailable();
    const rows = await prisma.directContactBlock.findMany({
      where: { ownerId, ...(before ? { peerId: { gt: before } } : {}) },
      orderBy: { peerId: 'asc' }, take: size + 1,
      select: { peerId: true, peer: { select: { id: true, username: true, displayName: true } } },
    });
    const contacts = rows.slice(0, size);
    res.json(createApiResponse(true, { contacts: contacts.map(row => row.peer),
      next: rows.length > size ? contacts.at(-1).peerId : null }));
  } catch (error) { next(error); }
}

export async function getOwnContactBlock(req, res, next) {
  res.setHeader('Cache-Control', 'private, no-store');
  try {
    const ownerId = req.user.id;
    const peerId = req.params.id;
    if (!validId(peerId) || peerId === ownerId) throw unavailable();
    const peer = await prisma.user.findUnique({ where: { id: peerId }, select: { id: true } });
    if (!peer) throw unavailable();
    const row = await prisma.directContactBlock.findUnique({ where: { ownerId_peerId: { ownerId, peerId } }, select: { ownerId: true } });
    res.json(createApiResponse(true, { blocked: Boolean(row) }));
  } catch (error) { next(error); }
}

export async function setOwnContactBlock(req, res, next) {
  res.setHeader('Cache-Control', 'private, no-store');
  try {
    const ownerId = req.user.id;
    const peerId = req.params.id;
    const { blocked } = req.body ?? {};
    if (!validId(peerId) || peerId === ownerId) throw unavailable();
    if (typeof blocked !== 'boolean' || Object.keys(req.body).length !== 1) {
      throw new BadRequestError('Provide a boolean blocked preference.', 'INVALID_CONTACT_BLOCK');
    }
    const changedCalls = await prisma.$transaction(async tx => {
      // Same sorted identity lock as direct room creation and call initiation.
      const identities = await tx.$queryRaw`SELECT id FROM "User" WHERE id IN (${ownerId}, ${peerId}) ORDER BY id FOR NO KEY UPDATE`;
      if (identities.length !== 2) throw unavailable();
      // Direct message and forwarding commits lock these rooms. Acquire all pair
      // room locks before changing the preference; group conversations are unaffected.
      await tx.$queryRaw`
        SELECT c.id FROM "Conversation" c
        WHERE c.type = 'direct'
          AND EXISTS (SELECT 1 FROM "ConversationMember" a WHERE a."conversationId" = c.id AND a."userId" = ${ownerId})
          AND EXISTS (SELECT 1 FROM "ConversationMember" b WHERE b."conversationId" = c.id AND b."userId" = ${peerId})
        ORDER BY c.id FOR NO KEY UPDATE OF c
      `;
      if (!blocked) {
        await tx.directContactBlock.deleteMany({ where: { ownerId, peerId } });
        return [];
      }
      await tx.directContactBlock.upsert({
        where: { ownerId_peerId: { ownerId, peerId } }, create: { ownerId, peerId }, update: {},
      });
      // End server-side sessions with neutral existing outcome codes; no
      // preference or blocking identity is sent to the other participant.
      const now = new Date();
      return tx.$queryRaw`
        UPDATE "DirectCall" SET state = 'ended',
          "endedAt" = CASE
            WHEN state = 'ringing' AND "ringExpiresAt" <= ${now} THEN "ringExpiresAt"
            WHEN state = 'active' AND "acceptedAt" <= ${new Date(now.getTime() - ACTIVE_MS)}
              THEN "acceptedAt" + (${ACTIVE_MS} * interval '1 millisecond')
            ELSE ${now} END,
          reason = CASE
            WHEN state = 'ringing' AND "ringExpiresAt" <= ${now} THEN 'timeout'
            WHEN state = 'active' AND "acceptedAt" <= ${new Date(now.getTime() - ACTIVE_MS)} THEN 'timeout'
            WHEN state = 'active' THEN 'hangup' ELSE 'declined' END
        WHERE state IN ('ringing', 'active') AND (
          ("callerId" = ${ownerId} AND "calleeId" = ${peerId}) OR
          ("callerId" = ${peerId} AND "calleeId" = ${ownerId})
        ) RETURNING id, "callerId", "calleeId"
      `;
    });
    if (changedCalls.length) {
      // State is already committed; clients can revalidate on reconnect.
      try { const io = getIO(); for (const call of changedCalls) notifyCallChanged(io, call); }
      catch { /* Socket unavailable; do not disguise the committed preference. */ }
    }
    res.json(createApiResponse(true, { blocked }));
  } catch (error) { next(error); }
}
