package com.virexo.transport

import org.junit.Assume.assumeTrue
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue

class AccountClosureTransportTest {
    @Test fun explicitCurrentPasswordAndConfirmedClosureRevokeOnlyTheSyntheticAccount() {
        val origin = System.getenv("VIREXO_ANDROID_TEST_ORIGIN")
        val closureUser = System.getenv("VIREXO_ANDROID_TEST_CLOSURE_USER")
        assumeTrue("Dedicated disposable closure account only", origin != null && closureUser != null)
        val local = requireNotNull(origin)
        require(local.matches(Regex("http://127\\.0\\.0\\.1:[0-9]{1,5}")))
        val username = requireNotNull(closureUser)
        require(username.matches(Regex("native_closure_[a-f0-9]{8}")))
        val password = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_PASSWORD"))
        val first = VirexoApi(local, allowLocalHttp = true)
        val second = VirexoApi(local, allowLocalHttp = true)
        val other = VirexoApi(local, allowLocalHttp = true)
        assertTrue(first.authMethods().accountClosure)
        val account = first.login(username, password)
        assertEquals(account.id, second.login(username, password).id)
        val peer = other.login(requireNotNull(System.getenv("VIREXO_ANDROID_TEST_PEER_USER")), password)
        try {
            assertFailsWith<IllegalArgumentException> { first.closeOwnAccount(account.id, "close", password) }
            val wrong = assertFailsWith<ApiFailure> { first.closeOwnAccount(account.id, "CLOSE ACCOUNT", "wrong_password") }
            assertEquals(401, wrong.status)
            assertEquals("ACCOUNT_CLOSURE_REAUTH_REQUIRED", wrong.code)
            assertEquals(account.id, first.ownProfile(account.id).identity.id)
            assertEquals("SESSION_CHANGED", assertFailsWith<ApiFailure> {
                other.closeOwnAccount(account.id, "CLOSE ACCOUNT", password)
            }.code)
            assertTrue(first.closeOwnAccount(account.id, "CLOSE ACCOUNT", password))
            assertEquals("SIGN_IN_REQUIRED", assertFailsWith<ApiFailure> { first.ownProfile(account.id) }.code)
            assertEquals(401, assertFailsWith<ApiFailure> { second.ownProfile(account.id) }.status)
            assertEquals(401, assertFailsWith<ApiFailure> { first.login(username, password) }.status)
            assertEquals(peer.id, other.ownProfile(peer.id).identity.id)
        } finally {
            listOf(first, second, other).forEach { runCatching { it.logout() } }
        }
    }
}
