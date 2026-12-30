package com.virexo.transport

data class SyncedDraft(
    val accountId: String,
    val chatId: String,
    val scope: String,
    val revision: Int,
    val body: String?,
)
