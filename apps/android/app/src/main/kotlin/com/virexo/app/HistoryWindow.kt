package com.virexo.app

import com.virexo.transport.ApiFailure
import com.virexo.transport.ChatMessage
import com.virexo.transport.HistoryCursor
import com.virexo.transport.MessagePage

/** Pages are oldest-first. A refresh replaces, rather than merges, older potentially stale data. */
internal object HistoryWindow {
    fun prepend(current: List<ChatMessage>, boundary: HistoryCursor, page: MessagePage): List<ChatMessage> {
        val currentIds = current.mapTo(HashSet()) { it.id }
        val olderIds = page.messages.mapTo(HashSet()) { it.id }
        if (olderIds.size != page.messages.size || currentIds.size != current.size ||
            olderIds.any { it in currentIds } || page.next == boundary ||
            (page.messages.isEmpty() && page.next != null)
        ) throw ApiFailure(0, "INVALID_HISTORY_PAGE")
        return page.messages + current
    }
}
