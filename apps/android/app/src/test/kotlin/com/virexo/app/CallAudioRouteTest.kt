package com.virexo.app

import org.junit.Assert.*
import org.junit.Test

class CallAudioRouteTest {
    @Test fun onlyActualPlatformRoutesAreSelectable() {
        val routes = CallAudioRoutePolicy.modern(
            listOf(CallAudioRoute(5, "Bluetooth"), CallAudioRoute(2, "Speaker"), CallAudioRoute(5, "Duplicate"),
                CallAudioRoute(-1, "Invalid"), CallAudioRoute(9, "")),
            CallAudioRoute(2, "Speaker"),
        )
        assertEquals(listOf(-1, 5, 2), routes.choices.map { it.id })
        assertEquals(2, routes.selectedId)
        assertTrue(CallAudioRoutePolicy.mayRequest(routes, 5))
        assertFalse(CallAudioRoutePolicy.mayRequest(routes, 9))
        assertFalse(CallAudioRoutePolicy.mayRequest(routes, -2))
    }

    @Test fun acceptedButUnobservedRequestDoesNotClaimRouteChanged() {
        val routes = CallAudioRoutePolicy.modern(
            listOf(CallAudioRoute(5, "Bluetooth")), CallAudioRoute(2, "Speaker"), "Waiting for the system route.",
        )
        assertEquals("Speaker", routes.selectedLabel)
        assertEquals(2, routes.selectedId)
        assertFalse(CallAudioRoutePolicy.mayRequest(routes, 2))
        assertEquals("Waiting for the system route.", routes.feedback)
    }

    @Test fun legacyDefaultDoesNotClaimEarpieceOrBluetooth() {
        val routes = CallAudioRoutePolicy.legacy(false)
        assertNull(routes.selectedId)
        assertEquals("System route", routes.selectedLabel)
        assertFalse(CallAudioRoutePolicy.mayRequest(routes, 5))
        assertEquals("Speaker", CallAudioRoutePolicy.legacy(true).selectedLabel)
    }
}
