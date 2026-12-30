package com.virexo.app

import com.virexo.transport.ChannelSummary
import com.virexo.transport.CommunityPage
import com.virexo.transport.CommunitySummary

internal data class CommunityDirectoryState(
    val accountId: String,
    val communities: List<CommunitySummary>? = null,
    val next: String? = null,
    val selected: CommunitySummary? = null,
    val channels: List<ChannelSummary>? = null,
    val creationUncertain: Boolean = false,
    val management: CommunityManagementState? = null,
) {
    fun replace(page: CommunityPage) = copy(communities = page.communities, next = page.nextCursor,
        selected = null, channels = null, creationUncertain = false, management = null)

    fun append(page: CommunityPage, requested: String): CommunityDirectoryState {
        require(next == requested && page.nextCursor != requested)
        val previous = communities.orEmpty()
        require(page.communities.none { incoming -> previous.any { it.id == incoming.id } })
        return copy(communities = previous + page.communities, next = page.nextCursor)
    }

    fun canJoin(community: CommunitySummary) = community.visibility == "public" && community.viewerRole == null

    fun canCreateChannel() = selected?.viewerRole == "owner" && !creationUncertain

    fun canOpenChannel(channelId: String) = selected?.viewerRole in setOf("owner", "member") &&
        channels.orEmpty().any { it.id == channelId && it.joined }

    companion object {
        fun validName(name: String, description: String) =
            name.trim().length in 1..100 && description.trim().length <= 500
        fun validInvite(code: String) = code.matches(Regex("[a-zA-Z0-9_-]{43}"))
    }
}
