package com.virexo.app

import com.virexo.transport.HistoryCursor
import com.virexo.transport.SearchMessage
import com.virexo.transport.SearchPage

internal data class ConversationSearchState(
    val accountId: String,
    val roomId: String,
    val query: String = "",
    val submittedQuery: String? = null,
    val results: List<SearchMessage>? = null,
    val next: HistoryCursor? = null,
    val revision: Long = 0,
) {
    fun scoped(account: String?, room: String?): Boolean = accountId == account && roomId == room

    fun edit(value: String): ConversationSearchState =
        copy(query = value.take(200), submittedQuery = null, results = null, next = null, revision = revision + 1)

    fun submit(): ConversationSearchState? = query.trim().takeIf(String::isNotBlank)?.let {
        copy(submittedQuery = it, results = null, next = null, revision = revision + 1)
    }

    fun invalidate(): ConversationSearchState = copy(results = null, next = null, revision = revision + 1)

    fun replace(page: SearchPage): ConversationSearchState {
        require(page.messages.all { it.conversationId == roomId } && page.messages.distinctBy { it.id }.size == page.messages.size)
        return copy(results = page.messages, next = page.next)
    }

    fun append(page: SearchPage, requested: HistoryCursor): ConversationSearchState {
        require(next == requested && page.next != requested)
        val previous = results.orEmpty()
        require(page.messages.all { it.conversationId == roomId && rowAbsent(previous, it.id) } &&
            page.messages.distinctBy { it.id }.size == page.messages.size)
        return copy(results = previous + page.messages, next = page.next)
    }

    private fun rowAbsent(rows: List<SearchMessage>, id: String) = rows.none { it.id == id }
}
