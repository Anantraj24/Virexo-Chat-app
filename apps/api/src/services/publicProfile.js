import { env } from '../config/env.js';
import { presenceManager } from '../socket/presenceManager.js';

export const publicProfileSelect = {
  id: true, username: true, displayName: true, avatarUrl: true, bio: true,
  role: true, accountStatus: true, createdAt: true, privacySettings: true, lastSeen: true,
};

export function presencePrivacy(value) {
  if (typeof value === 'string') {
    try { value = JSON.parse(value); } catch { return {}; }
  }
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

export function formatPublicProfile(user) {
  // Deliberately select only fields needed by the public profile and search UI.
  const { id, username, displayName, avatarUrl, bio, role, accountStatus, createdAt } = user;
  const profile = { id, username, displayName, avatarUrl, bio, role, accountStatus, createdAt };
  const privacy = presencePrivacy(user.privacySettings);
  // The database status is never authoritative for a distributed deployment.
  // Only the authorized direct-conversation endpoint consults Redis presence.
  if (!env.SOCKET_REDIS_URL && privacy.showOnlineStatus === true) profile.status = presenceManager.getConnectionCount(id) > 0 ? 'online' : 'offline';
  if (!env.SOCKET_REDIS_URL && privacy.showLastSeen === true) profile.lastSeen = user.lastSeen;
  return profile;
}
