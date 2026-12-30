package com.virexo.app

import android.database.sqlite.SQLiteDatabase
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
        val first = PendingText.create("alice", "chat_1", "Fixture", 10, replyToId = "parent_1")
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

    @Test
    fun migratesVersionOneWithoutLosingRowsAndReviewsOnlyOwningAccount() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val name = "test-v1-${UUID.randomUUID()}.db"
        val path = context.getDatabasePath(name)
        path.parentFile?.mkdirs()
        try {
            SQLiteDatabase.openOrCreateDatabase(path, null).use { old ->
                old.execSQL("""
                    CREATE TABLE text_outbox (
                        accountId TEXT NOT NULL, chatId TEXT NOT NULL, text TEXT NOT NULL,
                        sendKey TEXT NOT NULL, createdAtMillis INTEGER NOT NULL, retryAtMillis INTEGER NOT NULL,
                        attempts INTEGER NOT NULL, reviewCode TEXT,
                        PRIMARY KEY(accountId, sendKey)
                    )
                """.trimIndent())
                old.execSQL("INSERT INTO text_outbox VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    arrayOf("alice", "chat_1", "Legacy", "legacy-key", 10L, 10L, 0, null))
                old.version = 1
            }
            RoomTextOutbox(context, name).let { upgraded ->
                try {
                    val legacy = upgraded.pending("alice", 20).single()
                    assertEquals("legacy-key", legacy.sendKey)
                    assertEquals("Legacy", legacy.text)
                    assertEquals(null, legacy.replyToId)
                    val reply = PendingText.create("alice", "chat_1", "Reply", 20, replyToId = "parent_1")
                    upgraded.enqueue(reply)
                    assertTrue(upgraded.apply(reply, DeliveryOutcome.NeedsReview("NOT_A_MEMBER")))
                    assertEquals(2, upgraded.count("alice"))
                    assertEquals(1, upgraded.pendingCount("alice"))
                    assertEquals(0, upgraded.pendingCount("bob"))
                    assertEquals(listOf(legacy), upgraded.pending("alice", 20))
                    assertEquals("NOT_A_MEMBER", upgraded.snapshot("alice").single { it.pending.sendKey == reply.sendKey }.reviewCode)
                    assertTrue(upgraded.snapshot("bob").isEmpty())
                    assertFalse(upgraded.retry("bob", reply.sendKey, 30))
                    assertFalse(upgraded.discard("bob", reply.sendKey))
                    assertTrue(upgraded.retry("alice", reply.sendKey, 30))
                    val retried = upgraded.pending("alice", 20).single { it.sendKey == reply.sendKey }
                    assertEquals("parent_1", retried.replyToId)
                    assertEquals(reply.sendKey, retried.sendKey)
                    assertTrue(upgraded.discard("alice", reply.sendKey))
                    assertEquals(1, upgraded.count("alice"))
                } finally {
                    upgraded.close()
                }
            }
        } finally {
            context.deleteDatabase(name)
        }
    }
}
