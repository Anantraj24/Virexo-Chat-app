CREATE TABLE "GroupModerationEvent" (
  "id" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "actorId" TEXT,
  "targetId" TEXT,
  "action" TEXT NOT NULL,
  "previousRole" TEXT NOT NULL,
  "newRole" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "GroupModerationEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "GroupModerationEvent_conversationId_createdAt_id_idx" ON "GroupModerationEvent"("conversationId", "createdAt", "id");
CREATE INDEX "GroupModerationEvent_actorId_idx" ON "GroupModerationEvent"("actorId");
CREATE INDEX "GroupModerationEvent_targetId_idx" ON "GroupModerationEvent"("targetId");
ALTER TABLE "GroupModerationEvent" ADD CONSTRAINT "GroupModerationEvent_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "GroupModerationEvent" ADD CONSTRAINT "GroupModerationEvent_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "GroupModerationEvent" ADD CONSTRAINT "GroupModerationEvent_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
