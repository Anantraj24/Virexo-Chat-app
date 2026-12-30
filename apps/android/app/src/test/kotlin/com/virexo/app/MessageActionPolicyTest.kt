package com.virexo.app

import com.virexo.transport.Chat
import com.virexo.transport.ChatMessage
import org.junit.Assert.*
import org.junit.Test

class MessageActionPolicyTest {
    private val member = Chat("room", "Group", false)
    private val owner = member.copy(canPin = true, canManagePins = true)
    private val direct = member.copy(canPin = true)
    private val message = ChatMessage("message", "sender", "text", false)

    @Test fun pinPermissionsFollowServerRoleAndOriginalPinner() {
        assertFalse(MessageActionPolicy.canSetPin("account", member, message))
        assertTrue(MessageActionPolicy.canSetPin("account", owner, message))
        assertTrue(MessageActionPolicy.canSetPin("account", direct, message))
        val pinned = message.copy(pinned = true, pinnedById = "other")
        assertFalse(MessageActionPolicy.canSetPin("account", direct, pinned))
        assertTrue(MessageActionPolicy.canSetPin("other", direct, pinned))
        assertTrue(MessageActionPolicy.canSetPin("account", owner, pinned))
        assertFalse(MessageActionPolicy.canSetPin("account", owner, message.copy(deleted = true)))
    }

    @Test fun displayedReactionChoicesMeetServerLengthLimit() {
        assertTrue(MessageActionPolicy.reactions.keys.all { it.isNotBlank() && it.length <= 2 })
    }
}
