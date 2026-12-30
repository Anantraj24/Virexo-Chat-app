package com.virexo.app

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.virexo.transport.DeliveryOutcome
import com.virexo.transport.PendingText
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.util.UUID

@RunWith(AndroidJUnit4::class)
class RoomTextOutboxTest {
    @Test
    fun persistsSameKeyAndRejectsStaleUpdatesAcrossReopen() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val name = "test-${UUID.randomUUID()}.db"
        val first = PendingText.create("alice", "chat_1", "Fixture", 10)
        val other = PendingText.create("bob", "chat_1", "Other fixture", 12)
        try {
            val initial = RoomTextOutbox(context, name)
            try {
                initial.enqueue(first)
                initial.enqueue(other)
            } finally {
                initial.close()
            }
            val reopened = RoomTextOutbox(context, name)
            try {
                assertEquals(listOf(first), reopened.pending("alice", 20))
                assertEquals(listOf(other), reopened.pending("bob", 20))
                val retry = first.copy(retryAtMillis = 110, attempts = 1)
                assertTrue(reopened.apply(first, DeliveryOutcome.Deferred(retry)))
                assertFalse(reopened.apply(first, DeliveryOutcome.Acknowledged("stale_result")))
                assertEquals(listOf(retry), reopened.pending("alice", 20))
                assertTrue(reopened.apply(retry, DeliveryOutcome.Acknowledged("server_result")))
                assertTrue(reopened.pending("alice", 20).isEmpty())
                assertEquals(listOf(other), reopened.pending("bob", 20))
                reopened.discardAccount("bob")
                assertTrue(reopened.pending("bob", 20).isEmpty())
            } finally {
                reopened.close()
            }
        } finally {
            context.deleteDatabase(name)
        }
    }
}
