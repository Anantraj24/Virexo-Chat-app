package com.virexo.app

import com.virexo.transport.ChannelPoll
import com.virexo.transport.HistoryCursor
import com.virexo.transport.Identity
import com.virexo.transport.PollOption
import com.virexo.transport.PollPage
import com.virexo.transport.ThreadEntry
import com.virexo.transport.ThreadPage
import java.time.Instant
import org.junit.Assert.*
import org.junit.Test

class ChannelToolsStateTest {
    private val at = Instant.parse("2026-01-01T00:00:00.000Z")
    private val sender = Identity("author", "author", "Author")
    private fun entry(id: String) = ThreadEntry(id, sender, id, false, false, at, 0)
    private val root = entry("root")
    private val cursor = HistoryCursor("2026-01-01T00:00:00.000Z", "one")
    private fun poll(id: String) = ChannelPoll(id, "Pick", "author", at, null, null,
        listOf(PollOption("yes", "Yes", 0), PollOption("no", "No", 0)))

    @Test fun threadRefreshReplacesDeletedRowsAndValidatesRootAndPagination() {
        val first = ThreadWindow("author", "room", "root").replace(ThreadPage(root, listOf(entry("one")), cursor))
        assertTrue(first.scoped("author", "room"))
        assertFalse(first.scoped("owner", "room"))
        assertThrows(IllegalArgumentException::class.java) { first.append(ThreadPage(root, listOf(entry("one")), null), cursor) }
        assertThrows(IllegalArgumentException::class.java) { first.replace(ThreadPage(entry("wrong"), emptyList(), null)) }
        val later = first.append(ThreadPage(root, listOf(entry("two")), null), cursor)
        assertEquals(2, later.pages)
        assertEquals(listOf("one", "two"), later.replies.map { it.id })
        val refreshed = later.replace(ThreadPage(root.copy(deleted = true, content = ""), listOf(entry("one").copy(deleted = true, content = "")), null))
        assertTrue(refreshed.root!!.deleted)
        assertTrue(refreshed.replies.single().deleted)
        assertNull(later.clear().root)
        assertTrue(later.clear().replies.isEmpty())
    }

    @Test fun pollPermissionAndDistinctOptionsAreScopedAndRefreshRemovesStaleVotes() {
        val first = PollWindow("author", "room").replace(PollPage(listOf(poll("two")), "two"))
        assertTrue(first.canVote("two", "yes"))
        assertTrue(first.canClose("two", false))
        assertFalse(first.copy(accountId = "peer").canClose("two", false))
        assertTrue(first.copy(accountId = "peer").canClose("two", true))
        assertFalse(first.canVote("two", "other"))
        assertThrows(IllegalArgumentException::class.java) { first.append(PollPage(listOf(poll("two")), null), "two") }
        val second = first.append(PollPage(listOf(poll("one")), null), "two")
        val updated = second.replace(PollPage(listOf(poll("two").copy(closedAt = at)), null))
        assertFalse(updated.canVote("two", "yes"))
        assertFalse(updated.canClose("two", true))
        assertFalse(updated.canVote("one", "yes"))
        assertFalse(updated.clear().canVote("two", "yes"))
        assertTrue(PollWindow.valid("Question", listOf("A", "B")))
        assertFalse(PollWindow.valid("Question", listOf(" A", "a ")))
        assertFalse(PollWindow.valid("Question", listOf("A")))
    }
}
