package com.virexo.app

import com.virexo.transport.Chat
import com.virexo.transport.ChatMessage
import org.junit.Assert.*
import org.junit.Test

class ForwardTextStateTest {
    @Test fun targetSelectionAndAttemptPreserveStableKey() {
        val state = ForwardTextState("owner", "source", "message", "Text",
            targets = listOf(Chat("source", "Source", false), Chat("target", "Target", false), Chat("blocked", "Blocked", true)))
        assertNull(state.choose("source").key)
        assertNull(state.choose("blocked").key)
        val chosen = state.choose("target")
        assertNotNull(chosen.key)
        assertEquals(chosen.key, chosen.choose("target").key)
        val attempted = chosen.copy(attempted = true, uncertain = true)
        assertEquals(attempted, attempted.choose("source"))
    }
    @Test fun sourceMustStillBeVisibleAndTextOnly() {
        val state = ForwardTextState("owner", "source", "message", "Text")
        val message = ChatMessage("message", "peer", "Text", false)
        assertTrue(state.matches("owner", "source", listOf(message)))
        assertFalse(state.matches("other", "source", listOf(message)))
        assertFalse(state.matches("owner", "other", listOf(message)))
        assertFalse(state.matches("owner", "source", listOf(message.copy(hasAnyAttachments = true))))
        assertFalse(state.matches("owner", "source", listOf(message.copy(content = "Changed"))))
        assertFalse(state.matches("owner", "source", listOf(message.copy(deleted = true))))
    }
}
