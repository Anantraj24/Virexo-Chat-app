package com.virexo.app

import android.database.sqlite.SQLiteDatabase
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.virexo.transport.Chat
import com.virexo.transport.ChatMessage
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.util.UUID

@RunWith(AndroidJUnit4::class)
class NativeHistoryCacheTest {
    @Test fun encryptedAccountCopiesSurviveRecreationAndRevokedRoomCannotReappear() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val slot = "test-${UUID.randomUUID().toString().take(20)}"
        val id = "fixture_account"
        val room = Chat("fixture_room", "Synthetic room", false)
        val content = "synthetic-cache-plaintext-only-in-memory"
        val messages = listOf(ChatMessage("m1", "fixture_sender", content, false))
        val first = NativeHistoryCache(context, slot)
        try {
            first.saveRoom(id, room, messages, first.generation(id))
            assertNull(first.history(id, room.id))
            first.enable(id)
            first.saveRoom(id, room, messages, first.generation(id))
            assertEquals(content, first.history(id, room.id)?.messages?.single()?.content)
            assertNull(first.history("other_fixture_account", room.id))
            first.close()
            val file = context.getDatabasePath("virexo-history-$slot.db")
            SQLiteDatabase.openDatabase(file.absolutePath, null, SQLiteDatabase.OPEN_READONLY).use { db ->
                db.rawQuery("SELECT ciphertext FROM private_text_cache", null).use { cursor ->
                    assertTrue(cursor.moveToFirst())
                    val encrypted = cursor.getBlob(0)
                    assertFalse(encrypted.decodeToString().contains(content))
                }
            }
            val reopened = NativeHistoryCache(context, slot)
            try {
                assertEquals(content, reopened.history(id, room.id)?.messages?.single()?.content)
                val staleGeneration = reopened.generation(id)
                reopened.blockRoom(id, room.id)
                reopened.invalidateRoom(id, room.id)
                reopened.saveRoom(id, room, messages, staleGeneration)
                assertNull(reopened.history(id, room.id))
                reopened.clear(id)
                assertFalse(reopened.enabled(id))
            } finally { reopened.close() }
        } finally {
            runCatching { first.close() }
            val cleanup = NativeHistoryCache(context, slot)
            try { cleanup.clearAll() } finally { cleanup.close() }
            context.deleteDatabase("virexo-history-$slot.db")
        }
    }
}
