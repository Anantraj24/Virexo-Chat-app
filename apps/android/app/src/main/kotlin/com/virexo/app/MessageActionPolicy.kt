package com.virexo.app

import com.virexo.transport.Chat
import com.virexo.transport.ChatMessage

internal object MessageActionPolicy {
    val reactions = linkedMapOf("👍" to "Like", "❤️" to "Love", "😂" to "Laugh", "😮" to "Surprised")

    fun canSetPin(accountId: String, room: Chat, message: ChatMessage): Boolean =
        !message.deleted && if (message.pinned) {
            room.canManagePins || message.pinnedById == accountId
        } else room.canPin
}
