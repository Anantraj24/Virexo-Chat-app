package com.virexo.transport

import org.junit.Assume.assumeTrue
import kotlin.test.Test
import kotlin.test.assertEquals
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
        if (System.getenv("VIREXO_ANDROID_TEST_PUSH") == "true") {
            assertEquals(false, api.androidInstallationRegistered())
            assertTrue(api.registerAndroidInstallation("SyntheticVirexoFid${java.util.UUID.randomUUID().toString().replace("-", "")}"))
            assertTrue(api.androidInstallationRegistered())
            api.revokeAndroidInstallation()
            assertEquals(false, api.androidInstallationRegistered())
        }
        api.logout()
    }
}
