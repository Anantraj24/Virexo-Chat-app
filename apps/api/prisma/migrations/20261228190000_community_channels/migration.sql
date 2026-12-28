ALTER TABLE "Conversation" ADD COLUMN "communityId" TEXT;
CREATE INDEX "Conversation_communityId_id_idx" ON "Conversation"("communityId", "id");
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_communityId_fkey" FOREIGN KEY ("communityId") REFERENCES "CommunitySpace"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
