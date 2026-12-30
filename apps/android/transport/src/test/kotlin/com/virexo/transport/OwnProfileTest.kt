package com.virexo.transport

import org.junit.Assume.assumeTrue
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith

class OwnProfileTest {
    @Test fun sameAccountDevicesSeeProfileAndPartialPrivacyChanges() {
        val origin = System.getenv("VIREXO_ANDROID_TEST_ORIGIN")
        assumeTrue("Disposable API only", origin != null)
        val local = requireNotNull(origin)
        require(local.matches(Regex("http://127\\.0\\.0\\.1:[0-9]{1,5}")))
        val username = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_USER"))
        val peerName = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_PEER_USER"))
        val password = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_PASSWORD"))
        val a = VirexoApi(local, allowLocalHttp = true)
        val sibling = VirexoApi(local, allowLocalHttp = true)
        val b = VirexoApi(local, allowLocalHttp = true)
        val owner = a.login(username, password)
        assertEquals(owner.id, sibling.login(username, password).id)
        val peer = b.login(peerName, password)
        val initial = a.ownProfile(owner.id)
        val peerBefore = b.ownProfile(peer.id)
        try {
            val changed = a.updateOwnProfile(owner.id, null, "Synthetic Profile", "Synthetic bio")
            assertEquals("Synthetic Profile", changed.identity.displayName)
            assertEquals("Synthetic bio", changed.bio)
            assertEquals(initial.identity.username, changed.identity.username)
            assertEquals(changed, sibling.ownProfile(owner.id))
            assertEquals("USERNAME_TAKEN", assertFailsWith<ApiFailure> {
                a.updateOwnProfile(owner.id, peerName, null, null)
            }.code)
            val temporaryName = "profile_" + java.util.UUID.randomUUID().toString().replace("-", "").take(12)
            val renamed = a.updateOwnProfile(owner.id, temporaryName, null, null)
            assertEquals(temporaryName, renamed.identity.username)
            assertEquals(renamed, sibling.ownProfile(owner.id))
            val privacy = a.updateOwnPrivacy(owner.id, PrivacyChange.Online(!initial.privacy.showOnlineStatus))
            assertEquals(initial.privacy.copy(showOnlineStatus = !initial.privacy.showOnlineStatus), privacy)
            val updated = sibling.updateOwnPrivacy(owner.id, PrivacyChange.Receipts(initial.privacy.readReceipts != "everyone"))
            assertEquals(privacy.copy(readReceipts = if (initial.privacy.readReceipts == "everyone") "nobody" else "everyone"), updated)
            val direct = a.updateOwnPrivacy(owner.id, PrivacyChange.DirectChats("none"))
            assertEquals(updated.copy(allowDirectMessages = "none"), direct)
            val lastSeen = sibling.updateOwnPrivacy(owner.id, PrivacyChange.LastSeen(!initial.privacy.showLastSeen))
            assertEquals(direct.copy(showLastSeen = !initial.privacy.showLastSeen), lastSeen)
            assertEquals(lastSeen, a.ownProfile(owner.id).privacy)
            assertEquals("SESSION_CHANGED", assertFailsWith<ApiFailure> { b.updateOwnProfile(owner.id, null, "Wrong account", null) }.code)
            assertEquals("SESSION_CHANGED", assertFailsWith<ApiFailure> { b.updateOwnPrivacy(owner.id, PrivacyChange.DirectChats("everyone")) }.code)
            assertEquals(peerBefore, b.ownProfile(peer.id))
        } finally {
            a.updateOwnProfile(owner.id, initial.identity.username, initial.identity.displayName, initial.bio)
            a.updateOwnPrivacy(owner.id, PrivacyChange.Online(initial.privacy.showOnlineStatus))
            a.updateOwnPrivacy(owner.id, PrivacyChange.LastSeen(initial.privacy.showLastSeen))
            a.updateOwnPrivacy(owner.id, PrivacyChange.Receipts(initial.privacy.readReceipts == "everyone"))
            a.updateOwnPrivacy(owner.id, PrivacyChange.DirectChats(initial.privacy.allowDirectMessages))
            runCatching { a.logout() }
            runCatching { sibling.logout() }
            runCatching { b.logout() }
        }
    }
}
