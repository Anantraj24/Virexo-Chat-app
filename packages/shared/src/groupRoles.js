const removableByRole = Object.freeze({
  owner: new Set(['admin', 'moderator', 'member']),
  admin: new Set(['moderator', 'member']),
  moderator: new Set(['member']),
});

export const GROUP_ASSIGNABLE_ROLES = Object.freeze(['admin', 'moderator', 'member']);

export function mayRemoveGroupMember(actorRole, targetRole) {
  return Object.hasOwn(removableByRole, actorRole) && removableByRole[actorRole].has(targetRole);
}

export function canPostInConversation(conversation, role) {
  if (!conversation || !role) return false;
  if (conversation.type !== 'group' || !conversation.announcementOnly) return true;
  return role === 'owner' || role === 'admin';
}
