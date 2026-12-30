package com.virexo.transport

import java.io.IOException
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue
import kotlin.test.assertFailsWith

private class MemoryQueue(vararg rows: PendingText) : TextOutboxStore {
    private val queue = rows.associateBy { it.sendKey }.toMutableMap()
    val outcomes = mutableListOf<DeliveryOutcome>()
    var refuseWrites = false
    // Intentionally overbroad, to verify the outbox itself never sends another account's data.
    override fun pending(accountId: String, limit: Int) = queue.values.sortedBy { it.createdAtMillis }.take(limit)
    override fun apply(expected: PendingText, outcome: DeliveryOutcome): Boolean {
        if (refuseWrites || queue[expected.sendKey] != expected) return false
        outcomes += outcome
        if (outcome is DeliveryOutcome.Deferred) queue[expected.sendKey] = outcome.nextAttempt
        else queue.remove(expected.sendKey)
        return true
    }
}

class TextOutboxTest {
    @Test fun preservesKeyAfterLostResponseAndKeepsSameChatInOrderAcrossDrains() {
        var now = 1000L
        val first = PendingText.create("owner", "room", "first", 100, replyToId = "parent_1")
        val next = PendingText.create("owner", "room", "then", 200)
        val other = PendingText.create("guest", "room", "private", 50)
        val elsewhere = PendingText.create("owner", "other-room", "elsewhere", 250)
        val store = MemoryQueue(first, next, other, elsewhere)
        val requests = mutableListOf<String>()
        val replyTargets = mutableListOf<String?>()
        var broken = true
        val queue = TextOutbox(store, { pending ->
            requests += pending.sendKey
            replyTargets += pending.replyToId
            if (pending == first && broken) throw IOException("synthetic lost response")
            "server-${pending.sendKey}"
        }, clock = { now })
        assertEquals(DrainResult(1, 1, 0, false), queue.drain("owner"))
        assertEquals(listOf(first.sendKey, elsewhere.sendKey), requests)
        now += 500
        assertEquals(DrainResult(0, 0, 0, false), queue.drain("owner"))
        now += 600
        broken = false
        assertEquals(DrainResult(2, 0, 0, false), queue.drain("owner"))
        assertEquals(listOf(first.sendKey, elsewhere.sendKey, first.sendKey, next.sendKey), requests)
        assertEquals(listOf("parent_1", null, "parent_1", null), replyTargets)
        assertFailsWith<IllegalArgumentException> { first.copy(replyToId = "../bad") }
    }

    @Test fun distinguishesReauthenticationBackoffAndTerminalErrors() {
        val denied = PendingText.create("owner", "room", "denied", 1)
        val later = PendingText.create("owner", "room", "later", 2)
        val exhausted = PendingText.create("owner", "elsewhere", "try", 3).copy(attempts = 7)
        val store = MemoryQueue(denied, later, exhausted)
        val auth = TextOutbox(store, { throw ApiFailure(401, "SESSION_CHANGED") }, clock = { 20 })
        assertTrue(auth.drain("owner").signInRequired)
        assertTrue(store.outcomes.isEmpty())
        val service = TextOutbox(store, { pending ->
            when (pending.sendKey) {
                denied.sendKey -> throw ApiFailure(403, "NOT_A_MEMBER")
                exhausted.sendKey -> throw ApiFailure(503, "UNAVAILABLE")
                else -> throw ApiFailure(429, "TOO_MANY_REQUESTS")
            }
        }, clock = { 20 })
        val count = service.drain("owner")
        assertFalse(count.signInRequired)
        assertEquals(DrainResult(0, 1, 2, false), count)
        assertEquals(DeliveryOutcome.NeedsReview("NOT_A_MEMBER"), store.outcomes[0])
        assertEquals(later.sendKey, (store.outcomes[1] as DeliveryOutcome.Deferred).nextAttempt.sendKey)
        assertEquals(DeliveryOutcome.NeedsReview("UNAVAILABLE"), store.outcomes[2])
    }

    @Test fun reportsOnlyAnAppliedAcknowledgement() {
        val store = MemoryQueue(PendingText.create("owner", "room", "queued", 1))
        store.refuseWrites = true
        assertEquals(0, TextOutbox(store, { "server-id" }, clock = { 100 }).drain("owner").acknowledged)
    }
}
