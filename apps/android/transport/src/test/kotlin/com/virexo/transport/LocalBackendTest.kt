package com.virexo.transport

import org.junit.Assume.assumeTrue
import java.nio.file.Files
import java.nio.file.Path
import java.util.Locale
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlin.test.assertFalse
import kotlin.test.assertFailsWith

class LocalBackendTest {
    @Test fun authenticatesAndSendsViaTheRealLocalApi() {
        val origin = System.getenv("VIREXO_ANDROID_TEST_ORIGIN")
        assumeTrue("Run against the disposable Virexo API only.", origin != null)
        val local = requireNotNull(origin)
        require(local.matches(Regex("http://127\\.0\\.0\\.1:[0-9]{1,5}")))
        val api = VirexoApi(local, allowLocalHttp = true)
        val username = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_USER"))
        val password = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_PASSWORD"))
        val roomId = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_ROOM_ID"))
        assertEquals(AuthMethods(emailCode = true, google = false,
            accountClosure = System.getenv("VIREXO_ANDROID_TEST_CLOSURE_USER") != null), api.authMethods())
        val identity = api.login(username, password)
        assertEquals(username, identity.username)
        assertTrue(api.conversations().any { it.id == roomId })
        val key = "synthetic-android-transport-key"
        val first = api.sendText(roomId, "Synthetic Android network test", key)
        val same = api.sendText(roomId, "Synthetic Android network test", key)
        assertEquals(first, same)
        assertEquals(listOf(first), api.recentMessages(roomId).filter { it.content == "Synthetic Android network test" }.map { it.id })
        val queued = PendingText.create(identity.id, roomId, "Synthetic offline item", System.currentTimeMillis())
        val wrong = queued.copy(accountId = "different_account", text = "This must not send")
        assertEquals("SESSION_CHANGED", assertFailsWith<ApiFailure> { api.sendQueuedText(wrong) }.code)
        val replayed = api.sendQueuedText(queued)
        assertEquals(replayed, api.sendQueuedText(queued))
        assertEquals(1, api.recentMessages(roomId).count { it.content == queued.text && it.id == replayed })
        assertTrue(api.recentMessages(roomId).none { it.content == wrong.text })
        val newestPage = api.messagePage(roomId, limit = 1)
        assertEquals(listOf(replayed), newestPage.messages.map { it.id })
        assertEquals(identity.displayName.ifBlank { identity.username }, newestPage.messages.single().senderName)
        assertNotNull(newestPage.messages.single().createdAt)
        assertNotNull(newestPage.unreadCount)
        val boundary = assertNotNull(newestPage.next)
        assertEquals(replayed, boundary.messageId)
        val olderPage = api.messagePage(roomId, olderThan = boundary, limit = 1)
        assertEquals(listOf(first), olderPage.messages.map { it.id })
        assertNull(olderPage.next)
        val queuedReply = PendingText.create(identity.id, roomId, "Synthetic reply", System.currentTimeMillis(), replyToId = first)
        val reply = api.sendQueuedText(queuedReply)
        assertEquals(reply, api.sendQueuedText(queuedReply))
        assertEquals(reply, api.sendReply(identity.id, roomId, first, "Synthetic reply", queuedReply.sendKey))
        assertEquals(first, api.recentMessages(roomId).single { it.id == reply }.replyToId)
        val searchHead = api.searchMessages(identity.id, "Synthetic", roomId, limit = 1)
        assertEquals(reply, searchHead.messages.single().id)
        val searchMiddle = api.searchMessages(identity.id, "Synthetic", roomId, assertNotNull(searchHead.next), 1)
        assertEquals(replayed, searchMiddle.messages.single().id)
        val searchTail = api.searchMessages(identity.id, "Synthetic", roomId, assertNotNull(searchMiddle.next), 1)
        assertEquals(first, searchTail.messages.single().id)
        assertNull(searchTail.next)
        assertTrue(api.searchMessages(identity.id, "not found & unrelated", roomId).messages.isEmpty())
        val groupId = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_SEARCH_GROUP_ID"))
        assertEquals(groupId, api.searchConversations(identity.id, "Synthetic search group").single().id)
        assertTrue(api.searchUsers(identity.id, username).any { it.id == identity.id })

        val peerTransport = VirexoApi(local, allowLocalHttp = true)
        val peerAccount = peerTransport.login(requireNotNull(System.getenv("VIREXO_ANDROID_TEST_PEER_USER")), password)
        val expectedPeerName = peerAccount.displayName.ifBlank { peerAccount.username }
        assertEquals(expectedPeerName, api.conversations().single { it.id == roomId }.name)
        assertEquals(expectedPeerName, api.conversationDetails(identity.id, roomId).name)
        assertTrue(api.conversationDetails(identity.id, roomId).canPin)
        assertTrue(peerTransport.conversationDetails(peerAccount.id, roomId).canPin)
        assertEquals("SESSION_CHANGED", assertFailsWith<ApiFailure> {
            api.messagePage(roomId, expectedAccountId = peerAccount.id)
        }.code)
        val existingDirect = api.openDirect(identity.id, peerAccount.id)
        assertTrue(existingDirect.existing)
        assertEquals(roomId, existingDirect.chat.id)
        assertEquals(roomId, peerTransport.openDirect(peerAccount.id, identity.id).chat.id)
        assertEquals("SESSION_CHANGED", assertFailsWith<ApiFailure> {
            peerTransport.editText(identity.id, reply, "wrong account")
        }.code)
        assertEquals(403, assertFailsWith<ApiFailure> {
            peerTransport.editText(peerAccount.id, reply, "not the sender")
        }.status)
        assertEquals(403, assertFailsWith<ApiFailure> {
            peerTransport.deleteForEveryone(peerAccount.id, reply)
        }.status)
        assertEquals(first, peerTransport.recentMessages(roomId).single { it.id == reply }.replyToId)
        assertEquals(0, peerTransport.markRead(peerAccount.id, roomId).unreadCount)
        assertEquals("read", api.recentMessages(roomId).single { it.id == reply }.status)

        val thumbsUp = "👍"
        val reaction = peerTransport.toggleReaction(peerAccount.id, first, thumbsUp)
        assertTrue(reaction.added)
        assertEquals(listOf(MessageReaction(peerAccount.id, thumbsUp)), api.recentMessages(roomId).single { it.id == first }.reactions)
        assertEquals(false, peerTransport.toggleReaction(peerAccount.id, first, thumbsUp).added)
        assertTrue(api.recentMessages(roomId).single { it.id == first }.reactions.isEmpty())
        assertTrue(peerTransport.toggleReaction(peerAccount.id, first, thumbsUp).added)
        assertTrue(peerTransport.removeReaction(peerAccount.id, first, thumbsUp).reactions.isEmpty())
        val pinned = peerTransport.setPinned(peerAccount.id, first, true)
        assertTrue(pinned.pinned)
        assertEquals(peerAccount.id, pinned.pinnedById)
        assertTrue(api.recentMessages(roomId).single { it.id == first }.pinned)
        assertEquals(peerAccount.id, api.recentMessages(roomId).single { it.id == first }.pinnedById)
        assertEquals(403, assertFailsWith<ApiFailure> { api.setPinned(identity.id, first, false) }.status)
        assertEquals(false, peerTransport.setPinned(peerAccount.id, first, false).pinned)
        assertEquals(false, api.recentMessages(roomId).single { it.id == first }.pinned)
        assertNull(api.recentMessages(roomId).single { it.id == first }.pinnedById)

        val savedAt = api.saveMessage(identity.id, first)
        assertEquals(savedAt, api.saveMessage(identity.id, first))
        api.saveMessage(identity.id, reply)
        val savedHead = api.savedPage(identity.id, limit = 1)
        assertEquals(reply, savedHead.messages.single().id)
        val savedTail = api.savedPage(identity.id, assertNotNull(savedHead.next), limit = 1)
        assertEquals(first, savedTail.messages.single().id)
        assertNull(savedTail.next)
        assertTrue(peerTransport.savedPage(peerAccount.id).messages.isEmpty())
        assertEquals("SESSION_CHANGED", assertFailsWith<ApiFailure> { peerTransport.savedPage(identity.id) }.code)
        peerTransport.saveMessage(peerAccount.id, reply)

        val outsider = VirexoApi(local, allowLocalHttp = true)
        val outsiderIdentity = outsider.login(requireNotNull(System.getenv("VIREXO_ANDROID_TEST_OUTSIDER_USER")), password)
        assertEquals("DIRECT_MESSAGE_RESTRICTED", assertFailsWith<ApiFailure> { api.openDirect(identity.id, outsiderIdentity.id) }.code)
        assertEquals("SESSION_CHANGED", assertFailsWith<ApiFailure> { outsider.openDirect(identity.id, peerAccount.id) }.code)
        val createdDirect = outsider.openDirect(outsiderIdentity.id, peerAccount.id)
        assertEquals(false, createdDirect.existing)
        assertTrue(createdDirect.chat.id != roomId)
        assertEquals(createdDirect.chat.id, outsider.openDirect(outsiderIdentity.id, peerAccount.id).chat.id)
        assertEquals(403, assertFailsWith<ApiFailure> { outsider.toggleReaction(outsiderIdentity.id, first, thumbsUp) }.status)
        assertEquals(403, assertFailsWith<ApiFailure> { outsider.setPinned(outsiderIdentity.id, first, true) }.status)
        assertEquals(404, assertFailsWith<ApiFailure> { outsider.saveMessage(outsiderIdentity.id, first) }.status)
        assertTrue(outsider.savedPage(outsiderIdentity.id).messages.isEmpty())
        assertTrue(outsider.searchMessages(outsiderIdentity.id, "Synthetic", roomId).messages.isEmpty())
        assertTrue(outsider.searchMessages(outsiderIdentity.id, "Synthetic").messages.isEmpty())
        assertTrue(outsider.searchConversations(outsiderIdentity.id, "Synthetic search group").isEmpty())
        assertEquals("SESSION_CHANGED", assertFailsWith<ApiFailure> { outsider.searchMessages(identity.id, "Synthetic", roomId) }.code)
        val png = java.util.Base64.getDecoder().decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lGQAAAAASUVORK5CYII=")
        assertEquals(403, assertFailsWith<ApiFailure> {
            outsider.uploadPrivateDraft(outsiderIdentity.id, roomId, "no-access.png", "image/png", png)
        }.status)
        assertFailsWith<IllegalArgumentException> {
            api.uploadPrivateDraft(identity.id, roomId, "../bad.png", "image/png", png)
        }
        assertFailsWith<IllegalArgumentException> {
            api.uploadPrivateDraft(identity.id, roomId, "large.png", "image/png", ByteArray(10 * 1024 * 1024 + 1))
        }
        assertEquals("MEDIA_CONTENT_MISMATCH", assertFailsWith<ApiFailure> {
            api.uploadPrivateDraft(identity.id, roomId, "invalid.png", "image/png", "not an image".toByteArray())
        }.code)
        val discarded = api.uploadPrivateDraft(identity.id, roomId, "discard.png", "image/png", png)
        api.discardPrivateDraft(discarded)
        assertEquals(404, assertFailsWith<ApiFailure> { api.readPrivateDraft(discarded) }.status)
        val progress = mutableListOf<Int>()
        val draft = api.uploadPrivateDraft(identity.id, roomId, "fixture.png", "image/png", png, MediaUploadControl(progress::add))
        assertEquals(0, progress.first())
        assertEquals(100, progress.last())
        assertTrue(progress.zipWithNext().all { (a, b) -> a <= b })
        val preview = api.readPrivateDraft(draft)
        assertEquals("image/png", preview.mimeType)
        assertTrue(preview.bytes.contentEquals(png))
        assertEquals("SESSION_CHANGED", assertFailsWith<ApiFailure> { peerTransport.readPrivateDraft(draft) }.code)
        assertEquals(404, assertFailsWith<ApiFailure> {
            peerTransport.readPrivateDraft(draft.copy(accountId = peerAccount.id))
        }.status)
        assertEquals(404, assertFailsWith<ApiFailure> {
            peerTransport.discardPrivateDraft(draft.copy(accountId = peerAccount.id))
        }.status)
        assertEquals("DRAFT_SCOPE_CHANGED", assertFailsWith<ApiFailure> {
            peerTransport.sendPrivateMessage(peerAccount.id, roomId, "Wrong draft", "wrong-media-key", listOf(draft))
        }.code)
        assertEquals("PRIVATE_DRAFT_UNAVAILABLE", assertFailsWith<ApiFailure> {
            peerTransport.sendPrivateMessage(peerAccount.id, roomId, "Wrong draft", "forged-media-key", listOf(draft.copy(accountId = peerAccount.id)))
        }.code)
        val media = api.sendPrivateMessage(identity.id, roomId, "Synthetic private image", "stable-private-key", listOf(draft))
        val retried = api.sendPrivateMessage(identity.id, roomId, "Synthetic private image", "stable-private-key", listOf(draft))
        assertEquals(media.id, retried.id)
        assertEquals(media.privateAttachments, retried.privateAttachments)
        assertEquals(404, assertFailsWith<ApiFailure> { api.readPrivateDraft(draft) }.status)
        val attachment = peerTransport.recentMessages(roomId).single { it.id == media.id }.privateAttachments.single()
        assertEquals("fixture.png", attachment.filename)
        assertEquals(png.size, attachment.size)
        assertTrue(peerTransport.readPrivateAttachment(peerAccount.id, attachment).bytes.contentEquals(png))
        assertEquals(404, assertFailsWith<ApiFailure> {
            outsider.readPrivateAttachment(outsiderIdentity.id, attachment)
        }.status)
        assertEquals("SESSION_CHANGED", assertFailsWith<ApiFailure> {
            outsider.readPrivateAttachment(identity.id, attachment)
        }.code)
        api.deleteForEveryone(identity.id, media.id)
        assertEquals(404, assertFailsWith<ApiFailure> {
            peerTransport.readPrivateAttachment(peerAccount.id, attachment)
        }.status)
        assertTrue(peerTransport.recentMessages(roomId).single { it.id == media.id }.privateAttachments.isEmpty())
        val group = api.createGroup(identity.id, "Synthetic lifecycle group", "Permission fixture", listOf(peerAccount.id))
        assertEquals(setOf(identity.id, peerAccount.id), group.members.map { it.user.id }.toSet())
        assertEquals("owner", group.members.single { it.user.id == identity.id }.role)
        assertEquals(group.id, peerTransport.groupDetails(peerAccount.id, group.id).id)
        assertTrue(api.conversationDetails(identity.id, group.id).isGroup)
        assertTrue(peerTransport.conversations().single { it.id == group.id }.isGroup)
        assertFalse(api.conversationDetails(identity.id, roomId).isGroup)
        assertEquals(403, assertFailsWith<ApiFailure> { outsider.groupDetails(outsiderIdentity.id, group.id) }.status)
        assertEquals(403, assertFailsWith<ApiFailure> {
            peerTransport.addGroupMembers(peerAccount.id, group.id, listOf(outsiderIdentity.id))
        }.status)
        assertEquals("SESSION_CHANGED", assertFailsWith<ApiFailure> {
            outsider.addGroupMembers(identity.id, group.id, listOf(outsiderIdentity.id))
        }.code)
        val expanded = api.addGroupMembers(identity.id, group.id, listOf(outsiderIdentity.id))
        assertEquals(3, expanded.members.size)
        assertEquals(group.id, outsider.groupDetails(outsiderIdentity.id, group.id).id)
        assertEquals("moderator", api.assignGroupRole(identity.id, group.id, peerAccount.id, "moderator").members.single {
            it.user.id == peerAccount.id
        }.role)
        assertEquals(403, assertFailsWith<ApiFailure> {
            peerTransport.assignGroupRole(peerAccount.id, group.id, outsiderIdentity.id, "admin")
        }.status)
        assertEquals(403, assertFailsWith<ApiFailure> {
            peerTransport.removeGroupMember(peerAccount.id, group.id, identity.id)
        }.status)
        peerTransport.removeGroupMember(peerAccount.id, group.id, outsiderIdentity.id)
        assertEquals(403, assertFailsWith<ApiFailure> { outsider.groupDetails(outsiderIdentity.id, group.id) }.status)
        assertEquals(403, assertFailsWith<ApiFailure> { outsider.recentMessages(group.id) }.status)
        assertEquals(2, api.groupDetails(identity.id, group.id).members.size)
        val transfer = api.transferGroupOwnership(identity.id, group.id, peerAccount.id)
        assertEquals(peerAccount.id, transfer.members.single { it.role == "owner" }.user.id)
        assertEquals(403, assertFailsWith<ApiFailure> {
            api.transferGroupOwnership(identity.id, group.id, peerAccount.id)
        }.status)
        peerTransport.leaveGroup(peerAccount.id, group.id)
        assertEquals(identity.id, api.groupDetails(identity.id, group.id).members.single { it.role == "owner" }.user.id)
        assertEquals(403, assertFailsWith<ApiFailure> { peerTransport.groupDetails(peerAccount.id, group.id) }.status)
        api.leaveGroup(identity.id, group.id)
        assertEquals(404, assertFailsWith<ApiFailure> { api.groupDetails(identity.id, group.id) }.status)
        assertEquals(400, assertFailsWith<ApiFailure> { api.leaveGroup(identity.id, roomId) }.status)
        val publicSpace = api.createCommunity(identity.id, "Synthetic public community", "Open", "public")
        val privateSpace = api.createCommunity(identity.id, "Synthetic private community")
        val priorPublic = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_PRIOR_PUBLIC_COMMUNITIES"))
            .split(',').filter(String::isNotBlank).toSet()
        assertTrue(priorPublic.size >= 2, "The verifier must cover a pre-populated public directory")
        fun verifyDirectory(client: VirexoApi, accountId: String, expected: Set<String>) {
            var cursor: String? = null
            val found = mutableSetOf<String>()
            repeat(expected.size) { index ->
                val page = client.communities(accountId, cursor, limit = 1)
                val id = page.communities.single().id
                assertTrue(found.add(id), "A community must not repeat between pages")
                cursor = if (index == expected.size - 1) {
                    assertNull(page.nextCursor)
                    null
                } else {
                    assertEquals(id, assertNotNull(page.nextCursor))
                    page.nextCursor
                }
            }
            assertEquals(expected, found)
        }
        verifyDirectory(api, identity.id, priorPublic + publicSpace.id + privateSpace.id)
        verifyDirectory(outsider, outsiderIdentity.id, priorPublic + publicSpace.id)
        assertNull(outsider.communityDetails(outsiderIdentity.id, publicSpace.id).viewerRole)
        assertEquals(404, assertFailsWith<ApiFailure> { outsider.communityDetails(outsiderIdentity.id, privateSpace.id) }.status)
        assertEquals("SESSION_CHANGED", assertFailsWith<ApiFailure> { outsider.communities(identity.id) }.code)

        val channel = api.createCommunityChannel(identity.id, publicSpace.id, "Synthetic announcements", announcementOnly = true)
        assertTrue(channel.joined)
        assertEquals(404, assertFailsWith<ApiFailure> { peerTransport.communityChannels(peerAccount.id, publicSpace.id) }.status)
        assertEquals("member", peerTransport.joinPublicCommunity(peerAccount.id, publicSpace.id).viewerRole)
        assertEquals("member", peerTransport.joinPublicCommunity(peerAccount.id, publicSpace.id).viewerRole)
        assertEquals(false, peerTransport.communityChannels(peerAccount.id, publicSpace.id).single().joined)
        assertEquals(403, assertFailsWith<ApiFailure> {
            peerTransport.createCommunityChannel(peerAccount.id, publicSpace.id, "Forbidden channel")
        }.status)
        assertTrue(peerTransport.joinCommunityChannel(peerAccount.id, publicSpace.id, channel.id).joined)
        assertTrue(api.conversationDetails(identity.id, channel.id).canPost)
        assertTrue(api.conversationDetails(identity.id, channel.id).canManagePins)
        assertEquals(false, peerTransport.conversationDetails(peerAccount.id, channel.id).canPost)
        assertEquals(false, peerTransport.conversationDetails(peerAccount.id, channel.id).canPin)
        assertEquals(false, peerTransport.conversations().single { it.id == channel.id }.canPost)
        assertEquals("ANNOUNCEMENT_POSTING_RESTRICTED", assertFailsWith<ApiFailure> {
            peerTransport.sendText(channel.id, "Forbidden announcement", "forbidden-announcement-key")
        }.code)
        val announcement = api.sendText(channel.id, "Synthetic owner announcement", "owner-announcement-key")
        assertEquals(announcement, peerTransport.recentMessages(channel.id).single().id)
        assertTrue(api.conversationDetails(identity.id, channel.id).isCommunityChannel)
        assertFalse(api.conversationDetails(identity.id, roomId).isCommunityChannel)
        assertEquals(announcement, peerTransport.channelThread(peerAccount.id, channel.id, announcement).root.id)
        assertEquals(404, assertFailsWith<ApiFailure> {
            outsider.channelThread(outsiderIdentity.id, channel.id, announcement)
        }.status)
        assertEquals(404, assertFailsWith<ApiFailure> {
            api.channelThread(identity.id, roomId, announcement)
        }.status)
        val threadReply = api.sendReply(identity.id, channel.id, announcement, "Synthetic thread reply", "channel-thread-key")
        assertEquals(threadReply, api.sendReply(identity.id, channel.id, announcement, "Synthetic thread reply", "channel-thread-key"))
        val viewedThread = peerTransport.channelThread(peerAccount.id, channel.id, announcement)
        assertEquals(listOf(threadReply), viewedThread.replies.map { it.id })
        assertEquals("Synthetic thread reply", viewedThread.replies.single().content)
        api.deleteForEveryone(identity.id, threadReply)
        assertTrue(peerTransport.channelThread(peerAccount.id, channel.id, announcement).replies.single().deleted)
        val extraReplies = (1..25).map { index ->
            api.sendReply(identity.id, channel.id, announcement, "Synthetic extra reply $index", "channel-thread-extra-key-$index")
        }
        val firstThreadPage = peerTransport.channelThread(peerAccount.id, channel.id, announcement)
        assertEquals(25, firstThreadPage.replies.size)
        val nextThreadPage = peerTransport.channelThread(peerAccount.id, channel.id, announcement, assertNotNull(firstThreadPage.next))
        assertNull(nextThreadPage.next)
        assertEquals(26, (firstThreadPage.replies + nextThreadPage.replies).map { it.id }.distinct().size)
        assertEquals((extraReplies + threadReply).toSet(), (firstThreadPage.replies + nextThreadPage.replies).map { it.id }.toSet())
        val poll = api.createChannelPoll(identity.id, channel.id, "Synthetic channel poll", listOf("Yes", "No"))
        assertEquals(listOf("Yes", "No"), poll.options.map { it.text })
        assertEquals(403, assertFailsWith<ApiFailure> {
            peerTransport.createChannelPoll(peerAccount.id, channel.id, "Forbidden", listOf("A", "B"))
        }.status)
        assertEquals(404, assertFailsWith<ApiFailure> { outsider.channelPolls(outsiderIdentity.id, channel.id) }.status)
        val yes = poll.options.first().id
        val no = poll.options.last().id
        assertEquals(yes, peerTransport.voteChannelPoll(peerAccount.id, channel.id, poll.id, yes).selectedOptionId)
        assertEquals(no, peerTransport.voteChannelPoll(peerAccount.id, channel.id, poll.id, no).selectedOptionId)
        assertEquals(listOf(0, 1), api.channelPolls(identity.id, channel.id).polls.single().options.map { it.votes })
        assertEquals(403, assertFailsWith<ApiFailure> {
            peerTransport.closeChannelPoll(peerAccount.id, channel.id, poll.id)
        }.status)
        assertNotNull(api.closeChannelPoll(identity.id, channel.id, poll.id).closedAt)
        assertEquals(409, assertFailsWith<ApiFailure> {
            peerTransport.voteChannelPoll(peerAccount.id, channel.id, poll.id, yes)
        }.status)
        val extraPolls = (1..20).map { index ->
            api.createChannelPoll(identity.id, channel.id, "Synthetic extra poll $index", listOf("A", "B")).id
        }
        val firstPollPage = peerTransport.channelPolls(peerAccount.id, channel.id)
        assertEquals(20, firstPollPage.polls.size)
        val secondPollPage = peerTransport.channelPolls(peerAccount.id, channel.id, assertNotNull(firstPollPage.nextCursor))
        assertNull(secondPollPage.nextCursor)
        assertEquals(21, (firstPollPage.polls + secondPollPage.polls).map { it.id }.distinct().size)
        assertEquals((extraPolls + poll.id).toSet(), (firstPollPage.polls + secondPollPage.polls).map { it.id }.toSet())
        assertEquals(404, assertFailsWith<ApiFailure> { peerTransport.communityMembers(peerAccount.id, publicSpace.id) }.status)
        assertTrue(api.communityMembers(identity.id, publicSpace.id).members.any { it.userId == peerAccount.id })
        assertEquals(404, assertFailsWith<ApiFailure> {
            outsider.banCommunityMember(outsiderIdentity.id, publicSpace.id, peerAccount.id)
        }.status)
        api.banCommunityMember(identity.id, publicSpace.id, peerAccount.id)
        assertEquals(listOf(peerAccount.id), api.communityMembers(identity.id, publicSpace.id, banned = true).members.map { it.userId })
        assertEquals(404, assertFailsWith<ApiFailure> { peerTransport.joinPublicCommunity(peerAccount.id, publicSpace.id) }.status)
        assertEquals(403, assertFailsWith<ApiFailure> { peerTransport.recentMessages(channel.id) }.status)
        assertEquals(404, assertFailsWith<ApiFailure> { peerTransport.channelThread(peerAccount.id, channel.id, announcement) }.status)
        assertEquals(404, assertFailsWith<ApiFailure> { peerTransport.channelPolls(peerAccount.id, channel.id) }.status)
        assertTrue(peerTransport.recentMessages(roomId).isNotEmpty())
        api.unbanCommunityMember(identity.id, publicSpace.id, peerAccount.id)
        assertEquals(404, assertFailsWith<ApiFailure> { peerTransport.communityChannels(peerAccount.id, publicSpace.id) }.status)
        peerTransport.joinPublicCommunity(peerAccount.id, publicSpace.id)
        assertEquals(false, peerTransport.communityChannels(peerAccount.id, publicSpace.id).single().joined)

        assertEquals(404, assertFailsWith<ApiFailure> { peerTransport.joinPublicCommunity(peerAccount.id, privateSpace.id) }.status)
        val issued = api.issueCommunityInvite(identity.id, privateSpace.id, peerAccount.username)
        assertEquals(listOf(issued.summary), api.communityInvites(identity.id, privateSpace.id))
        assertEquals(404, assertFailsWith<ApiFailure> { outsider.acceptCommunityInvite(outsiderIdentity.id, issued.code) }.status)
        api.revokeCommunityInvite(identity.id, privateSpace.id, issued.summary.id)
        assertEquals(404, assertFailsWith<ApiFailure> { peerTransport.acceptCommunityInvite(peerAccount.id, issued.code) }.status)
        val rotated = api.issueCommunityInvite(identity.id, privateSpace.id, peerAccount.username)
        assertEquals(privateSpace.id, peerTransport.acceptCommunityInvite(peerAccount.id, rotated.code).id)
        assertEquals(404, assertFailsWith<ApiFailure> { peerTransport.acceptCommunityInvite(peerAccount.id, rotated.code) }.status)
        assertEquals(404, assertFailsWith<ApiFailure> { peerTransport.communityInvites(peerAccount.id, privateSpace.id) }.status)
        val privateChannel = api.createCommunityChannel(identity.id, privateSpace.id, "Synthetic private channel")
        assertEquals(false, peerTransport.communityChannels(peerAccount.id, privateSpace.id).single().joined)
        assertTrue(peerTransport.joinCommunityChannel(peerAccount.id, privateSpace.id, privateChannel.id).joined)
        assertEquals(404, assertFailsWith<ApiFailure> {
            outsider.communityChannels(outsiderIdentity.id, privateSpace.id)
        }.status)
        outsider.logout()
        val edited = api.editText(identity.id, reply, "Synthetic edited reply")
        assertTrue(edited.edited)
        assertEquals(first, edited.replyToId)
        assertEquals("Synthetic edited reply", peerTransport.recentMessages(roomId).single { it.id == reply }.content)
        val deleted = api.deleteForEveryone(identity.id, reply)
        assertTrue(deleted.deleted)
        assertEquals("", deleted.content)
        val remoteDeleted = peerTransport.recentMessages(roomId).single { it.id == reply }
        assertTrue(remoteDeleted.deleted)
        assertEquals("", remoteDeleted.content)
        assertEquals(listOf(first), api.savedPage(identity.id).messages.map { it.id })
        assertTrue(peerTransport.savedPage(peerAccount.id).messages.isEmpty())
        assertEquals(setOf(first, replayed), peerTransport.searchMessages(peerAccount.id, "Synthetic", roomId).messages.map { it.id }.toSet())
        assertEquals(groupId, peerTransport.searchConversations(peerAccount.id, "Synthetic search group").single().id)
        assertEquals(404, assertFailsWith<ApiFailure> { peerTransport.saveMessage(peerAccount.id, reply) }.status)
        assertEquals(403, assertFailsWith<ApiFailure> { peerTransport.toggleReaction(peerAccount.id, reply, "👍") }.status)
        assertEquals(404, assertFailsWith<ApiFailure> {
            api.sendReply(identity.id, roomId, reply, "Reply to deleted message", "deleted-parent-key")
        }.status)
        assertTrue(peerTransport.recentMessages(roomId).none { it.content == "Reply to deleted message" })
        peerTransport.logout()
        if (System.getenv("VIREXO_ANDROID_TEST_PUSH") == "true") {
            assertEquals(false, api.androidInstallationRegistered(identity.id))
            assertEquals("SESSION_CHANGED", assertFailsWith<ApiFailure> {
                api.androidInstallationRegistered("other_account")
            }.code)
            assertEquals("SESSION_CHANGED", assertFailsWith<ApiFailure> {
                api.registerAndroidInstallation("SyntheticFcmInstallation01", "other_account")
            }.code)
            assertTrue(api.registerAndroidInstallation("SyntheticVirexoFid${java.util.UUID.randomUUID().toString().replace("-", "")}"))
            assertTrue(api.androidInstallationRegistered())
            api.revokeAndroidInstallation()
            assertEquals(false, api.androidInstallationRegistered())
        }
        val sessions = api.loginSessions()
        val active = sessions.single { it.current }
        assertTrue(active.expiresAt.isAfter(active.rotatedAt))
        val remoteId = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_OTHER_SESSION"))
        val unrelatedId = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_PEER_SESSION"))
        assertTrue(sessions.any { it.id == remoteId && !it.current })
        assertTrue(sessions.none { it.id == unrelatedId })
        assertEquals(404, assertFailsWith<ApiFailure> { api.revokeLoginSession(unrelatedId) }.status)
        assertEquals(false, api.revokeLoginSession(remoteId))
        assertTrue(api.loginSessions().none { it.id == remoteId })
        assertEquals(active.id, api.loginSessions().single { it.current }.id)

        val second = VirexoApi(local, allowLocalHttp = true)
        second.login(username, password)
        assertEquals(listOf(first), second.savedPage(identity.id).messages.map { it.id })
        second.removeSavedMessage(identity.id, first)
        second.removeSavedMessage(identity.id, first)
        assertTrue(api.savedPage(identity.id).messages.isEmpty())
        assertTrue(second.loginSessions().any { it.id == active.id && !it.current })
        api.logoutAll()
        assertEquals("SIGN_IN_REQUIRED", assertFailsWith<ApiFailure> { api.conversations() }.code)
        assertEquals(401, assertFailsWith<ApiFailure> { second.conversations() }.status)
        assertEquals("SIGN_IN_REQUIRED", assertFailsWith<ApiFailure> { second.conversations() }.code)

        api.login(username, password)
        val current = api.loginSessions().single { it.current }
        assertTrue(api.revokeLoginSession(current.id))
        assertEquals("SIGN_IN_REQUIRED", assertFailsWith<ApiFailure> { api.conversations() }.code)

        // Actual local OTP API and the guarded mailbox capture the provider request,
        // without contacting Brevo or storing credentials in the transport.
        val ownerEmail = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_OWNER_EMAIL"))
        val peerEmail = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_PEER_EMAIL"))
        val peerName = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_PEER_USER"))
        val mailbox = Path.of(requireNotNull(System.getenv("VIREXO_ANDROID_TEST_MAILBOX")))
        val peerMailbox = Path.of(requireNotNull(System.getenv("VIREXO_ANDROID_TEST_PEER_MAILBOX")))
        val original = api.requestEmailCode("  ${ownerEmail.uppercase(Locale.ROOT)}  ")
        assertEquals(ownerEmail, original.email)
        repeat(80) {
            if (!Files.exists(mailbox)) Thread.sleep(100)
        }
        assertTrue(Files.exists(mailbox), "Synthetic provider did not capture the requested code")
        val code = Files.readString(mailbox).trim()
        assertTrue(code.matches(Regex("[0-9]{6}")))

        // An attempt created before an explicit password login must not switch that account.
        val peerIdentity = api.login(peerName, password)
        val peerCurrent = api.loginSessions().single { it.current }.id
        assertEquals("EMAIL_CODE_REQUEST_CHANGED", assertFailsWith<ApiFailure> { api.verifyEmailCode(original, code) }.code)
        val wrongAccountAttempt = api.requestEmailCode(peerEmail)
        assertEquals("INVALID_EMAIL_CODE", assertFailsWith<ApiFailure> { api.verifyEmailCode(wrongAccountAttempt, code) }.code)
        assertTrue(!Files.exists(peerMailbox), "Unverified account must not receive a code")
        assertEquals(peerName, peerIdentity.username)
        assertEquals(peerCurrent, api.loginSessions().single { it.current }.id)
        api.logout()

        // Wrong-code failure does not create a session; replacing or cancelling an attempt
        // invalidates the old handle. The server cooldown leaves the original code valid.
        val firstAttempt = api.requestEmailCode(ownerEmail)
        val incorrect = (if (code[0] == '0') "1" else "0") + code.substring(1)
        assertEquals("INVALID_EMAIL_CODE", assertFailsWith<ApiFailure> { api.verifyEmailCode(firstAttempt, incorrect) }.code)
        assertEquals("SIGN_IN_REQUIRED", assertFailsWith<ApiFailure> { api.conversations() }.code)
        val replacement = api.requestEmailCode(ownerEmail)
        assertEquals("EMAIL_CODE_REQUEST_CHANGED", assertFailsWith<ApiFailure> { api.verifyEmailCode(firstAttempt, code) }.code)
        api.cancelEmailCode()
        assertEquals("EMAIL_CODE_REQUEST_CHANGED", assertFailsWith<ApiFailure> { api.verifyEmailCode(replacement, code) }.code)
        val finalAttempt = api.requestEmailCode(ownerEmail)
        assertEquals(identity.id, api.verifyEmailCode(finalAttempt, code).id)
        val otpSession = api.loginSessions().single { it.current }.id
        assertTrue(api.conversations().any { it.id == roomId })
        assertEquals("EMAIL_CODE_REQUEST_CHANGED", assertFailsWith<ApiFailure> { api.verifyEmailCode(finalAttempt, code) }.code)
        val replayAttempt = api.requestEmailCode(ownerEmail)
        assertEquals("INVALID_EMAIL_CODE", assertFailsWith<ApiFailure> { api.verifyEmailCode(replayAttempt, code) }.code)
        assertEquals(otpSession, api.loginSessions().single { it.current }.id)
        api.logout()
        assertEquals("SIGN_IN_REQUIRED", assertFailsWith<ApiFailure> { api.conversations() }.code)

    }
}
