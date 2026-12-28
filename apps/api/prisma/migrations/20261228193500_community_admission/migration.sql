CREATE TABLE "CommunityInvite" (
    "id" TEXT NOT NULL,
    "communityId" TEXT NOT NULL,
    "issuerId" TEXT NOT NULL,
    "recipientId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "acceptedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    CONSTRAINT "CommunityInvite_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CommunityInvite_codeHash_key" ON "CommunityInvite"("codeHash");
CREATE UNIQUE INDEX "CommunityInvite_communityId_recipientId_key" ON "CommunityInvite"("communityId", "recipientId");
CREATE INDEX "CommunityInvite_recipientId_idx" ON "CommunityInvite"("recipientId");
CREATE INDEX "CommunityInvite_issuerId_idx" ON "CommunityInvite"("issuerId");
ALTER TABLE "CommunityInvite" ADD CONSTRAINT "CommunityInvite_communityId_fkey" FOREIGN KEY ("communityId") REFERENCES "CommunitySpace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CommunityInvite" ADD CONSTRAINT "CommunityInvite_issuerId_fkey" FOREIGN KEY ("issuerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CommunityInvite" ADD CONSTRAINT "CommunityInvite_recipientId_fkey" FOREIGN KEY ("recipientId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
