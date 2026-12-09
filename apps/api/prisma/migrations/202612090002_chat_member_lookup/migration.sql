CREATE INDEX IF NOT EXISTS "ConversationMember_conversationId_userId_idx"
ON "ConversationMember"("conversationId", "userId");
CREATE INDEX IF NOT EXISTS "RefreshToken_userId_familyId_expiresAt_idx"
ON "RefreshToken"("userId", "familyId", "expiresAt");
