package com.virexo.transport

import org.junit.Assume.assumeTrue
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull

class SyncedDraftTest {
    @Test fun revisionConflictAndAccountIsolationAcrossThreeRealLocalSessions() {
        val origin = System.getenv("VIREXO_ANDROID_TEST_ORIGIN")
        assumeTrue("Disposable API only", origin != null)
        val local = requireNotNull(origin)
        require(local.matches(Regex("http://127\\.0\\.0\\.1:[0-9]{1,5}")))
        val username = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_USER"))
        val peerName = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_PEER_USER"))
        val password = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_PASSWORD"))
        val chat = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_ROOM_ID"))
        val a = VirexoApi(local, allowLocalHttp = true)
        val second = VirexoApi(local, allowLocalHttp = true)
        val b = VirexoApi(local, allowLocalHttp = true)
        val owner = a.login(username, password)
        assertEquals(owner.id, second.login(username, password).id)
        val peer = b.login(peerName, password)
        try {
            val initial = a.syncedDraft(owner.id, chat)
            val stale = second.syncedDraft(owner.id, chat)
            assertEquals(initial, stale)
            val saved = a.saveSyncedDraft(initial, "Synthetic draft, not a sent message")
            assertEquals(saved, second.syncedDraft(owner.id, chat))
            assertEquals(initial.revision + 1, saved.revision)
            assertEquals(saved, a.saveSyncedDraft(initial, saved.body))
            assertEquals("DRAFT_CONFLICT", assertFailsWith<ApiFailure> {
                second.saveSyncedDraft(stale, "Another device must not overwrite")
            }.code)
            assertEquals(saved, a.syncedDraft(owner.id, chat))
            assertNull(b.syncedDraft(peer.id, chat).body)
            assertEquals("SESSION_CHANGED", assertFailsWith<ApiFailure> { b.saveSyncedDraft(saved, "wrong account") }.code)
            val cleared = second.saveSyncedDraft(saved, null)
            assertNull(cleared.body)
            assertEquals(cleared, a.syncedDraft(owner.id, chat))
            assertEquals(409, assertFailsWith<ApiFailure> { a.saveSyncedDraft(saved, "stale retry") }.status)
        } finally {
            runCatching { a.logout() }
            runCatching { second.logout() }
            runCatching { b.logout() }
        }
    }
}
