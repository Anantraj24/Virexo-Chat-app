package com.virexo.app

import com.virexo.transport.DirectCall

internal object CallOwnership {
    fun ownsMedia(call: DirectCall?, account: String?, requested: Boolean, foreground: Boolean) =
        call?.state == "active" && call.selectedSession && requested && foreground &&
            account != null && account in setOf(call.callerId, call.calleeId)
    fun mayStart(roomIsGroup: Boolean, available: Boolean, foreground: Boolean, socketConnected: Boolean, busy: Boolean) =
        !roomIsGroup && available && foreground && socketConnected && !busy
}
