-- Existing accounts retain their previous direct-contact behavior.
CREATE TABLE "DirectContactBlock" (
  "ownerId" TEXT NOT NULL,
  "peerId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DirectContactBlock_pkey" PRIMARY KEY ("ownerId", "peerId"),
  CONSTRAINT "DirectContactBlock_no_self" CHECK ("ownerId" <> "peerId")
);
CREATE INDEX "DirectContactBlock_peerId_ownerId_idx" ON "DirectContactBlock"("peerId", "ownerId");
ALTER TABLE "DirectContactBlock" ADD CONSTRAINT "DirectContactBlock_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DirectContactBlock" ADD CONSTRAINT "DirectContactBlock_peerId_fkey" FOREIGN KEY ("peerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
