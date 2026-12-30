package com.virexo.transport

import org.junit.Assume.assumeTrue
import java.util.UUID
import kotlin.test.*

class IncomingCallWakeTransportTest {
    @Test fun verifiedIncomingWakeRequiresBoundRegistrationOptInAndLiveUnmutedRing() {
        val origin = System.getenv("VIREXO_ANDROID_TEST_ORIGIN")
        assumeTrue("Disposable API only", origin != null)
        val local = requireNotNull(origin)
        require(local.matches(Regex("http://127\\.0\\.0\\.1:[0-9]{1,5}")))
        val password = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_PASSWORD"))
        val sender = VirexoApi(local, allowLocalHttp = true)
        val recipient = VirexoApi(local, allowLocalHttp = true)
        val otherSession = VirexoApi(local, allowLocalHttp = true)
        val a = sender.login(requireNotNull(System.getenv("VIREXO_ANDROID_TEST_CALLER_USER")), password)
        val b = recipient.login(requireNotNull(System.getenv("VIREXO_ANDROID_TEST_CALLEE_USER")), password)
        assertEquals(b.id, otherSession.login(b.username, password).id)
        val room = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_WAKE_CALL_ROOM"))
        try {
            assertFalse(recipient.ownIncomingCallPush(b.id))
            assertNull(recipient.incomingCallWake(b.id))
            assertTrue(recipient.setOwnIncomingCallPush(b.id, true))
            assertTrue(otherSession.ownIncomingCallPush(b.id))
            assertEquals("SESSION_CHANGED", assertFailsWith<ApiFailure> { recipient.setOwnIncomingCallPush(a.id, true) }.code)
            assertTrue(recipient.registerAndroidInstallation("test-${UUID.randomUUID()}", b.id))
            val call = sender.startCall(a.id, room, "audio")
            assertEquals("ringing", call.state)
            assertNull(sender.incomingCallWake(a.id))
            assertNull(otherSession.incomingCallWake(b.id))
            assertEquals(IncomingCallWake(call.id, call.ringExpiresAt), recipient.incomingCallWake(b.id))
            assertTrue(recipient.setConversationMuted(b.id, room, true))
            assertNull(recipient.incomingCallWake(b.id))
            assertFalse(recipient.setConversationMuted(b.id, room, false))
            assertEquals(call.id, recipient.incomingCallWake(b.id)?.id)
            assertFalse(recipient.setOwnIncomingCallPush(b.id, false))
            assertNull(recipient.incomingCallWake(b.id))
            assertTrue(recipient.setOwnIncomingCallPush(b.id, true))
            assertEquals("ended", recipient.actOnCall(b.id, call.id, CallAction.DECLINE).state)
            assertNull(recipient.incomingCallWake(b.id))
        } finally {
            runCatching { sender.activeCall(a.id)?.let { sender.actOnCall(a.id, it.id, CallAction.CANCEL) } }
            runCatching { recipient.setOwnIncomingCallPush(b.id, false) }
            runCatching { recipient.setConversationMuted(b.id, room, false) }
            runCatching { recipient.revokeAndroidInstallation(b.id) }
            listOf(sender, recipient, otherSession).forEach { runCatching { it.logout() } }
        }
    }
}
