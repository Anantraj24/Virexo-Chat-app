export function advanceReceiptCursor(db, { conversationId, userId, date, read = false }) {
  return db.$queryRaw`
    UPDATE "ConversationMember"
    SET "lastDeliveredAt" = GREATEST("lastDeliveredAt", ${date}::timestamp),
        "lastReadAt" = CASE WHEN ${read} THEN GREATEST("lastReadAt", ${date}::timestamp) ELSE "lastReadAt" END
    WHERE "conversationId" = ${conversationId} AND "userId" = ${userId}
    RETURNING "lastReadAt", "lastDeliveredAt"
  `;
}
