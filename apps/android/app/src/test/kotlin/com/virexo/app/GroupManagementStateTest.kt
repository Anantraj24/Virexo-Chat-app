package com.virexo.app

import com.virexo.transport.GroupMember
import com.virexo.transport.GroupSnapshot
import com.virexo.transport.Identity
import org.junit.Assert.*
import org.junit.Test

class GroupManagementStateTest {
    private fun identity(name: String) = Identity(name, name, name)
    private val owner = GroupMember(identity("owner"), "owner")
    private val admin = GroupMember(identity("admin"), "admin")
    private val moderator = GroupMember(identity("moderator"), "moderator")
    private val member = GroupMember(identity("member"), "member")
    private val snapshot = GroupSnapshot("room", "Group", "", null, false, listOf(owner, admin, moderator, member))
    private fun state(role: String) = GroupManagementState(role, "room").load(snapshot)

    @Test fun appliesServerRoleHierarchyAndOwnerRestrictions() {
        assertTrue(state("owner").canRemove("admin"))
        assertFalse(state("admin").canRemove("owner"))
        assertFalse(state("admin").canRemove("admin"))
        assertTrue(state("admin").canRemove("moderator"))
        assertTrue(state("moderator").canRemove("member"))
        assertFalse(state("moderator").canRemove("admin"))
        assertFalse(state("member").canRemove("moderator"))
        assertTrue(state("owner").canAssign("member", "admin"))
        assertFalse(state("owner").canAssign("owner", "member"))
        assertFalse(state("admin").canAssign("member", "moderator"))
        assertTrue(state("owner").canTransfer("member"))
        assertFalse(state("owner").canLeave())
        assertTrue(state("admin").canLeave())
    }

    @Test fun rejectsCrossRoomAndAccountAndChannelAdditions() {
        val state = state("owner")
        assertTrue(state.scoped("owner", "room"))
        assertFalse(state.scoped("owner", "other"))
        assertFalse(state.scoped("member", "room"))
        assertThrows(IllegalArgumentException::class.java) { state.load(snapshot.copy(id = "other")) }
        assertThrows(IllegalArgumentException::class.java) { GroupManagementState("stranger", "room").load(snapshot) }
        val candidate = identity("new")
        assertTrue(state.copy(candidates = listOf(candidate)).addCandidate("new"))
        assertFalse(state.copy(candidates = listOf(member.user)).addCandidate("member"))
        assertFalse(state.copy(candidates = listOf(candidate)).load(snapshot.copy(communityId = "space")).canAdd())
        assertFalse(state.clear().canTransfer("member"))
    }
}
