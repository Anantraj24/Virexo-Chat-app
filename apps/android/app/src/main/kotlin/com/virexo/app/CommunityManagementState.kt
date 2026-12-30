package com.virexo.app

import com.virexo.transport.CommunityInviteSummary
import com.virexo.transport.CommunityMember
import com.virexo.transport.CommunityMemberPage
import com.virexo.transport.CommunitySummary
import com.virexo.transport.IssuedCommunityInvite

internal enum class CommunityManagementPage { MEMBERS, BANNED, INVITES }

internal data class CommunityManagementState(
    val accountId: String,
    val communityId: String,
    val page: CommunityManagementPage,
    val members: List<CommunityMember>? = null,
    val next: String? = null,
    val invites: List<CommunityInviteSummary>? = null,
    val issued: IssuedCommunityInvite? = null,
) {
    fun authorized(account: String?, community: CommunitySummary?) =
        accountId == account && community != null && communityId == community.id && community.viewerRole == "owner" &&
            (page != CommunityManagementPage.INVITES || community.visibility == "private")

    fun replace(result: CommunityMemberPage): CommunityManagementState {
        require(page != CommunityManagementPage.INVITES)
        require(result.members.none { if (page == CommunityManagementPage.BANNED) it.role != "banned" else it.role !in setOf("owner", "member") })
        return copy(members = result.members, next = result.nextCursor, issued = null)
    }

    fun append(result: CommunityMemberPage, requested: String): CommunityManagementState {
        require(next == requested && result.nextCursor != requested)
        val incoming = replace(result)
        require(incoming.members.orEmpty().none { row -> members.orEmpty().any { it.userId == row.userId } })
        return incoming.copy(members = members.orEmpty() + incoming.members.orEmpty())
    }

    fun target(userId: String) = members.orEmpty().firstOrNull {
        it.userId == userId && userId != accountId &&
            (if (page == CommunityManagementPage.MEMBERS) it.role == "member"
            else page == CommunityManagementPage.BANNED && it.role == "banned")
    }

    fun clear() = copy(members = null, next = null, invites = null, issued = null)
}
