function compareMessages(left, right) {
  const dateOrder = (Date.parse(left.createdAt) || 0) - (Date.parse(right.createdAt) || 0);
  return dateOrder || (left.id === right.id ? 0 : left.id < right.id ? -1 : 1);
}

export function reconcileChatHistory(current, snapshot, conversationId, changedDuringRequest) {
  const canonical = new Map(snapshot.map((message) => [message.id, message]));
  const scoped = current.filter((message) => message.conversationId === conversationId);
  const overlaps = scoped.some(({ id }) => canonical.has(id));
  for (const message of scoped) {
    if (changedDuringRequest.has(message.id) || message.status === 'sending'
      || (overlaps && !canonical.has(message.id))) {
      canonical.set(message.id, message);
    }
  }
  return [...canonical.values()].sort(compareMessages);
}
