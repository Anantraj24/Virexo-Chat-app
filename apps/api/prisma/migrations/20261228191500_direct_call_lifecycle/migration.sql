CREATE TABLE "DirectCall" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "callerId" TEXT NOT NULL,
    "calleeId" TEXT NOT NULL,
    "callerDeviceId" TEXT NOT NULL,
    "calleeDeviceId" TEXT,
    "kind" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL,
    "ringExpiresAt" TIMESTAMP(3) NOT NULL,
    "acceptedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "reason" TEXT,
    CONSTRAINT "DirectCall_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "DirectCall_callerId_state_idx" ON "DirectCall"("callerId", "state");
CREATE INDEX "DirectCall_calleeId_state_idx" ON "DirectCall"("calleeId", "state");
CREATE INDEX "DirectCall_conversationId_idx" ON "DirectCall"("conversationId");
ALTER TABLE "DirectCall" ADD CONSTRAINT "DirectCall_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DirectCall" ADD CONSTRAINT "DirectCall_callerId_fkey" FOREIGN KEY ("callerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DirectCall" ADD CONSTRAINT "DirectCall_calleeId_fkey" FOREIGN KEY ("calleeId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
