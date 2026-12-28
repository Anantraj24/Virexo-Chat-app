const invalidIdentifierCharacter = /[^A-Za-z0-9_-]/;

function field(payload, key) {
  return payload && typeof payload === 'object' && !Array.isArray(payload) && Object.hasOwn(payload, key)
    ? payload[key]
    : undefined;
}

function isIdentifier(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 128 && !invalidIdentifierCharacter.test(value);
}

export function parseConversationId(payload, { allowLegacyString = false } = {}) {
  const value = allowLegacyString && typeof payload === 'string'
    ? payload
    : field(payload, 'conversationId');
  return isIdentifier(value) ? value : null;
}

export function parseDeliveryPayload(payload) {
  const conversationId = parseConversationId(payload);
  const messageId = field(payload, 'messageId');
  if (!conversationId || (messageId !== undefined && !isIdentifier(messageId))) return null;
  return { conversationId, messageId };
}
