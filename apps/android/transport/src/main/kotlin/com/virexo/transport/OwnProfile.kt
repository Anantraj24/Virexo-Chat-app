package com.virexo.transport

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

data class OwnPrivacy(val showOnlineStatus: Boolean, val showLastSeen: Boolean, val allowDirectMessages: String, val readReceipts: String)
data class OwnProfile(val identity: Identity, val bio: String, val privacy: OwnPrivacy)

sealed interface PrivacyChange {
    data class Online(val visible: Boolean) : PrivacyChange
    data class LastSeen(val visible: Boolean) : PrivacyChange
    data class DirectChats(val audience: String) : PrivacyChange {
        init { require(audience in setOf("everyone", "friends", "none")) }
    }
    data class Receipts(val visible: Boolean) : PrivacyChange
    fun payload(): JsonObject = buildJsonObject {
        when (val change = this@PrivacyChange) {
            is Online -> put("showOnlineStatus", change.visible)
            is LastSeen -> put("showLastSeen", change.visible)
            is DirectChats -> put("allowDirectMessages", change.audience)
            is Receipts -> put("readReceipts", if (change.visible) "everyone" else "nobody")
        }
    }
}
