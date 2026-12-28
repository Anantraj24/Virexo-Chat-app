CREATE TABLE "PushDevice" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "familyId" TEXT NOT NULL,
    "identifierHash" TEXT NOT NULL,
    "sealedIdentifier" BYTEA NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PushDevice_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PushDevice_identifierHash_key" ON "PushDevice"("identifierHash");
CREATE UNIQUE INDEX "PushDevice_userId_familyId_key" ON "PushDevice"("userId", "familyId");
CREATE INDEX "PushDevice_updatedAt_idx" ON "PushDevice"("updatedAt");
ALTER TABLE "PushDevice" ADD CONSTRAINT "PushDevice_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
