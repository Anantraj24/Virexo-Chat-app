package com.virexo.transport

import org.junit.Assume.assumeTrue
import java.nio.file.Files
import java.nio.file.Path
import java.util.Locale
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlin.test.assertFailsWith

class LocalBackendTest {
    @Test fun authenticatesAndSendsViaTheRealLocalApi() {
        val origin = System.getenv("VIREXO_ANDROID_TEST_ORIGIN")
        assumeTrue("Run against the disposable Virexo API only.", origin != null)
        val local = requireNotNull(origin)
        require(local.matches(Regex("http://127\\.0\\.0\\.1:[0-9]{1,5}")))
        val api = VirexoApi(local, allowLocalHttp = true)
        val username = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_USER"))
        val password = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_PASSWORD"))
        val roomId = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_ROOM_ID"))
        assertEquals(AuthMethods(emailCode = true, google = false), api.authMethods())
        val identity = api.login(username, password)
        assertEquals(username, identity.username)
        assertTrue(api.conversations().any { it.id == roomId })
        val key = "synthetic-android-transport-key"
        val first = api.sendText(roomId, "Synthetic Android network test", key)
        val same = api.sendText(roomId, "Synthetic Android network test", key)
        assertEquals(first, same)
        assertEquals(listOf(first), api.recentMessages(roomId).filter { it.content == "Synthetic Android network test" }.map { it.id })
        val queued = PendingText.create(identity.id, roomId, "Synthetic offline item", System.currentTimeMillis())
        val wrong = queued.copy(accountId = "different_account", text = "This must not send")
        assertEquals("SESSION_CHANGED", assertFailsWith<ApiFailure> { api.sendQueuedText(wrong) }.code)
        val replayed = api.sendQueuedText(queued)
        assertEquals(replayed, api.sendQueuedText(queued))
        assertEquals(1, api.recentMessages(roomId).count { it.content == queued.text && it.id == replayed })
        assertTrue(api.recentMessages(roomId).none { it.content == wrong.text })
        val newestPage = api.messagePage(roomId, limit = 1)
        assertEquals(listOf(replayed), newestPage.messages.map { it.id })
        val boundary = assertNotNull(newestPage.next)
        assertEquals(replayed, boundary.messageId)
        val olderPage = api.messagePage(roomId, olderThan = boundary, limit = 1)
        assertEquals(listOf(first), olderPage.messages.map { it.id })
        assertNull(olderPage.next)
        val reply = api.sendReply(identity.id, roomId, first, "Synthetic reply", "synthetic-reply-key")
        assertEquals(reply, api.sendReply(identity.id, roomId, first, "Synthetic reply", "synthetic-reply-key"))
        assertEquals(first, api.recentMessages(roomId).single { it.id == reply }.replyToId)

        val peerTransport = VirexoApi(local, allowLocalHttp = true)
        val peerAccount = peerTransport.login(requireNotNull(System.getenv("VIREXO_ANDROID_TEST_PEER_USER")), password)
        assertEquals("SESSION_CHANGED", assertFailsWith<ApiFailure> {
            peerTransport.editText(identity.id, reply, "wrong account")
        }.code)
        assertEquals(403, assertFailsWith<ApiFailure> {
            peerTransport.editText(peerAccount.id, reply, "not the sender")
        }.status)
        assertEquals(403, assertFailsWith<ApiFailure> {
            peerTransport.deleteForEveryone(peerAccount.id, reply)
        }.status)
        assertEquals(first, peerTransport.recentMessages(roomId).single { it.id == reply }.replyToId)
        assertEquals(0, peerTransport.markRead(peerAccount.id, roomId).unreadCount)
        assertEquals("read", api.recentMessages(roomId).single { it.id == reply }.status)
        val edited = api.editText(identity.id, reply, "Synthetic edited reply")
        assertTrue(edited.edited)
        assertEquals(first, edited.replyToId)
        assertEquals("Synthetic edited reply", peerTransport.recentMessages(roomId).single { it.id == reply }.content)
        val deleted = api.deleteForEveryone(identity.id, reply)
        assertTrue(deleted.deleted)
        assertEquals("", deleted.content)
        val remoteDeleted = peerTransport.recentMessages(roomId).single { it.id == reply }
        assertTrue(remoteDeleted.deleted)
        assertEquals("", remoteDeleted.content)
        assertEquals(404, assertFailsWith<ApiFailure> {
            api.sendReply(identity.id, roomId, reply, "Reply to deleted message", "deleted-parent-key")
        }.status)
        assertTrue(peerTransport.recentMessages(roomId).none { it.content == "Reply to deleted message" })
        peerTransport.logout()
        if (System.getenv("VIREXO_ANDROID_TEST_PUSH") == "true") {
            assertEquals(false, api.androidInstallationRegistered())
            assertTrue(api.registerAndroidInstallation("SyntheticVirexoFid${java.util.UUID.randomUUID().toString().replace("-", "")}"))
            assertTrue(api.androidInstallationRegistered())
            api.revokeAndroidInstallation()
            assertEquals(false, api.androidInstallationRegistered())
        }
        val sessions = api.loginSessions()
        val active = sessions.single { it.current }
        assertTrue(active.expiresAt.isAfter(active.rotatedAt))
        val remoteId = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_OTHER_SESSION"))
        val unrelatedId = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_PEER_SESSION"))
        assertTrue(sessions.any { it.id == remoteId && !it.current })
        assertTrue(sessions.none { it.id == unrelatedId })
        assertEquals(404, assertFailsWith<ApiFailure> { api.revokeLoginSession(unrelatedId) }.status)
        assertEquals(false, api.revokeLoginSession(remoteId))
        assertTrue(api.loginSessions().none { it.id == remoteId })
        assertEquals(active.id, api.loginSessions().single { it.current }.id)

        val second = VirexoApi(local, allowLocalHttp = true)
        second.login(username, password)
        assertTrue(second.loginSessions().any { it.id == active.id && !it.current })
        api.logoutAll()
        assertEquals("SIGN_IN_REQUIRED", assertFailsWith<ApiFailure> { api.conversations() }.code)
        assertEquals(401, assertFailsWith<ApiFailure> { second.conversations() }.status)
        assertEquals("SIGN_IN_REQUIRED", assertFailsWith<ApiFailure> { second.conversations() }.code)

        api.login(username, password)
        val current = api.loginSessions().single { it.current }
        assertTrue(api.revokeLoginSession(current.id))
        assertEquals("SIGN_IN_REQUIRED", assertFailsWith<ApiFailure> { api.conversations() }.code)

        // Actual local OTP API and the guarded mailbox capture the provider request,
        // without contacting Brevo or storing credentials in the transport.
        val ownerEmail = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_OWNER_EMAIL"))
        val peerEmail = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_PEER_EMAIL"))
        val peerName = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_PEER_USER"))
        val mailbox = Path.of(requireNotNull(System.getenv("VIREXO_ANDROID_TEST_MAILBOX")))
        val peerMailbox = Path.of(requireNotNull(System.getenv("VIREXO_ANDROID_TEST_PEER_MAILBOX")))
        val original = api.requestEmailCode("  ${ownerEmail.uppercase(Locale.ROOT)}  ")
        assertEquals(ownerEmail, original.email)
        repeat(80) {
            if (!Files.exists(mailbox)) Thread.sleep(100)
        }
        assertTrue(Files.exists(mailbox), "Synthetic provider did not capture the requested code")
        val code = Files.readString(mailbox).trim()
        assertTrue(code.matches(Regex("[0-9]{6}")))

        // An attempt created before an explicit password login must not switch that account.
        val peerIdentity = api.login(peerName, password)
        val peerCurrent = api.loginSessions().single { it.current }.id
        assertEquals("EMAIL_CODE_REQUEST_CHANGED", assertFailsWith<ApiFailure> { api.verifyEmailCode(original, code) }.code)
        val wrongAccountAttempt = api.requestEmailCode(peerEmail)
        assertEquals("INVALID_EMAIL_CODE", assertFailsWith<ApiFailure> { api.verifyEmailCode(wrongAccountAttempt, code) }.code)
        assertTrue(!Files.exists(peerMailbox), "Unverified account must not receive a code")
        assertEquals(peerName, peerIdentity.username)
        assertEquals(peerCurrent, api.loginSessions().single { it.current }.id)
        api.logout()

        // Wrong-code failure does not create a session; replacing or cancelling an attempt
        // invalidates the old handle. The server cooldown leaves the original code valid.
        val firstAttempt = api.requestEmailCode(ownerEmail)
        val incorrect = (if (code[0] == '0') "1" else "0") + code.substring(1)
        assertEquals("INVALID_EMAIL_CODE", assertFailsWith<ApiFailure> { api.verifyEmailCode(firstAttempt, incorrect) }.code)
        assertEquals("SIGN_IN_REQUIRED", assertFailsWith<ApiFailure> { api.conversations() }.code)
        val replacement = api.requestEmailCode(ownerEmail)
        assertEquals("EMAIL_CODE_REQUEST_CHANGED", assertFailsWith<ApiFailure> { api.verifyEmailCode(firstAttempt, code) }.code)
        api.cancelEmailCode()
        assertEquals("EMAIL_CODE_REQUEST_CHANGED", assertFailsWith<ApiFailure> { api.verifyEmailCode(replacement, code) }.code)
        val finalAttempt = api.requestEmailCode(ownerEmail)
        assertEquals(identity.id, api.verifyEmailCode(finalAttempt, code).id)
        val otpSession = api.loginSessions().single { it.current }.id
        assertTrue(api.conversations().any { it.id == roomId })
        assertEquals("EMAIL_CODE_REQUEST_CHANGED", assertFailsWith<ApiFailure> { api.verifyEmailCode(finalAttempt, code) }.code)
        val replayAttempt = api.requestEmailCode(ownerEmail)
        assertEquals("INVALID_EMAIL_CODE", assertFailsWith<ApiFailure> { api.verifyEmailCode(replayAttempt, code) }.code)
        assertEquals(otpSession, api.loginSessions().single { it.current }.id)
        api.logout()
        assertEquals("SIGN_IN_REQUIRED", assertFailsWith<ApiFailure> { api.conversations() }.code)

    }
}
