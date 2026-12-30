package com.virexo.app

import com.virexo.transport.HistoryCursor
import com.virexo.transport.SearchMessage
import com.virexo.transport.SearchPage
import java.time.Instant
import org.junit.Assert.*
import org.junit.Test

class ConversationSearchPolicyTest {
    private fun row(id: String, room: String = "room") = SearchMessage(id, room, "sender", "text", Instant.EPOCH)
    private val initial = ConversationSearchState("a", "room").edit(" hello ").submit()!!
    private val cursor = HistoryCursor("2026-12-29T00:00:00.000Z", "one")

    @Test fun changingQueryDropsPreviousResultsAndScopeIsAccountBound() {
        val loaded = initial.replace(SearchPage(listOf(row("one")), cursor))
        assertEquals("hello", loaded.submittedQuery)
        assertTrue(loaded.scoped("a", "room"))
        assertFalse(loaded.scoped("b", "room"))
        val edited = loaded.edit("new")
        assertNull(edited.results)
        assertNull(edited.next)
        assertNull(edited.submittedQuery)
        assertNull(loaded.edit(" ").submit())
        assertNull(loaded.invalidate().results)
        assertTrue(loaded.invalidate().revision > loaded.revision)
    }

    @Test fun rejectsCrossRoomDuplicateAndStalledHistory() {
        val loaded = initial.replace(SearchPage(listOf(row("one")), cursor))
        assertThrows(IllegalArgumentException::class.java) { initial.replace(SearchPage(listOf(row("two", "other")), null)) }
        assertThrows(IllegalArgumentException::class.java) { loaded.append(SearchPage(listOf(row("one")), null), cursor) }
        assertThrows(IllegalArgumentException::class.java) { loaded.append(SearchPage(listOf(row("two")), cursor), cursor) }
        assertEquals(listOf("one", "two"), loaded.append(SearchPage(listOf(row("two")), null), cursor).results?.map { it.id })
        assertEquals(listOf("two"), loaded.replace(SearchPage(listOf(row("two")), null)).results?.map { it.id })
    }
}
