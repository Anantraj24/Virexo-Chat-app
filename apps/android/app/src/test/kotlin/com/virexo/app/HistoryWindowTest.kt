package com.virexo.app

import com.virexo.transport.ApiFailure
import com.virexo.transport.ChatMessage
import com.virexo.transport.HistoryCursor
import com.virexo.transport.MessagePage
import org.junit.Assert.*
import org.junit.Test

class HistoryWindowTest {
    private fun msg(id: String, content: String = id, deleted: Boolean = false) =
        ChatMessage(id, "sender", content, deleted)
    private val boundary = HistoryCursor("2026-12-01T00:00:00Z", "new")

    @Test fun prependsOlderRowsWithoutTouchingExistingTombstones() {
        val current = listOf(msg("new", "", deleted = true), msg("latest"))
        val old = MessagePage(listOf(msg("older"), msg("old")), null)
        assertEquals(listOf("older", "old", "new", "latest"),
            HistoryWindow.prepend(current, boundary, old).map(ChatMessage::id))
        assertTrue(HistoryWindow.prepend(current, boundary, old)[2].deleted)
        assertEquals(current, HistoryWindow.prepend(current, boundary, MessagePage(emptyList(), null)))
    }

    @Test fun rejectsDuplicatesStalledCursorAndEmptyNonterminalPage() {
        val current = listOf(msg("new", "", deleted = true))
        val invalid = listOf(
            MessagePage(listOf(msg("new", "stale body")), null),
            MessagePage(listOf(msg("old"), msg("old")), null),
            MessagePage(listOf(msg("old")), boundary),
            MessagePage(emptyList(), HistoryCursor("2026-11-01T00:00:00Z", "old")),
        )
        invalid.forEach { page ->
            try {
                HistoryWindow.prepend(current, boundary, page)
                fail("Invalid history page accepted")
            } catch (failure: ApiFailure) {
                assertEquals("INVALID_HISTORY_PAGE", failure.code)
            }
        }
    }
}
