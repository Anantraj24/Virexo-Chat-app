package com.virexo.transport

import org.junit.Assume.assumeTrue
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith

class GroupPushModeTransportTest {
    @Test fun modeIsExplicitAndSharedOnlyAcrossOwnAccountSessions() {
        val origin = System.getenv("VIREXO_ANDROID_TEST_ORIGIN")
        assumeTrue("Disposable API only", origin != null)
        val local = requireNotNull(origin)
        require(local.matches(Regex("http://127\\.0\\.0\\.1:[0-9]{1,5}")))
        val password = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_PASSWORD"))
        val first = VirexoApi(local, allowLocalHttp = true)
        val second = VirexoApi(local, allowLocalHttp = true)
        val other = VirexoApi(local, allowLocalHttp = true)
        val username = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_USER"))
        val account = first.login(username, password)
        assertEquals(account.id, second.login(username, password).id)
        val peer = other.login(requireNotNull(System.getenv("VIREXO_ANDROID_TEST_PEER_USER")), password)
        val original = first.ownGroupPushMode(account.id)
        val peerOriginal = other.ownGroupPushMode(peer.id)
        try {
            assertEquals(GroupPushMode.NONE, original)
            assertEquals(GroupPushMode.MENTIONS, first.setOwnGroupPushMode(account.id, GroupPushMode.MENTIONS))
            assertEquals(GroupPushMode.MENTIONS, second.ownGroupPushMode(account.id))
            assertEquals(peerOriginal, other.ownGroupPushMode(peer.id))
            assertEquals("SESSION_CHANGED", assertFailsWith<ApiFailure> {
                other.setOwnGroupPushMode(account.id, GroupPushMode.ALL)
            }.code)
            assertEquals(GroupPushMode.ALL, second.setOwnGroupPushMode(account.id, GroupPushMode.ALL))
            assertEquals(GroupPushMode.ALL, first.ownGroupPushMode(account.id))
            assertEquals(GroupPushMode.NONE, first.setOwnGroupPushMode(account.id, GroupPushMode.NONE))
            assertEquals(GroupPushMode.NONE, second.ownGroupPushMode(account.id))
        } finally {
            runCatching { first.setOwnGroupPushMode(account.id, original) }
            listOf(first, second, other).forEach { runCatching { it.logout() } }
        }
    }
}
