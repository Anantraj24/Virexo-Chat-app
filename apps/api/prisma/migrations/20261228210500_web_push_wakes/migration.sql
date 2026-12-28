CREATE TABLE "WebPushWake" (
    "deviceId" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "messageAt" TIMESTAMP(3) NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "retryAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "leaseToken" TEXT,
    "leasedUntil" TIMESTAMP(3),
    CONSTRAINT "WebPushWake_pkey" PRIMARY KEY ("deviceId")
);
CREATE INDEX "WebPushWake_retryAt_idx" ON "WebPushWake"("retryAt");
CREATE INDEX "WebPushWake_expiresAt_idx" ON "WebPushWake"("expiresAt");
CREATE INDEX "WebPushWake_messageId_idx" ON "WebPushWake"("messageId");
ALTER TABLE "WebPushWake" ADD CONSTRAINT "WebPushWake_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "WebPushSubscription"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WebPushWake" ADD CONSTRAINT "WebPushWake_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message"("id") ON DELETE CASCADE ON UPDATE CASCADE;
