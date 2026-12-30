package com.virexo.transport

import org.junit.Assume.assumeTrue
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class DirectContactTransportTest {
    @Test fun privateOwnBlockSynchronizesAcrossSessionsAndPreservesGroupAccess() {
        val origin = System.getenv("VIREXO_ANDROID_TEST_ORIGIN")
        assumeTrue("Disposable API only", origin != null)
        val local = requireNotNull(origin)
        require(local.matches(Regex("http://127\\.0\\.0\\.1:[0-9]{1,5}")))
        val password = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_PASSWORD"))
        val owner = VirexoApi(local, allowLocalHttp = true)
        val other = VirexoApi(local, allowLocalHttp = true)
        val peer = VirexoApi(local, allowLocalHttp = true)
        val outsider = VirexoApi(local, allowLocalHttp = true)
        val name = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_USER"))
        val a = owner.login(name, password)
        assertEquals(a.id, other.login(name, password).id)
        val b = peer.login(requireNotNull(System.getenv("VIREXO_ANDROID_TEST_BLOCK_PEER_USER")), password)
        val c = outsider.login(requireNotNull(System.getenv("VIREXO_ANDROID_TEST_OUTSIDER_USER")), password)
        try {
            val room = owner.openDirect(a.id, b.id).chat
            assertEquals(b.id, room.directPeerId)
            assertEquals(a.id, peer.conversationDetails(b.id, room.id).directPeerId)
            val group = owner.createGroup(a.id, "Block parity group", "", listOf(b.id, c.id))
            assertEquals(null, owner.conversationDetails(a.id, group.id).directPeerId)
            assertFalse(owner.ownContactBlocked(a.id, b.id))
            assertTrue(owner.setOwnContactBlocked(a.id, b.id, true))
            assertTrue(other.ownContactBlocked(a.id, b.id))
            assertFalse(peer.ownContactBlocked(b.id, a.id))
            assertTrue(other.ownBlockedContacts(a.id).contacts.any { it.id == b.id })
            assertTrue(peer.ownBlockedContacts(b.id).contacts.none { it.id == a.id })
            assertEquals("SESSION_CHANGED", assertFailsWith<ApiFailure> { peer.ownBlockedContacts(a.id) }.code)
            assertEquals(403, assertFailsWith<ApiFailure> { owner.sendText(room.id, "Blocked outgoing fixture", "block-outgoing-fixture") }.status)
            assertEquals(403, assertFailsWith<ApiFailure> { peer.sendText(room.id, "Blocked incoming fixture", "block-incoming-fixture") }.status)
            assertTrue(peer.sendText(group.id, "Shared groups remain available", "block-group-fixture").isNotBlank())
            assertFalse(other.setOwnContactBlocked(a.id, b.id, false))
            assertFalse(owner.ownContactBlocked(a.id, b.id))
            assertTrue(owner.sendText(room.id, "Unblocked fixture", "block-unblocked-fixture").isNotBlank())
        } finally {
            runCatching { owner.setOwnContactBlocked(a.id, b.id, false) }
            listOf(owner, other, peer, outsider).forEach { runCatching { it.logout() } }
        }
    }
}
