ALTER TABLE "PrivateUpload" ADD COLUMN "claimedAt" TIMESTAMP(3);
CREATE TABLE "PrivateAttachmentLink" (
    "attachmentId" TEXT NOT NULL,
    "draftId" TEXT NOT NULL,
    CONSTRAINT "PrivateAttachmentLink_pkey" PRIMARY KEY ("attachmentId")
);
CREATE UNIQUE INDEX "PrivateAttachmentLink_draftId_key" ON "PrivateAttachmentLink"("draftId");
ALTER TABLE "PrivateAttachmentLink" ADD CONSTRAINT "PrivateAttachmentLink_attachmentId_fkey"
  FOREIGN KEY ("attachmentId") REFERENCES "Attachment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PrivateAttachmentLink" ADD CONSTRAINT "PrivateAttachmentLink_draftId_fkey"
  FOREIGN KEY ("draftId") REFERENCES "PrivateUpload"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
