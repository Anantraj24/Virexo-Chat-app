package com.virexo.app

import com.virexo.transport.GroupMember
import com.virexo.transport.GroupSnapshot
import com.virexo.transport.Identity

internal data class GroupManagementState(
    val accountId: String,
    val roomId: String,
    val group: GroupSnapshot? = null,
    val query: String = "",
    val candidates: List<Identity>? = null,
) {
    fun scoped(account: String?, room: String?) = accountId == account && roomId == room
    val role get() = group?.members?.singleOrNull { it.user.id == accountId }?.role
    fun canAdd() = group != null && group.communityId == null && role in setOf("owner", "admin")
    fun target(id: String): GroupMember? = group?.members?.singleOrNull { it.user.id == id && id != accountId && it.role != "owner" }
    fun canRemove(id: String): Boolean {
        val target = target(id) ?: return false
        return when (role) {
            "owner" -> true
            "admin" -> target.role in setOf("moderator", "member")
            "moderator" -> target.role == "member"
            else -> false
        }
    }
    fun canAssign(id: String, newRole: String) =
        role == "owner" && target(id)?.let { it.role != newRole } == true && newRole in setOf("admin", "moderator", "member")
    fun canTransfer(id: String) = role == "owner" && target(id) != null
    fun canLeave() = role in setOf("admin", "moderator", "member")
    fun load(snapshot: GroupSnapshot): GroupManagementState {
        require(snapshot.id == roomId && snapshot.members.any { it.user.id == accountId })
        return copy(group = snapshot, candidates = null, query = "")
    }
    fun addCandidate(id: String) = canAdd() && candidates.orEmpty().any { it.id == id } &&
        group?.members?.none { it.user.id == id } == true && accountId != id
    fun clear() = copy(group = null, candidates = null, query = "")
}
