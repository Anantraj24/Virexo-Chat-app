export function sharesReceipts(settings) {
  try {
    const preferences = typeof settings === 'string' ? JSON.parse(settings) : settings;
    return (preferences?.readReceipts ?? 'everyone') === 'everyone';
  } catch {
    return false;
  }
}

export const receiptMembersInclude = {
  include: { user: { select: { privacySettings: true } } },
};

export function visibleReceiptCursor(member, viewerId) {
  const own = member.userId === viewerId;
  const visible = own || sharesReceipts(member.user?.privacySettings);
  return {
    userId: member.userId,
    lastReadAt: visible ? member.lastReadAt : null,
    lastDeliveredAt: visible ? member.lastDeliveredAt : null,
  };
}
