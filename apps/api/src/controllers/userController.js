import prisma from '../config/prisma.js';
import { BadRequestError, NotFoundError } from '../utils/errors.js';
import { withAccountSessionLock } from '../services/refreshSessionService.js';
import { createApiResponse } from '@virexo/shared';

import { formatPublicProfile, publicProfileSelect } from '../services/publicProfile.js';

// GET /api/v1/users/profile — Get Current User Profile
export async function getProfile(req, res, next) {
  try {
    const user = await prisma.user.findUnique({ where: { id: req.user.id || req.user.id } });
    if (!user) {
      throw new NotFoundError('User profile not found', 'USER_NOT_FOUND');
    }
    
    // Strip sensitive fields
    const safeUser = { ...user };
    delete safeUser.passwordHash;
    delete safeUser.emailVerificationToken;
    delete safeUser.passwordResetToken;
    
    res.status(200).json(createApiResponse(true, { user: safeUser }));
  } catch (error) {
    next(error);
  }
}

// PATCH /api/v1/users/profile — Update Profile (username, displayName, bio, avatarUrl)
export async function updateProfile(req, res, next) {
  try {
    const { username, displayName, bio, avatarUrl } = req.body;
    const userId = req.user.id || req.user.id;
    
    const user = await prisma.user.findUnique({ where: { id: userId } });

    if (!user) {
      throw new NotFoundError('User profile not found', 'USER_NOT_FOUND');
    }

    const dataToUpdate = {};

    // Check unique username if username is changing
    if (username && username.toLowerCase() !== user.username) {
      const existingUser = await prisma.user.findUnique({ where: { username: username.toLowerCase() } });
      if (existingUser) {
        throw new BadRequestError('This username is already taken', 'USERNAME_TAKEN');
      }
      dataToUpdate.username = username.toLowerCase();
    }

    if (displayName !== undefined) dataToUpdate.displayName = displayName;
    if (bio !== undefined) dataToUpdate.bio = bio;
    if (avatarUrl !== undefined) dataToUpdate.avatarUrl = avatarUrl;

    const updatedUser = await prisma.user.update({
      where: { id: userId, accountStatus: { not: 'closed' } },
      data: dataToUpdate
    });

    const safeUser = { ...updatedUser };
    delete safeUser.passwordHash;
    delete safeUser.emailVerificationToken;
    delete safeUser.passwordResetToken;

    res.status(200).json(
      createApiResponse(true, {
        user: safeUser,
        message: 'Profile updated successfully',
      })
    );
  } catch (error) {
    next(error);
  }
}

// PATCH /api/v1/users/privacy — Update Privacy Settings
export async function updatePrivacy(req, res, next) {
  try {
    const { showOnlineStatus, showLastSeen, allowDirectMessages, readReceipts } = req.body;
    const userId = req.user.id || req.user.id;
    
    const updatedUser = await prisma.$transaction(async tx => {
      // Merge partial preferences under the same row lock used for new direct chats.
      const [user] = await tx.$queryRaw`
        SELECT "id", "privacySettings" FROM "User" WHERE "id" = ${userId} AND "accountStatus" != 'closed' FOR NO KEY UPDATE
      `;
      if (!user) throw new NotFoundError('User profile not found', 'USER_NOT_FOUND');

      const privacySettings = typeof user.privacySettings === 'string' ? JSON.parse(user.privacySettings) : user.privacySettings || {};
      if (showOnlineStatus !== undefined) privacySettings.showOnlineStatus = showOnlineStatus;
      if (showLastSeen !== undefined) privacySettings.showLastSeen = showLastSeen;
      if (allowDirectMessages !== undefined) privacySettings.allowDirectMessages = allowDirectMessages;
      if (readReceipts !== undefined) privacySettings.readReceipts = readReceipts;

      return tx.user.update({ where: { id: userId }, data: { privacySettings } });
    });

    res.status(200).json(
      createApiResponse(true, {
        privacySettings: updatedUser.privacySettings,
        message: 'Privacy settings updated successfully',
      })
    );
  } catch (error) {
    next(error);
  }
}

// PATCH /api/v1/users/notifications — Update Notification Settings
export async function updateNotifications(req, res, next) {
  try {
    const userId = req.user.id;
    // Merge partial updates under the account lock. Older clients that do
    // not send groupPushMode must not overwrite an explicit newer choice.
    const updatedUser = await withAccountSessionLock(userId, async tx => {
      const user = await tx.user.findUnique({ where: { id: userId, accountStatus: { not: 'closed' } }, select: { notificationSettings: true } });
      if (!user) return null;
      let current = user.notificationSettings;
      if (typeof current === 'string') {
        try { current = JSON.parse(current); } catch { current = {}; }
      }
      const notificationSettings = current && typeof current === 'object' && !Array.isArray(current) ? { ...current } : {};
      for (const field of ['emailNotifications', 'desktopNotifications', 'soundEnabled', 'notifyOnMention', 'groupPushMode', 'incomingCallPush']) {
        if (req.body[field] !== undefined) notificationSettings[field] = req.body[field];
      }
      return tx.user.update({ where: { id: userId }, data: { notificationSettings } });
    });
    if (!updatedUser) throw new NotFoundError('User profile not found', 'USER_NOT_FOUND');

    res.status(200).json(
      createApiResponse(true, {
        notificationSettings: updatedUser.notificationSettings,
        message: 'Notification settings updated successfully',
      })
    );
  } catch (error) {
    next(error);
  }
}

// GET /api/v1/users/check-username?username=xyz — Check Username Availability
export async function checkUsername(req, res, next) {
  try {
    const { username } = req.query;
    const targetUsername = username.toLowerCase();

    // If current authenticated user owns this username, it's available for them
    if (req.user && req.user.username === targetUsername) {
      return res.status(200).json(
        createApiResponse(true, { username: targetUsername, isAvailable: true, isCurrent: true })
      );
    }

    const existingUser = await prisma.user.findUnique({ where: { username: targetUsername } });
    const isAvailable = !existingUser;

    res.status(200).json(
      createApiResponse(true, { username: targetUsername, isAvailable, isCurrent: false })
    );
  } catch (error) {
    next(error);
  }
}

// GET /api/v1/users/search?q=xyz — Search Users
export async function searchUsers(req, res, next) {
  try {
    const { q } = req.query;
    
    const users = await prisma.user.findMany({
      where: {
        accountStatus: { not: 'closed' },
        OR: [
          { username: { contains: q, mode: 'insensitive' } },
          { displayName: { contains: q, mode: 'insensitive' } }
        ]
      },
      take: 20,
      select: publicProfileSelect
    });

    const sanitizedUsers = users.map((u) => formatPublicProfile(u));

    res.status(200).json(
      createApiResponse(true, { users: sanitizedUsers, count: sanitizedUsers.length })
    );
  } catch (error) {
    next(error);
  }
}

// GET /api/v1/users/:id — Get Public User Profile by ID or Username
export async function getUserById(req, res, next) {
  try {
    const { id } = req.params;
    let user;

    // Check if it looks like a cuid/uuid, else search by username
    // For simplicity, we just try to find by ID first, then fallback to username
    user = await prisma.user.findUnique({ where: { id }, select: publicProfileSelect });
    
    if (!user) {
      user = await prisma.user.findUnique({ where: { username: id.toLowerCase() }, select: publicProfileSelect });
    }

    if (!user || user.accountStatus === 'closed') {
      throw new NotFoundError('User not found', 'USER_NOT_FOUND');
    }

    res.status(200).json(createApiResponse(true, { user: formatPublicProfile(user) }));
  } catch (error) {
    next(error);
  }
}
