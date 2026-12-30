package com.virexo.app

import com.virexo.transport.ChannelSummary
import com.virexo.transport.CommunityPage
import com.virexo.transport.CommunitySummary
import org.junit.Assert.*
import org.junit.Test

class CommunityDirectoryStateTest {
    private val state = CommunityDirectoryState("account")
    private val publicCommunity = CommunitySummary("one", "Public", "", "public", null)
    private val privateMember = CommunitySummary("two", "Private", "", "private", "member")
    private val channel = ChannelSummary("channel", "News", "", true, true)

    @Test fun enforcesJoinAndCreationPermissionFromServerRole() {
        assertTrue(state.canJoin(publicCommunity))
        assertFalse(state.canJoin(privateMember))
        assertFalse(state.canJoin(publicCommunity.copy(viewerRole = "member")))
        val member = state.copy(selected = privateMember, channels = listOf(channel))
        assertTrue(member.canOpenChannel("channel"))
        assertFalse(member.canCreateChannel())
        assertFalse(member.canOpenChannel("missing"))
        val owner = member.copy(selected = privateMember.copy(viewerRole = "owner"))
        assertTrue(owner.canCreateChannel())
        assertFalse(owner.copy(creationUncertain = true).canCreateChannel())
    }

    @Test fun refreshClearsUncertainCreationAndRejectsDuplicateOrStalledPage() {
        val first = state.replace(CommunityPage(listOf(publicCommunity), "one"))
        assertThrows(IllegalArgumentException::class.java) { first.append(CommunityPage(listOf(publicCommunity), null), "one") }
        assertThrows(IllegalArgumentException::class.java) { first.append(CommunityPage(listOf(privateMember), "one"), "one") }
        assertEquals(listOf(publicCommunity, privateMember), first.append(CommunityPage(listOf(privateMember), null), "one").communities)
        assertFalse(first.copy(creationUncertain = true).replace(CommunityPage(listOf(publicCommunity), null)).creationUncertain)
        assertTrue(CommunityDirectoryState.validName("name", "description"))
        assertFalse(CommunityDirectoryState.validName(" ", ""))
        assertFalse(CommunityDirectoryState.validInvite("short"))
        assertTrue(CommunityDirectoryState.validInvite("x".repeat(43)))
    }
}
