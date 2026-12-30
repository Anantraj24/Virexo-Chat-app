package com.virexo.app

import com.virexo.transport.ChatMessage
import com.virexo.transport.PrivateAttachment
import org.junit.Assert.*
import org.junit.Test

class AttachmentTargetTest {
    private val file = PrivateAttachment("file-id", "photo.png", "image", 12)
    private val message = ChatMessage("message", "sender", "", false, privateAttachments = listOf(file))
    private val target = AttachmentTarget("account", "room", "message", file)

    @Test fun requiresCurrentAccountRoomMessageAndExactFile() {
        assertTrue(target.matches("account", "room", listOf(message)))
        assertFalse(target.matches("other", "room", listOf(message)))
        assertFalse(target.matches("account", "other", listOf(message)))
        assertFalse(target.matches("account", "room", emptyList()))
        assertFalse(target.matches("account", "room", listOf(message.copy(deleted = true))))
        assertFalse(target.matches("account", "room", listOf(message.copy(privateAttachments = listOf(file.copy(size = 13))))))
        assertFalse(target.matches("account", "room", listOf(message.copy(id = "different"))))
    }

    @Test fun safeFilenameNeverSuggestsPathTraversalOrControlCharacters() {
        assertEquals("photo.png", target.suggestedFilename())
        val bad = target.copy(attachment = file.copy(filename = "../foo\\bar\u0000.pdf"))
        assertEquals("_foo_bar_.pdf", bad.suggestedFilename())
        assertEquals("attachment", target.copy(attachment = file.copy(filename = "..")).suggestedFilename())
    }
}
