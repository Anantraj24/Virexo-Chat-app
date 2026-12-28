CREATE TABLE "SavedMessage" (
  "userId" TEXT NOT NULL,
  "messageId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SavedMessage_pkey" PRIMARY KEY ("userId","messageId"),
  CONSTRAINT "SavedMessage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "SavedMessage_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "SavedMessage_userId_createdAt_messageId_idx" ON "SavedMessage"("userId","createdAt" DESC,"messageId" DESC);
CREATE INDEX "SavedMessage_messageId_idx" ON "SavedMessage"("messageId");
