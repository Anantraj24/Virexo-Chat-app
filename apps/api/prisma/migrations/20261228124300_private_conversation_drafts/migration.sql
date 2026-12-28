CREATE TABLE "ConversationDraft" (
  "memberId" TEXT NOT NULL,
  "body" TEXT,
  "revision" INTEGER NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ConversationDraft_pkey" PRIMARY KEY ("memberId"),
  CONSTRAINT "ConversationDraft_revision_check" CHECK ("revision" > 0),
  CONSTRAINT "ConversationDraft_body_check" CHECK ("body" IS NULL OR char_length("body") <= 2000),
  CONSTRAINT "ConversationDraft_memberId_fkey" FOREIGN KEY ("memberId")
    REFERENCES "ConversationMember"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
