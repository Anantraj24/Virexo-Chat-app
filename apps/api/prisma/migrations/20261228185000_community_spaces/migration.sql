CREATE TABLE "CommunitySpace" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "visibility" TEXT NOT NULL DEFAULT 'private',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CommunitySpace_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "CommunitySpaceMember" (
    "communityId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'member',
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CommunitySpaceMember_pkey" PRIMARY KEY ("communityId", "userId")
);
CREATE INDEX "CommunitySpace_visibility_id_idx" ON "CommunitySpace"("visibility", "id");
CREATE INDEX "CommunitySpaceMember_userId_communityId_idx" ON "CommunitySpaceMember"("userId", "communityId");
ALTER TABLE "CommunitySpaceMember" ADD CONSTRAINT "CommunitySpaceMember_communityId_fkey" FOREIGN KEY ("communityId") REFERENCES "CommunitySpace"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CommunitySpaceMember" ADD CONSTRAINT "CommunitySpaceMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
