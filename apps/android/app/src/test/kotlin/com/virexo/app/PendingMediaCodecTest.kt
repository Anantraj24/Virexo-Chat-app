package com.virexo.app

import com.virexo.transport.PrivateDraft
import java.time.Instant
import org.junit.Assert.*
import org.junit.Test

class PendingMediaCodecTest {
    private val draft = PrivateDraft("account_a", "room_a", "ticket_a", "photo.png", "image", 5, Instant.EPOCH)

    @Test fun restoresExactKeyCaptionAndTicketEvenWhenDraftExpires() {
        val prepared = MediaDraftState(draft).prepare(" original caption ")
        val encoded = PendingMediaCodec.encode(prepared)
        val recovered = PendingMediaCodec.decode(encoded, draft.accountId, draft.conversationId)
        assertEquals(prepared, recovered)
        assertEquals(prepared.attempt, recovered.prepare("different caption").attempt)
        // An expired draft can still reconcile an already-committed idempotent send.
        assertEquals(Instant.EPOCH, recovered.draft.expiresAt)
    }

    @Test fun retainsAnUnsentTicketAndAllowsOnlyItsFirstSendAttemptTransition() {
        val selected = MediaDraftState(draft)
        val restored = PendingMediaCodec.decode(PendingMediaCodec.encode(selected), draft.accountId, draft.conversationId)
        assertEquals(selected, restored)
        assertNull(restored.attempt)
        val attempted = restored.prepare("caption")
        assertTrue(PendingMediaCodec.mayReplace(restored, attempted))
        assertTrue(PendingMediaCodec.mayReplace(attempted, attempted))
        assertFalse(PendingMediaCodec.mayReplace(attempted, restored))
        assertFalse(PendingMediaCodec.mayReplace(attempted, restored.prepare("other")))
        assertFalse(PendingMediaCodec.mayReplace(restored, restored.copy(draft = draft.copy(id = "new_ticket"))))
    }

    @Test fun readsTheOriginalVersionOneAttemptReceipt() {
        val legacy = java.io.ByteArrayOutputStream().let { buffer ->
            java.io.DataOutputStream(buffer).use { out ->
                out.writeInt(1)
                for (field in listOf(draft.accountId, draft.conversationId, draft.id, draft.filename, draft.type)) out.writeUTF(field)
                out.writeInt(draft.size)
                out.writeUTF(draft.expiresAt.toString())
                out.writeUTF("legacy_key")
                out.writeUTF("legacy caption")
            }
            buffer.toByteArray()
        }
        assertEquals(MediaDraftState(draft, MediaDraftState.SendAttempt("legacy_key", "legacy caption")),
            PendingMediaCodec.decode(legacy, draft.accountId, draft.conversationId))
    }

    @Test fun rejectsWrongScopeMalformedVersionTrailingBytesAndUnsafeDraft() {
        val prepared = MediaDraftState(draft).prepare("caption")
        val encoded = PendingMediaCodec.encode(prepared)
        fun rejects(block: () -> Unit) {
            var rejected = false
            try { block() } catch (_: Exception) { rejected = true }
            assertTrue(rejected)
        }
        rejects { PendingMediaCodec.decode(encoded, "account_b", draft.conversationId) }
        rejects { PendingMediaCodec.decode(encoded, draft.accountId, "room_b") }
        rejects { PendingMediaCodec.decode(encoded + 0.toByte(), draft.accountId, draft.conversationId) }
        rejects { PendingMediaCodec.decode(encoded.copyOf().also { it[3] = 3 }, draft.accountId, draft.conversationId) }
        rejects { PendingMediaCodec.encode(prepared.copy(draft = draft.copy(filename = "../unsafe"))) }
        rejects { PendingMediaCodec.encode(prepared.copy(draft = draft.copy(size = 10 * 1024 * 1024 + 1))) }
    }
}
