package com.virexo.app

import com.virexo.transport.DirectCall
import org.junit.Assert.*
import org.junit.Test

class CallOwnershipTest {
    private val call = DirectCall("call", "room", "caller", "callee", "video", "active",
        10, 30_010, 20, null, null, true)
    @Test fun mediaRequiresExplicitLocalIntentSelectedLoginAndForeground() {
        assertTrue(CallOwnership.ownsMedia(call, "caller", true, true))
        assertTrue(CallOwnership.ownsMedia(call, "callee", true, true))
        assertFalse(CallOwnership.ownsMedia(call, "outsider", true, true))
        assertFalse(CallOwnership.ownsMedia(call.copy(selectedSession = false), "caller", true, true))
        assertFalse(CallOwnership.ownsMedia(call, "caller", false, true))
        assertFalse(CallOwnership.ownsMedia(call, "caller", true, false))
        assertFalse(CallOwnership.ownsMedia(call.copy(state = "ringing"), "caller", true, true))
    }
    @Test fun noGroupOfflineOrUnavailableStart() {
        assertTrue(CallOwnership.mayStart(false, true, true, true, false))
        assertFalse(CallOwnership.mayStart(true, true, true, true, false))
        assertFalse(CallOwnership.mayStart(false, false, true, true, false))
        assertFalse(CallOwnership.mayStart(false, true, false, true, false))
        assertFalse(CallOwnership.mayStart(false, true, true, false, false))
        assertFalse(CallOwnership.mayStart(false, true, true, true, true))
    }
}
