ALTER TABLE "PrivateUpload"
  ALTER COLUMN "data" DROP NOT NULL,
  ADD COLUMN "cloudKey" TEXT,
  ADD COLUMN "cloudResourceType" TEXT,
  ADD COLUMN "cloudFormat" TEXT;

-- Local bytes or a Cloudinary reservation. A reservation is ready only once its format is saved.
ALTER TABLE "PrivateUpload" ADD CONSTRAINT "PrivateUpload_storage_check" CHECK (
  ("data" IS NOT NULL AND "cloudKey" IS NULL AND "cloudResourceType" IS NULL AND "cloudFormat" IS NULL)
  OR ("data" IS NULL AND "cloudKey" IS NOT NULL AND "cloudResourceType" IS NOT NULL
    AND "cloudKey" ~ '^virexo_private/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
    AND "cloudResourceType" IN ('image', 'video', 'raw')
    AND ("cloudFormat" IS NULL OR "cloudFormat" ~ '^[a-z0-9]{1,12}$')
    AND ("cloudFormat" IS NOT NULL OR "claimedAt" IS NULL))
);
CREATE UNIQUE INDEX "PrivateUpload_cloudKey_key" ON "PrivateUpload"("cloudKey");

CREATE TABLE "PrivateCloudDeletion" (
  "key" TEXT NOT NULL,
  "resourceType" TEXT NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PrivateCloudDeletion_pkey" PRIMARY KEY ("key")
);
CREATE INDEX "PrivateCloudDeletion_nextAttemptAt_key_idx" ON "PrivateCloudDeletion"("nextAttemptAt", "key");

-- Keep the storage key after a draft is removed, including cascade deletes.
-- Give an in-flight upload time to settle before a worker tries to remove it.
CREATE FUNCTION virexo_queue_private_cloud_deletion() RETURNS trigger AS $$
BEGIN
  IF OLD."cloudKey" IS NOT NULL THEN
    INSERT INTO "PrivateCloudDeletion" ("key", "resourceType", "nextAttemptAt")
    VALUES (OLD."cloudKey", OLD."cloudResourceType",
      CURRENT_TIMESTAMP + CASE WHEN OLD."cloudFormat" IS NULL THEN INTERVAL '2 minutes' ELSE INTERVAL '0 seconds' END)
    ON CONFLICT ("key") DO NOTHING;
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "PrivateUpload_queue_cloud_deletion"
  AFTER DELETE ON "PrivateUpload" FOR EACH ROW
  EXECUTE FUNCTION virexo_queue_private_cloud_deletion();
