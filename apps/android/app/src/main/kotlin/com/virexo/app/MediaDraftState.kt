package com.virexo.app

import com.virexo.transport.PrivateDraft
import java.util.UUID

internal data class MediaDraftState(
    val draft: PrivateDraft,
    val attempt: SendAttempt? = null,
) {
    data class SendAttempt(val key: String, val caption: String)

    fun matches(account: String?, room: String?): Boolean =
        account == draft.accountId && room == draft.conversationId

    fun prepare(caption: String): MediaDraftState =
        if (attempt != null) this else copy(attempt = SendAttempt(UUID.randomUUID().toString(), caption.trim().take(2000)))
}
