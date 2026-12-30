package com.virexo.app

import com.virexo.transport.Chat
import com.virexo.transport.ChatMessage
import com.virexo.transport.PrivateAttachment
import com.virexo.transport.MessageReaction
import java.time.Instant
import org.junit.Assert.*
import org.junit.Test

class HistoryCacheCodecTest {
    private val room = Chat("room", "Private chat", false, true, canPin = true, canManagePins = true)
    private fun message(id: String, deleted: Boolean = false) = ChatMessage(id, "sender",
        "Private text", deleted, pinned = true, reactions = listOf(MessageReaction("sender", "👍")),
        privateAttachments = listOf(PrivateAttachment("a", "private.png", "image", 22)),
        status = "read", senderName = "Sender", createdAt = Instant.ofEpochMilli(10))

    @Test fun retainsOnlyBoundedTextAndDropsSensitiveActionMetadata() {
        val rows = (0..49).map { message("m$it", it == 49) }
        val result = HistoryCacheCodec.readHistory(HistoryCacheCodec.history(room, rows, 20))
        assertEquals(40, result.messages.size)
        assertEquals("m10", result.messages.first().id)
        assertEquals("", result.messages.last().content)
        assertTrue(result.messages.last().deleted)
        assertFalse(result.room.canPin)
        assertFalse(result.room.canManagePins)
        assertTrue(result.room.canPost)
        for (row in result.messages) {
            assertTrue(row.privateAttachments.isEmpty())
            assertTrue(row.reactions.isEmpty())
            assertFalse(row.pinned)
            assertNull(row.status)
        }
    }

    @Test fun rejectsMalformedOrCrossScopeDataAndCapsInbox() {
        val data = HistoryCacheCodec.inbox((0..49).map { room.copy(id = "r$it") })
        assertEquals(40, HistoryCacheCodec.readInbox(data).size)
        assertThrows(IllegalArgumentException::class.java) { HistoryCacheCodec.readInbox(data + byteArrayOf(0)) }
        assertThrows(IllegalArgumentException::class.java) { HistoryCacheCodec.readInbox(byteArrayOf(0, 0, 0, 2, 0, 0, 0, 0)) }
        assertThrows(IllegalArgumentException::class.java) { HistoryCacheCodec.readHistory(HistoryCacheCodec.history(room, listOf(message("same"), message("same")), 20)) }
    }
}
