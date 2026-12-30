package com.virexo.transport

import org.junit.Assume.assumeTrue
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class ConversationMuteTransportTest {
    @Test fun preferenceIsPrivateAndSharedAcrossSessionsOnlyWhileMember() {
        val origin = System.getenv("VIREXO_ANDROID_TEST_ORIGIN")
        assumeTrue("Disposable API only", origin != null)
        val local = requireNotNull(origin)
        require(local.matches(Regex("http://127\\.0\\.0\\.1:[0-9]{1,5}")))
        val password = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_PASSWORD"))
        val owner = VirexoApi(local, allowLocalHttp = true)
        val peer = VirexoApi(local, allowLocalHttp = true)
        val peerDevice = VirexoApi(local, allowLocalHttp = true)
        val outsider = VirexoApi(local, allowLocalHttp = true)
        val a = owner.login(requireNotNull(System.getenv("VIREXO_ANDROID_TEST_USER")), password)
        val peerUser = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_PEER_USER"))
        val b = peer.login(peerUser, password)
        assertEquals(b.id, peerDevice.login(peerUser, password).id)
        val c = outsider.login(requireNotNull(System.getenv("VIREXO_ANDROID_TEST_OUTSIDER_USER")), password)
        try {
            val room = owner.createGroup(a.id, "Mute transport fixture", "", listOf(b.id)).id
            assertFalse(peer.conversationMuted(b.id, room))
            assertTrue(peer.setConversationMuted(b.id, room, true))
            assertTrue(peerDevice.conversationMuted(b.id, room))
            assertFalse(owner.conversationMuted(a.id, room))
            assertEquals(404, assertFailsWith<ApiFailure> { outsider.setConversationMuted(c.id, room, true) }.status)
            assertEquals("SESSION_CHANGED", assertFailsWith<ApiFailure> { peer.conversationMuted(a.id, room) }.code)
            assertFalse(peerDevice.setConversationMuted(b.id, room, false))
            assertFalse(peer.conversationMuted(b.id, room))
            owner.removeGroupMember(a.id, room, b.id)
            assertEquals(404, assertFailsWith<ApiFailure> { peer.conversationMuted(b.id, room) }.status)
            assertEquals(404, assertFailsWith<ApiFailure> { peerDevice.setConversationMuted(b.id, room, true) }.status)
        } finally {
            listOf(owner, peer, peerDevice, outsider).forEach { runCatching { it.logout() } }
        }
    }
}
