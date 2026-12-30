package com.virexo.app

import org.junit.Assert.*
import org.junit.Test

class IncomingCallPushPolicyTest {
    @Test fun ringWakeStopsAtThirtySecondsAndRejectsClockRollback() {
        assertTrue(PushConsent.freshCallWake(1_000L, 30_999L))
        assertFalse(PushConsent.freshCallWake(1_000L, 31_000L))
        assertFalse(PushConsent.freshCallWake(1_000L, 999L))
        assertFalse(PushConsent.freshCallWake(0L, 1_000L))
    }

    @Test fun activeCallWakeMustBeUnexpiredBoundedAndNotPreviouslyShown() {
        assertTrue(PushConsent.canNotifyCallId("valid-call-1", null, 40_000L, 10_000L))
        assertFalse(PushConsent.canNotifyCallId("valid-call-1", "valid-call-1", 40_000L, 10_000L))
        assertFalse(PushConsent.canNotifyCallId("valid-call-1", null, 10_000L, 10_000L))
        assertFalse(PushConsent.canNotifyCallId("valid-call-1", null, 40_001L, 10_000L))
        assertFalse(PushConsent.canNotifyCallId("../../escape", null, 40_000L, 10_000L))
    }
}
