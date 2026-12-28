export const APP_NAME = 'Virexo';
export const APP_VERSION = '1.0.0';

export const API_ROUTES = {
  HEALTH: '/health',
  AUTH: '/api/v1/auth',
  USERS: '/api/v1/users',
  CONVERSATIONS: '/api/v1/conversations',
  MESSAGES: '/api/v1/messages',
  NOTIFICATIONS: '/api/v1/notifications',
  REPORTS: '/api/v1/reports',
  ADMIN: '/api/v1/admin',
};

export const HTTP_STATUS = {
  OK: 200,
  CREATED: 201,
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  INTERNAL_SERVER_ERROR: 500,
};

export const SOCKET_EVENTS = {
  CONNECT: 'connection',
  DISCONNECT: 'disconnect',
  ERROR: 'error',
  JOIN_CONVERSATION: 'conversation:join',
  LEAVE_CONVERSATION: 'conversation:leave',
  CONVERSATION_ACCESS_REVOKED: 'conversation:access_revoked',
  CONVERSATION_POSTING_CHANGED: 'conversation:posting_changed',
  TYPING_START: 'typing:start',
  TYPING_STOP: 'typing:stop',
  TYPING_INDICATOR: 'typing:indicator',
  USER_PRESENCE: 'presence:status',
  MESSAGE_NEW: 'message:new',
  MESSAGE_DELETED: 'message:deleted',
  MESSAGE_DELIVERED: 'message:delivered',
  MESSAGE_READ: 'message:read',
  MESSAGE_EDITED: 'message:edited',
  MESSAGE_PINNED: 'message:pinned',
  MESSAGE_UNPINNED: 'message:unpinned',
  MESSAGE_REACTION_ADDED: 'message:reaction_added',
  MESSAGE_REACTION_REMOVED: 'message:reaction_removed',
  RECEIPT_UPDATE: 'receipt:update',
  UNREAD_UPDATE: 'unread:update',
  RECEIPTS_SYNC: 'sync:receipts',
  NOTIFICATION_NEW: 'notification:new',
  NOTIFICATION_READ: 'notification:read',
  CALL_CHANGED: 'call:changed',
  CALL_SIGNAL: 'call:signal',
};

export const createApiResponse = (success, data = null, error = null) => ({
  success,
  data,
  error,
  timestamp: new Date().toISOString(),
});

export { parseConversationId, parseDeliveryPayload } from "./socketPayload.js";

export function createApiErrorResponse({ code, message, details, requestId }) {
  const payload = createApiResponse(false, null, {
    code, message, ...(details != null ? { details } : {}),
  });
  if (requestId) payload.requestId = requestId;
  return payload;
}

export { GROUP_ASSIGNABLE_ROLES, mayRemoveGroupMember, canPostInConversation } from './groupRoles.js';
