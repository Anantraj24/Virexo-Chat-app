package com.virexo.app

import com.virexo.transport.Chat
import com.virexo.transport.ChatMessage
import java.util.UUID

internal data class ForwardTextState(
    val accountId: String,
    val sourceRoom: String,
    val sourceId: String,
    val text: String,
    val targets: List<Chat> = emptyList(),
    val target: Chat? = null,
    val key: String? = null,
    val attempted: Boolean = false,
    val uncertain: Boolean = false,
) {
    fun matches(account: String?, room: String?, messages: List<ChatMessage>) =
        account == accountId && room == sourceRoom && messages.any {
            it.id == sourceId && !it.deleted && !it.hasAnyAttachments && it.content == text
        }

    fun choose(id: String): ForwardTextState {
        if (attempted) return this
        val chosen = targets.firstOrNull { it.id == id && it.canPost && it.id != sourceRoom } ?: return this
        return if (chosen.id == target?.id) this else copy(target = chosen, key = UUID.randomUUID().toString())
    }
}
