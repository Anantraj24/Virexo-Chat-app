BEGIN;
CREATE UNIQUE INDEX "message_send_key_unique" ON "Message"("conversationId", "senderId", "idempotencyKey");
DROP INDEX "Message_idempotencyKey_key";
COMMIT;
