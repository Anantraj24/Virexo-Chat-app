package com.virexo.transport

import org.junit.Assume.assumeTrue
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

class SharedMediaTransportTest {
    @Test fun listsPagesDownloadsAndRevokesPrivateConversationMedia() {
        val origin = System.getenv("VIREXO_ANDROID_TEST_ORIGIN")
        assumeTrue("Disposable API only", origin != null)
        val local = requireNotNull(origin)
        require(local.matches(Regex("http://127\\.0\\.0\\.1:[0-9]{1,5}")))
        val password = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_PASSWORD"))
        val owner = VirexoApi(local, allowLocalHttp = true)
        val peer = VirexoApi(local, allowLocalHttp = true)
        val outsider = VirexoApi(local, allowLocalHttp = true)
        val a = owner.login(requireNotNull(System.getenv("VIREXO_ANDROID_TEST_USER")), password)
        val b = peer.login(requireNotNull(System.getenv("VIREXO_ANDROID_TEST_PEER_USER")), password)
        val c = outsider.login(requireNotNull(System.getenv("VIREXO_ANDROID_TEST_OUTSIDER_USER")), password)
        try {
            val room = owner.createGroup(a.id, "Shared media transport fixture", "", listOf(b.id)).id
            val png = java.util.Base64.getDecoder().decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lGQAAAAASUVORK5CYII=")
            val drafts = (1..2).map { owner.uploadPrivateDraft(a.id, room, "gallery-$it.png", "image/png", png) }
            val first = owner.sendPrivateMessage(a.id, room, "", "gallery-1-fixture", listOf(drafts[0]))
            val second = owner.sendPrivateMessage(a.id, room, "", "gallery-2-fixture", listOf(drafts[1]))
            val complete = peer.sharedMedia(b.id, room, "image")
            assertEquals(setOf(first.id, second.id), complete.files.map { it.messageId }.toSet())
            val page = peer.sharedMedia(b.id, room, "image", limit = 1)
            val older = peer.sharedMedia(b.id, room, "image", assertNotNull(page.next), limit = 1)
            assertEquals(complete.files, page.files + older.files)
            assertEquals(null, older.next)
            assertTrue(peer.sharedMedia(b.id, room, "audio").files.isEmpty())
            assertEquals(404, assertFailsWith<ApiFailure> { outsider.sharedMedia(c.id, room) }.status)
            assertEquals("SESSION_CHANGED", assertFailsWith<ApiFailure> { peer.sharedMedia(a.id, room) }.code)
            assertTrue(peer.readPrivateAttachment(b.id, complete.files.first().attachment).bytes.contentEquals(png))
            owner.deleteForEveryone(a.id, first.id)
            assertEquals(listOf(second.id), peer.sharedMedia(b.id, room).files.map { it.messageId })
            owner.removeGroupMember(a.id, room, b.id)
            assertEquals(404, assertFailsWith<ApiFailure> { peer.sharedMedia(b.id, room) }.status)
            assertEquals(404, assertFailsWith<ApiFailure> { peer.readPrivateAttachment(b.id, second.privateAttachments.single()) }.status)
        } finally {
            listOf(owner, peer, outsider).forEach { runCatching { it.logout() } }
        }
    }
}
