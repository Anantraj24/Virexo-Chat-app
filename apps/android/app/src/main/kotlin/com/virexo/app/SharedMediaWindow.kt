package com.virexo.app

import com.virexo.transport.SharedMediaCursor
import com.virexo.transport.SharedMediaEntry
import com.virexo.transport.SharedMediaPage

internal data class SharedMediaWindow(
    val accountId: String,
    val roomId: String,
    val type: String? = null,
    val entries: List<SharedMediaEntry>? = null,
    val next: SharedMediaCursor? = null,
    val revision: Long = 0,
) {
    fun scoped(account: String?, room: String?) = account == accountId && room == roomId
    fun clear(type: String? = this.type) = copy(type = type, entries = null, next = null, revision = revision + 1)
    fun replace(page: SharedMediaPage) = copy(entries = page.files, next = page.next)
    fun append(page: SharedMediaPage): SharedMediaWindow {
        val rows = (entries.orEmpty() + page.files).distinctBy { it.attachment.id }.take(96)
        return copy(entries = rows, next = page.next.takeIf { rows.size < 96 })
    }
}
