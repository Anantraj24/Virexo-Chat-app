package com.virexo.app

internal data class PushConsent(val accountId: String, val loginId: String, val epoch: String, val confirmed: Boolean = false) {
    fun matches(account: String?, login: String?, revision: String?) =
        accountId == account && loginId == login && epoch == revision

    companion object {
        fun valid(accountId: String, loginId: String, epoch: String) =
            accountId.matches(Regex("[a-zA-Z0-9_-]{1,128}")) &&
                loginId.matches(Regex("[a-fA-F0-9]{8}(-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}")) &&
                epoch.matches(Regex("[a-fA-F0-9]{8}(-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}"))

        fun validFid(fid: String?) = fid?.matches(Regex("[a-zA-Z0-9_-]{20,128}")) == true
        const val CALL_WAKE_WINDOW_MS = 30_000L
        fun freshCallWake(receivedAt: Long, now: Long): Boolean =
            receivedAt > 0 && now >= receivedAt && now - receivedAt < CALL_WAKE_WINDOW_MS

        fun canNotifyCallId(id: String, lastNotified: String?, expiresAt: Long, now: Long): Boolean =
            id.matches(Regex("[a-zA-Z0-9_-]{1,128}")) && id != lastNotified &&
                expiresAt > now && expiresAt - now <= CALL_WAKE_WINDOW_MS

        fun canNotify(consent: PushConsent?, account: String?, login: String?, epoch: String?,
            serverRegistered: Boolean, permission: Boolean, visible: Boolean): Boolean =
            consent?.matches(account, login, epoch) == true && consent.confirmed &&
                serverRegistered && permission && !visible
    }
}
