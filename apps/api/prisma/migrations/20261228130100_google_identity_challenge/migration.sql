CREATE TABLE "GoogleIdentityChallenge" (
  "proofDigest" TEXT NOT NULL,
  "origin" TEXT NOT NULL,
  "purpose" TEXT NOT NULL,
  "userId" TEXT,
  "nonce" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "GoogleIdentityChallenge_pkey" PRIMARY KEY ("proofDigest"),
  CONSTRAINT "GoogleIdentityChallenge_scope_check" CHECK (
    ("purpose" = 'login' AND "userId" IS NULL) OR ("purpose" = 'link' AND "userId" IS NOT NULL)
  ),
  CONSTRAINT "GoogleIdentityChallenge_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "GoogleIdentityChallenge_expiresAt_idx" ON "GoogleIdentityChallenge"("expiresAt");
CREATE INDEX "GoogleIdentityChallenge_userId_idx" ON "GoogleIdentityChallenge"("userId");
