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

    @Test fun rejectsWrongScopeMalformedVersionTrailingBytesAndUnpreparedDraft() {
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
        rejects { PendingMediaCodec.decode(encoded.copyOf().also { it[3] = 2 }, draft.accountId, draft.conversationId) }
        rejects { PendingMediaCodec.encode(MediaDraftState(draft)) }
        rejects { PendingMediaCodec.encode(prepared.copy(draft = draft.copy(filename = "../unsafe"))) }
        rejects { PendingMediaCodec.encode(prepared.copy(draft = draft.copy(size = 10 * 1024 * 1024 + 1))) }
    }
}
