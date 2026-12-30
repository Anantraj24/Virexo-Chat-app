package com.virexo.app

import com.virexo.transport.CommunityMember
import com.virexo.transport.CommunityMemberPage
import com.virexo.transport.CommunitySummary
import org.junit.Assert.*
import org.junit.Test

class CommunityManagementStateTest {
    private val owner = CommunitySummary("space", "Private", "", "private", "owner")
    private val self = CommunityMember("account", "me", "owner")
    private val member = CommunityMember("member", "member", "member")
    private val other = CommunityMember("other", "other", "member")
    private val base = CommunityManagementState("account", "space", CommunityManagementPage.MEMBERS)

    @Test fun scopeAndPermissionAreBoundToOwnerAndCommunity() {
        assertTrue(base.authorized("account", owner))
        assertFalse(base.authorized("different", owner))
        assertFalse(base.authorized("account", owner.copy(id = "different")))
        assertFalse(base.authorized("account", owner.copy(viewerRole = "member")))
        assertFalse(base.authorized("account", null))
        val invites = base.copy(page = CommunityManagementPage.INVITES)
        assertTrue(invites.authorized("account", owner))
        assertFalse(invites.authorized("account", owner.copy(visibility = "public")))
    }

    @Test fun moderationRejectsSelfOwnerWrongPageAndDuplicateMember() {
        val first = base.replace(CommunityMemberPage(listOf(self, member), "member"))
        assertNull(first.target(self.userId))
        assertEquals(member, first.target(member.userId))
        assertNull(first.target("unlisted"))
        assertThrows(IllegalArgumentException::class.java) {
            first.append(CommunityMemberPage(listOf(member), null), "member")
        }
        assertThrows(IllegalArgumentException::class.java) {
            first.append(CommunityMemberPage(listOf(other), "member"), "member")
        }
        assertEquals(other, first.append(CommunityMemberPage(listOf(other), null), "member").target(other.userId))
        assertNull(first.clear().target(member.userId))
        val banned = base.copy(page = CommunityManagementPage.BANNED)
        assertThrows(IllegalArgumentException::class.java) { banned.replace(CommunityMemberPage(listOf(member), null)) }
        val bannedMember = member.copy(role = "banned")
        assertEquals(bannedMember, banned.replace(CommunityMemberPage(listOf(bannedMember), null)).target(member.userId))
    }
}
