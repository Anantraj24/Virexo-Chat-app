import { canPostInConversation, createApiResponse } from '@virexo/shared';
import prisma from '../config/prisma.js';
import { env } from '../config/env.js';
import { AppError, BadRequestError, ForbiddenError, NotFoundError } from '../utils/errors.js';

const fail = () => new NotFoundError('Poll not found.', 'POLL_NOT_FOUND');
const validId = (value) => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,100}$/.test(value);

export function requireCommunityPolls(_req, res, next) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (!env.COMMUNITIES_ENABLED) return next(fail());
  next();
}

async function membership(tx, conversationId, userId) {
  if (!validId(conversationId)) throw fail();
  const [row] = await tx.$queryRaw`
    SELECT m.role, c.type, c."announcementOnly" FROM "ConversationMember" m
    JOIN "Conversation" c ON c.id = m."conversationId"
    WHERE m."conversationId" = ${conversationId} AND m."userId" = ${userId} AND c."communityId" IS NOT NULL
    FOR SHARE OF m, c
  `;
  if (!row) throw fail();
  return row;
}
function fields(userId) {
  return {
    id: true, question: true, ownerId: true, createdAt: true, closedAt: true,
    options: { orderBy: { position: 'asc' }, select: { id: true, text: true, _count: { select: { votes: true } } } },
    votes: { where: { userId }, select: { optionId: true } },
  };
}
const view = ({ votes, options, ...poll }) => ({
  ...poll, selectedOptionId: votes[0]?.optionId ?? null,
  options: options.map(({ _count, ...option }) => ({ ...option, votes: _count.votes })),
});

export async function listCommunityPolls(req, res, next) {
  try {
    const { id } = req.params;
    const { cursor } = req.query;
    const userId = req.user.id;
    if (cursor != null && !validId(cursor)) throw new BadRequestError('Invalid poll page.', 'INVALID_POLL_CURSOR');
    const result = await prisma.$transaction(async (tx) => {
      await membership(tx, id, userId);
      const polls = await tx.communityPoll.findMany({
        where: { conversationId: id, ...(cursor && { id: { lt: cursor } }) },
        select: fields(userId), orderBy: { id: 'desc' }, take: 21,
      });
      const page = polls.slice(0, 20);
      return { polls: page.map(view), nextCursor: polls.length > 20 ? page.at(-1).id : null };
    });
    res.json(createApiResponse(true, result));
  } catch (error) { next(error); }
}

export async function createCommunityPoll(req, res, next) {
  try {
    const { id } = req.params;
    const raw = req.body?.question;
    const question = typeof raw === 'string' ? raw.trim() : '';
    const input = req.body?.options;
    if (!question || question.length > 180 || !Array.isArray(input) || input.length < 2 || input.length > 8
      || input.some((item) => typeof item !== 'string' || !item.trim() || item.trim().length > 80)) {
      throw new BadRequestError('Provide a question and two to eight valid options.', 'INVALID_POLL');
    }
    const options = input.map((text) => text.trim());
    if (new Set(options.map((option) => option.toLowerCase())).size !== options.length) {
      throw new BadRequestError('Poll options must be distinct.', 'INVALID_POLL');
    }
    const userId = req.user.id;
    const poll = await prisma.$transaction(async (tx) => {
      const rights = await membership(tx, id, userId);
      if (!canPostInConversation(rights, rights.role)) throw new ForbiddenError('You cannot create polls in this channel.', 'POLL_CREATION_DENIED');
      return tx.communityPoll.create({
        data: { conversationId: id, ownerId: userId, question, options: { create: options.map((text, position) => ({ text, position })) } },
        select: fields(userId),
      });
    });
    res.status(201).json(createApiResponse(true, { poll: view(poll) }));
  } catch (error) { next(error); }
}

async function lockPoll(tx, conversationId, pollId) {
  if (!validId(pollId)) throw fail();
  const [row] = await tx.$queryRaw`
    SELECT id, "ownerId", "closedAt" FROM "CommunityPoll"
    WHERE id = ${pollId} AND "conversationId" = ${conversationId} FOR UPDATE
  `;
  if (!row) throw fail();
  return row;
}

export async function voteCommunityPoll(req, res, next) {
  try {
    const { id, pollId } = req.params;
    const userId = req.user.id;
    const optionId = req.body?.optionId;
    if (!validId(optionId)) throw new BadRequestError('Choose a valid poll option.', 'INVALID_POLL_OPTION');
    const poll = await prisma.$transaction(async (tx) => {
      await membership(tx, id, userId);
      const current = await lockPoll(tx, id, pollId);
      if (current.closedAt) throw new AppError('This poll is closed.', 409, 'POLL_CLOSED');
      if (!await tx.communityPollOption.findFirst({ where: { id: optionId, pollId }, select: { id: true } })) throw fail();
      await tx.communityPollVote.upsert({
        where: { pollId_userId: { pollId, userId } },
        create: { pollId, userId, optionId }, update: { optionId },
      });
      return tx.communityPoll.findUniqueOrThrow({ where: { id: pollId }, select: fields(userId) });
    });
    res.json(createApiResponse(true, { poll: view(poll) }));
  } catch (error) { next(error); }
}

export async function closeCommunityPoll(req, res, next) {
  try {
    const { id, pollId } = req.params;
    const userId = req.user.id;
    const poll = await prisma.$transaction(async (tx) => {
      const rights = await membership(tx, id, userId);
      const current = await lockPoll(tx, id, pollId);
      if (current.ownerId !== userId && !['owner', 'admin'].includes(rights.role)) {
        throw new ForbiddenError('Only the poll author or a channel manager can close it.', 'POLL_CLOSE_DENIED');
      }
      return tx.communityPoll.update({
        where: { id: pollId }, data: { closedAt: current.closedAt ?? new Date() }, select: fields(userId),
      });
    });
    res.json(createApiResponse(true, { poll: view(poll) }));
  } catch (error) { next(error); }
}
