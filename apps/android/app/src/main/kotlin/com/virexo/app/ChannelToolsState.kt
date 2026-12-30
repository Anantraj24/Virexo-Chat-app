package com.virexo.app

import com.virexo.transport.ChannelPoll
import com.virexo.transport.HistoryCursor
import com.virexo.transport.PollPage
import com.virexo.transport.ThreadEntry
import com.virexo.transport.ThreadPage
import java.util.Locale

internal const val MAX_CHANNEL_TOOL_PAGES = 5

internal data class ThreadWindow(
    val accountId: String, val roomId: String, val rootId: String,
    val root: ThreadEntry? = null, val replies: List<ThreadEntry> = emptyList(),
    val next: HistoryCursor? = null, val pages: Int = 0,
) {
    fun scoped(account: String?, room: String?) = accountId == account && roomId == room
    fun clear() = copy(root = null, replies = emptyList(), next = null)
    fun replace(page: ThreadPage): ThreadWindow {
        require(page.root.id == rootId)
        return copy(root = page.root, replies = page.replies, next = page.next, pages = 1)
    }
    fun append(page: ThreadPage, boundary: HistoryCursor): ThreadWindow {
        require(page.root.id == rootId && next == boundary && page.next != boundary && pages in 1 until MAX_CHANNEL_TOOL_PAGES)
        require(page.replies.none { incoming -> replies.any { it.id == incoming.id } })
        return copy(root = page.root, replies = replies + page.replies, next = page.next, pages = pages + 1)
    }
}

internal data class PollWindow(
    val accountId: String, val roomId: String, val polls: List<ChannelPoll>? = null,
    val next: String? = null, val pages: Int = 0, val creationUncertain: Boolean = false,
) {
    fun scoped(account: String?, room: String?) = accountId == account && roomId == room
    fun clear() = copy(polls = null, next = null)
    fun replace(page: PollPage) = copy(polls = page.polls, next = page.nextCursor, pages = 1)
    fun append(page: PollPage, boundary: String): PollWindow {
        require(next == boundary && page.nextCursor != boundary && pages in 1 until MAX_CHANNEL_TOOL_PAGES)
        require(page.polls.none { incoming -> polls.orEmpty().any { it.id == incoming.id } })
        return copy(polls = polls.orEmpty() + page.polls, next = page.nextCursor, pages = pages + 1)
    }
    fun canVote(pollId: String, optionId: String) = polls.orEmpty().any { it.id == pollId && it.closedAt == null &&
        it.options.any { option -> option.id == optionId } }
    fun canClose(pollId: String, manager: Boolean) = polls.orEmpty().any { it.id == pollId && it.closedAt == null &&
        (manager || it.ownerId == accountId) }

    companion object {
        fun valid(question: String, options: List<String>) =
            question.trim().length in 1..180 && options.size in 2..8 && options.all { it.trim().length in 1..80 } &&
                options.map { it.trim().lowercase(Locale.ROOT) }.distinct().size == options.size
    }
}
