package com.virexo.transport

import org.junit.Assume.assumeTrue
import kotlin.test.*

class ForwardTransportTest {
    @Test fun forwardsCanonicalTextOnceWithStableKeyAndSourceAuthorization() {
        val raw = System.getenv("VIREXO_ANDROID_TEST_ORIGIN")
        assumeTrue("Disposable API only", raw != null)
        val origin = requireNotNull(raw)
        require(origin.matches(Regex("http://127[.]0[.]0[.]1:[0-9]{1,5}")))
        val password = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_PASSWORD"))
        val api = VirexoApi(origin, allowLocalHttp = true)
        val peer = VirexoApi(origin, allowLocalHttp = true)
        val outsider = VirexoApi(origin, allowLocalHttp = true)
        val a = api.login(requireNotNull(System.getenv("VIREXO_ANDROID_TEST_USER")), password)
        val b = peer.login(requireNotNull(System.getenv("VIREXO_ANDROID_TEST_PEER_USER")), password)
        val c = outsider.login(requireNotNull(System.getenv("VIREXO_ANDROID_TEST_OUTSIDER_USER")), password)
        try {
            val source = api.createGroup(a.id, "Synthetic text forward source", "", listOf(b.id))
            val target = api.createGroup(a.id, "Synthetic text forward target", "", listOf(c.id))
            val original = api.sendText(source.id, "Forward this exact text", "synthetic-original-forward")
            val before = api.recentMessages(source.id).single { it.id == original }
            assertFalse(before.hasAnyAttachments)
            val first = api.forwardText(a.id, original, target.id, before.content, "synthetic-stable-forward")
            assertEquals(original, first.forwardedFromId)
            assertEquals(first.id, api.forwardText(a.id, original, target.id, before.content, "synthetic-stable-forward").id)
            assertEquals(listOf(first.id), outsider.recentMessages(target.id).map { it.id })
            assertEquals("FORWARD_SOURCE_CHANGED", assertFailsWith<ApiFailure> {
                api.forwardText(a.id, original, target.id, "Changed content", "synthetic-wrong-forward")
            }.code)
            assertEquals(404, assertFailsWith<ApiFailure> {
                outsider.forwardText(c.id, original, target.id, before.content, "synthetic-no-access-forward")
            }.status)
            assertEquals("SESSION_CHANGED", assertFailsWith<ApiFailure> {
                peer.forwardText(a.id, original, target.id, before.content, "synthetic-wrong-account")
            }.code)
        } finally {
            runCatching { api.logout() }; runCatching { peer.logout() }; runCatching { outsider.logout() }
        }
    }
}
