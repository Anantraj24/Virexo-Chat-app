package com.virexo.app

import com.virexo.transport.PrivateDraft
import java.time.Instant
import org.junit.Assert.*
import org.junit.Test

class MediaDraftStateTest {
    private val draft = PrivateDraft("a", "room", "ticket", "photo.png", "image", 5, Instant.EPOCH)

    @Test fun matchesOnlyOriginalAccountAndRoom() {
        val state = MediaDraftState(draft)
        assertTrue(state.matches("a", "room"))
        assertFalse(state.matches("b", "room"))
        assertFalse(state.matches("a", "other"))
        assertFalse(state.matches(null, null))
    }

    @Test fun ambiguousRetryPreservesTicketKeyAndCaption() {
        val prepared = MediaDraftState(draft).prepare(" original caption ")
        val retry = prepared.prepare("different")
        assertEquals(draft, retry.draft)
        assertEquals(prepared.attempt, retry.attempt)
        assertEquals("original caption", retry.attempt?.caption)
        assertNotEquals(prepared.attempt?.key, MediaDraftState(draft).prepare("original caption").attempt?.key)
    }
}
