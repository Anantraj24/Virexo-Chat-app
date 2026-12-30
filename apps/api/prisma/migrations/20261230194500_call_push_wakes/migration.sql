CREATE TABLE "PushCallWake" (
 "deviceId" TEXT NOT NULL,
 "callId" TEXT NOT NULL,
 "retryAt" TIMESTAMP(3) NOT NULL,
 "expiresAt" TIMESTAMP(3) NOT NULL,
 "attempts" INTEGER NOT NULL DEFAULT 0,
 "leaseToken" TEXT,
 "leasedUntil" TIMESTAMP(3),
 "finished" BOOLEAN NOT NULL DEFAULT false,
 CONSTRAINT "PushCallWake_pkey" PRIMARY KEY ("deviceId", "callId"),
 CONSTRAINT "PushCallWake_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "PushDevice"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 CONSTRAINT "PushCallWake_callId_fkey" FOREIGN KEY ("callId") REFERENCES "DirectCall"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "PushCallWake_retryAt_idx" ON "PushCallWake"("retryAt");
CREATE INDEX "PushCallWake_expiresAt_idx" ON "PushCallWake"("expiresAt");
CREATE INDEX "PushCallWake_callId_idx" ON "PushCallWake"("callId");
CREATE TABLE "WebPushCallWake" (
 "deviceId" TEXT NOT NULL,
 "callId" TEXT NOT NULL,
 "retryAt" TIMESTAMP(3) NOT NULL,
 "expiresAt" TIMESTAMP(3) NOT NULL,
 "attempts" INTEGER NOT NULL DEFAULT 0,
 "leaseToken" TEXT,
 "leasedUntil" TIMESTAMP(3),
 "finished" BOOLEAN NOT NULL DEFAULT false,
 CONSTRAINT "WebPushCallWake_pkey" PRIMARY KEY ("deviceId", "callId"),
 CONSTRAINT "WebPushCallWake_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "WebPushSubscription"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 CONSTRAINT "WebPushCallWake_callId_fkey" FOREIGN KEY ("callId") REFERENCES "DirectCall"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "WebPushCallWake_retryAt_idx" ON "WebPushCallWake"("retryAt");
CREATE INDEX "WebPushCallWake_expiresAt_idx" ON "WebPushCallWake"("expiresAt");
CREATE INDEX "WebPushCallWake_callId_idx" ON "WebPushCallWake"("callId");
