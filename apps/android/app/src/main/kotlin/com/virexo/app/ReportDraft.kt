package com.virexo.app

import com.virexo.transport.ChatMessage
import com.virexo.transport.ReportTarget

internal data class ReportDraft(val accountId: String, val roomId: String, val target: ReportTarget, val targetId: String) {
    fun matches(account: String?, room: String?, messages: List<ChatMessage>): Boolean =
        account == accountId && room == roomId && when (target) {
            ReportTarget.CONVERSATION -> targetId == roomId
            ReportTarget.MESSAGE -> messages.any { it.id == targetId && !it.deleted }
            ReportTarget.USER -> targetId != accountId && messages.any { it.senderId == targetId && !it.deleted }
        }
}
