package com.virexo.app

import com.virexo.transport.ChatMessage
import com.virexo.transport.PrivateAttachment

/** Export only the currently visible attachment from the original signed-in room. */
internal data class AttachmentTarget(
    val accountId: String,
    val roomId: String,
    val messageId: String,
    val attachment: PrivateAttachment,
) {
    fun matches(account: String?, room: String?, messages: List<ChatMessage>): Boolean =
        accountId == account && roomId == room && messages.any { message ->
            message.id == messageId && !message.deleted && message.privateAttachments.any { it == attachment }
        }

    fun suggestedFilename(): String {
        val safe = attachment.filename.map { char ->
            if (char.code in 32..126 && char !in setOf('/', '\\', ':', '*', '?', '"', '<', '>', '|')) char else '_'
        }.joinToString("").trim().trim('.').take(160).trim()
        return safe.ifBlank { "attachment" }
    }
}
