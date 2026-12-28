CREATE TABLE "PushWake" (
    "deviceId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "messageAt" TIMESTAMP(3) NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "retryAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "leaseToken" TEXT,
    "leasedUntil" TIMESTAMP(3),
    CONSTRAINT "PushWake_pkey" PRIMARY KEY ("deviceId")
);
CREATE INDEX "PushWake_retryAt_idx" ON "PushWake"("retryAt");
CREATE INDEX "PushWake_expiresAt_idx" ON "PushWake"("expiresAt");
CREATE INDEX "PushWake_messageId_idx" ON "PushWake"("messageId");
ALTER TABLE "PushWake" ADD CONSTRAINT "PushWake_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "PushDevice"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PushWake" ADD CONSTRAINT "PushWake_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE;
