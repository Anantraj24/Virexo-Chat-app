package com.virexo.app

import com.virexo.transport.ChatMessage
import com.virexo.transport.ReportTarget
import org.junit.Test
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue

class ReportDraftTest {
    private val visible = ChatMessage("message", "other", "Synthetic", false)
    @Test fun requiresTheOriginalAccountRoomAndVisibleTarget() {
        val draft = ReportDraft("account", "room", ReportTarget.MESSAGE, "message")
        assertTrue(draft.matches("account", "room", listOf(visible)))
        assertFalse(draft.matches("other", "room", listOf(visible)))
        assertFalse(draft.matches("account", "other", listOf(visible)))
        assertFalse(draft.matches("account", "room", listOf(visible.copy(deleted = true))))
    }
    @Test fun verifiesTheConversationOrSenderAndRejectsSelf() {
        assertTrue(ReportDraft("account", "room", ReportTarget.CONVERSATION, "room").matches("account", "room", emptyList()))
        assertTrue(ReportDraft("account", "room", ReportTarget.USER, "other").matches("account", "room", listOf(visible)))
        assertFalse(ReportDraft("account", "room", ReportTarget.USER, "account").matches("account", "room", listOf(visible.copy(senderId = "account"))))
        assertFalse(ReportDraft("account", "room", ReportTarget.USER, "other").matches("account", "room", emptyList()))
    }
}
