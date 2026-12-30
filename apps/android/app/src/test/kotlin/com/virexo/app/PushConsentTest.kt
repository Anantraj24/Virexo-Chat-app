package com.virexo.app

import org.junit.Assert.*
import org.junit.Test

class PushConsentTest {
    private val login = "00000000-0000-4000-8000-000000000001"
    private val epoch = "00000000-0000-4000-8000-000000000002"
    private val opted = PushConsent("account", login, epoch, confirmed = true)

    @Test fun notificationRequiresExactSessionCurrentOptInPermissionAndProviderConfirmation() {
        assertTrue(PushConsent.canNotify(opted, "account", login, epoch, true, true, false))
        assertFalse(PushConsent.canNotify(null, "account", login, epoch, true, true, false))
        assertFalse(PushConsent.canNotify(opted, "different", login, epoch, true, true, false))
        assertFalse(PushConsent.canNotify(opted, "account", epoch, epoch, true, true, false))
        assertFalse(PushConsent.canNotify(opted, "account", login, login, true, true, false))
        assertFalse(PushConsent.canNotify(opted.copy(confirmed = false), "account", login, epoch, true, true, false))
        assertFalse(PushConsent.canNotify(opted, "account", login, epoch, false, true, false))
        assertFalse(PushConsent.canNotify(opted, "account", login, epoch, true, false, false))
        assertFalse(PushConsent.canNotify(opted, "account", login, epoch, true, true, true))
    }

    @Test fun validatesScopeAndFirebaseInstallationIdentifierBeforeScheduling() {
        assertTrue(PushConsent.valid("account", login, epoch))
        assertFalse(PushConsent.valid("bad account", login, epoch))
        assertFalse(PushConsent.valid("account", "bad", epoch))
        assertTrue(PushConsent.validFid("SyntheticFcmInstallation01"))
        assertFalse(PushConsent.validFid("short"))
        assertFalse(PushConsent.validFid(null))
    }
}
