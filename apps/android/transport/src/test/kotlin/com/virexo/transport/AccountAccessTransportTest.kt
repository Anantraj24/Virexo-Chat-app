package com.virexo.transport

import java.nio.file.Files
import java.nio.file.Path
import org.junit.Assume.assumeTrue
import kotlin.test.*

class AccountAccessTransportTest {
    @Test fun nativeAccountAccessInputValidatesWithoutTruncatingPasswordsOrFetchingLinks() {
        val token = "a".repeat(64)
        assertEquals("valid_user", AccountAccessInput.username(" Valid_User "))
        assertNull(AccountAccessInput.username("wrong name"))
        assertEquals("user@example.test", AccountAccessInput.email(" USER@EXAMPLE.TEST "))
        assertFalse(AccountAccessInput.validPassword("lettersOnly"))
        assertFalse(AccountAccessInput.validPassword("😀".repeat(19) + "1"))
        assertTrue(AccountAccessInput.validPassword("example9"))
        assertEquals(token, AccountAccessInput.resetToken("https://example.test/reset-password?token=$token"))
        assertEquals(token, AccountAccessInput.resetToken(token))
        assertNull(AccountAccessInput.resetToken("https://example.test/reset-password?token=$token&other=1"))
        assertNull(AccountAccessInput.resetToken("https://example.test/unrelated?token=$token"))
    }

    @Test fun signsUpAndResetsViaActualDisposableApiAndSyntheticMailer() {
        val origin = System.getenv("VIREXO_ANDROID_TEST_ORIGIN")
        assumeTrue("Disposable API only", origin != null)
        val local = requireNotNull(origin)
        require(local.matches(Regex("http://127\\.0\\.0\\.1:[0-9]{1,5}")))
        val email = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_SIGNUP_EMAIL"))
        val mailbox = Path.of(requireNotNull(System.getenv("VIREXO_ANDROID_TEST_RESET_MAILBOX")))
        val username = email.substringBefore('@')
        val initialPassword = "SyntheticAccount123!"
        val replacementPassword = "SyntheticNew456!"
        val owner = VirexoApi(local, allowLocalHttp = true)
        val sibling = VirexoApi(local, allowLocalHttp = true)
        val reset = VirexoApi(local, allowLocalHttp = true)
        try {
            val identity = owner.signUp(username, email, initialPassword)
            assertEquals(username, identity.username)
            assertEquals(identity.id, sibling.login(username, initialPassword).id)
            assertEquals("SESSION_CHANGED", assertFailsWith<ApiFailure> { owner.requestPasswordReset(email) }.code)
            reset.requestPasswordReset(email)
            val deadline = System.nanoTime() + java.util.concurrent.TimeUnit.SECONDS.toNanos(15)
            while (!Files.exists(mailbox) && System.nanoTime() < deadline) Thread.sleep(50)
            assertTrue(Files.exists(mailbox), "Synthetic reset delivery must be observed")
            val token = Files.readString(mailbox)
            reset.resetPassword("http://localhost:5173/reset-password?token=$token", replacementPassword)
            assertEquals(401, assertFailsWith<ApiFailure> { owner.ownProfile(identity.id) }.status)
            assertEquals(401, assertFailsWith<ApiFailure> { sibling.ownProfile(identity.id) }.status)
            assertEquals("INVALID_RESET_TOKEN", assertFailsWith<ApiFailure> { reset.resetPassword(token, initialPassword) }.code)
            assertFailsWith<ApiFailure> { reset.login(username, initialPassword) }
            assertEquals(identity.id, reset.login(username, replacementPassword).id)
        } finally {
            listOf(owner, sibling, reset).forEach { runCatching { it.logout() } }
        }
    }
}
