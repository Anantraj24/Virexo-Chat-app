-- Absence of a row preserves notification behavior for all existing memberships.
CREATE TABLE "ConversationMute" (
    "memberId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ConversationMute_pkey" PRIMARY KEY ("memberId")
);
ALTER TABLE "ConversationMute" ADD CONSTRAINT "ConversationMute_memberId_fkey" FOREIGN KEY ("memberId") REFERENCES "ConversationMember"("id") ON DELETE CASCADE ON UPDATE CASCADE;
