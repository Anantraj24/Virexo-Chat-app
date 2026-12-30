package com.virexo.transport

import java.io.IOException
import java.util.UUID

data class PendingText(
    val accountId: String,
    val chatId: String,
    val text: String,
    val sendKey: String,
    val createdAtMillis: Long,
    val retryAtMillis: Long,
    val attempts: Int = 0,
    val replyToId: String? = null,
) {
    init {
        require(accountId.matches(Regex("[a-zA-Z0-9_-]{1,128}")))
        require(chatId.matches(Regex("[a-zA-Z0-9_-]{1,128}")))
        require(text.isNotBlank() && text.length <= 2000)
        require(sendKey.matches(Regex("[a-zA-Z0-9_-]{1,100}")))
        require(replyToId == null || replyToId.matches(Regex("[a-zA-Z0-9_-]{1,128}")))
        require(createdAtMillis >= 0 && retryAtMillis >= createdAtMillis && attempts in 0..8)
    }

    companion object {
        fun create(accountId: String, chatId: String, text: String, nowMillis: Long, replyToId: String? = null): PendingText =
            PendingText(accountId, chatId, text, UUID.randomUUID().toString(), nowMillis, nowMillis, replyToId = replyToId)
    }
}

sealed interface DeliveryOutcome {
    data class Acknowledged(val serverMessageId: String) : DeliveryOutcome
    data class Deferred(val nextAttempt: PendingText) : DeliveryOutcome
    data class NeedsReview(val code: String) : DeliveryOutcome
}

/** The store must scope queries by account and apply outcomes atomically only to the expected row version. */
interface TextOutboxStore {
    /** Return the oldest unresolved rows for the account, including rows waiting for retry. */
    fun pending(accountId: String, limit: Int): List<PendingText>
    fun apply(expected: PendingText, outcome: DeliveryOutcome): Boolean
}

data class DrainResult(val acknowledged: Int, val deferred: Int, val needsReview: Int, val signInRequired: Boolean)

class TextOutbox(
    private val store: TextOutboxStore,
    private val send: (PendingText) -> String,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    /** Call off the Android main thread; schedule the next run separately. */
    fun drain(accountId: String, limit: Int = 20): DrainResult {
        require(accountId.isNotBlank() && limit in 1..50)
        val now = clock()
        val sameRoomDeferred = mutableSetOf<String>()
        var sent = 0
        var deferred = 0
        var review = 0
        val rows = store.pending(accountId, limit)
            .asSequence().filter { it.accountId == accountId }
            .sortedWith(compareBy<PendingText> { it.createdAtMillis }.thenBy { it.sendKey }).take(limit)
        for (pending in rows) {
            if (pending.chatId in sameRoomDeferred) continue
            if (pending.retryAtMillis > now) {
                sameRoomDeferred.add(pending.chatId)
                continue
            }
            val result = try {
                DeliveryOutcome.Acknowledged(send(pending))
            } catch (_: IOException) {
                nextAttempt(pending, now, "NETWORK_UNAVAILABLE")
            } catch (failure: ApiFailure) {
                if (failure.status == 401) return DrainResult(sent, deferred, review, true)
                if (failure.status == 0 || failure.status in 200..299 || failure.status == 408 ||
                    failure.status == 429 || failure.status in 500..599
                ) nextAttempt(pending, now, failure.code)
                else DeliveryOutcome.NeedsReview(failure.code)
            }
            if (result is DeliveryOutcome.Deferred) sameRoomDeferred.add(pending.chatId)
            if (!store.apply(pending, result)) continue
            when (result) {
                is DeliveryOutcome.Acknowledged -> sent++
                is DeliveryOutcome.Deferred -> deferred++
                is DeliveryOutcome.NeedsReview -> review++
            }
        }
        return DrainResult(sent, deferred, review, false)
    }

    private fun nextAttempt(pending: PendingText, now: Long, code: String): DeliveryOutcome {
        if (pending.attempts >= 7) return DeliveryOutcome.NeedsReview(code)
        val delay = (1_000L shl pending.attempts).coerceAtMost(60_000L)
        return DeliveryOutcome.Deferred(pending.copy(attempts = pending.attempts + 1, retryAtMillis = now + delay))
    }
}
