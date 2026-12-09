const statusOrder = { sending: 0, sent: 1, delivered: 2, read: 3 };

export function mergeTimeline(current, incoming) {
  const byId = new Map();
  const byAttempt = new Map();
  for (const message of [...current, ...incoming]) {
    const attempt = message.idempotencyKey && `${message.senderId}:${message.idempotencyKey}`;
    const priorId = attempt ? byAttempt.get(attempt) : null;
    const old = byId.get(message.id) || byId.get(priorId);
    if (old && old.id !== message.id && message.id.startsWith('temp-')) continue;
    if (priorId && priorId !== message.id) byId.delete(priorId);
    if (attempt) byAttempt.set(attempt, message.id);
    const status = statusOrder[old?.status] > (statusOrder[message.status] ?? 0) ? old.status : message.status;
    byId.set(message.id, { ...old, ...message, status: message.id.startsWith('temp-') ? message.status : status === 'sending' ? 'sent' : status || 'sent' });
  }
  return [...byId.values()].sort((a, b) =>
    new Date(a.createdAt) - new Date(b.createdAt) || a.id.localeCompare(b.id));
}

export function applyReceipt(messages, event, currentUserId) {
  if (event.userId === currentUserId) return messages;
  const cursor = event.status === 'read' ? event.lastReadAt : event.lastDeliveredAt;
  const boundary = new Date(cursor).getTime();
  if (!cursor || !Number.isFinite(boundary)) return messages;
  return messages.map((message) => message.senderId === currentUserId
    && !message.id.startsWith('temp-')
    && new Date(message.createdAt).getTime() <= boundary
    && (statusOrder[message.status] ?? 0) < (statusOrder[event.status] ?? 0)
    ? { ...message, status: event.status } : message);
}
