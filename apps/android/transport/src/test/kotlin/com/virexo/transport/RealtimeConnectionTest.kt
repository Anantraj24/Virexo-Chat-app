package com.virexo.transport

import org.junit.Assume.assumeTrue
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import kotlin.test.*

class RealtimeConnectionTest {
    private class Events {
        private val queue = LinkedBlockingQueue<RealtimeEvent>()
        fun publish(event: RealtimeEvent) { queue.offer(event) }
        fun waitFor(expect: (RealtimeEvent) -> Boolean): RealtimeEvent {
            val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(12)
            while (true) {
                val remaining = deadline - System.nanoTime()
                if (remaining <= 0) fail("Timed out waiting for Socket.IO event")
                val event = queue.poll(remaining, TimeUnit.NANOSECONDS) ?: fail("Timed out waiting for Socket.IO event")
                if (expect(event)) return event
            }
        }
        fun countForMillis(millis: Long, expect: (RealtimeEvent) -> Boolean): Int {
            val deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(millis)
            var count = 0
            while (true) {
                val remaining = deadline - System.nanoTime()
                if (remaining <= 0) return count
                val event = queue.poll(remaining, TimeUnit.NANOSECONDS) ?: return count
                if (expect(event)) count++
            }
        }
    }

    @Test fun kotlinSocketsUseRealBackendForMembershipTypingAndExactlyOnceMessageEvents() {
        val rawOrigin = System.getenv("VIREXO_ANDROID_TEST_ORIGIN")
        assumeTrue("Disposable local API only", rawOrigin != null)
        val origin = requireNotNull(rawOrigin)
        require(origin.matches(Regex("http://127\\.0\\.0\\.1:[0-9]{1,5}")))
        val password = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_PASSWORD"))
        val ownerName = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_USER"))
        fun api() = VirexoApi(origin, allowLocalHttp = true)
        val owner = api()
        val peer = api()
        val outsider = api()
        val ownerId = owner.login(ownerName, password).id
        val peerId = peer.login(requireNotNull(System.getenv("VIREXO_ANDROID_TEST_PEER_USER")), password).id
        val outsiderId = outsider.login(requireNotNull(System.getenv("VIREXO_ANDROID_TEST_OUTSIDER_USER")), password).id
        val group = owner.createGroup(ownerId, "Synthetic Kotlin realtime room", "", listOf(peerId))
        val ownerEvents = Events()
        var peerEvents = Events()
        val outsiderEvents = Events()
        assertEquals("SESSION_CHANGED", assertFailsWith<ApiFailure> {
            owner.connectRealtime(peerId, ownerEvents::publish)
        }.code)
        val ownerSocket = owner.connectRealtime(ownerId, ownerEvents::publish)
        var peerSocket = peer.connectRealtime(peerId, peerEvents::publish)
        val outsiderSocket = outsider.connectRealtime(outsiderId, outsiderEvents::publish)
        try {
            ownerEvents.waitFor { it == RealtimeEvent.Connected }
            peerEvents.waitFor { it == RealtimeEvent.Connected }
            outsiderEvents.waitFor { it == RealtimeEvent.Connected }
            ownerSocket.join(group.id)
            peerSocket.join(group.id)
            outsiderSocket.join(group.id)
            ownerEvents.waitFor { it == RealtimeEvent.RoomJoined(group.id) }
            peerEvents.waitFor { it == RealtimeEvent.RoomJoined(group.id) }
            outsiderEvents.waitFor { it == RealtimeEvent.RoomRejected(group.id) }
            ownerSocket.typing(group.id, true)
            peerEvents.waitFor { it == RealtimeEvent.Typing(group.id, ownerId, true) }
            ownerSocket.typing(group.id, false)
            peerEvents.waitFor { it == RealtimeEvent.Typing(group.id, ownerId, false) }
            val send = PendingText.create(ownerId, group.id, "Synthetic Kotlin live message", System.currentTimeMillis())
            val messageId = owner.sendQueuedText(send)
            assertEquals(messageId, owner.sendQueuedText(send))
            val created = RealtimeEvent.RoomChanged(group.id, "message:new")
            ownerEvents.waitFor { it == created }
            peerEvents.waitFor { it == created }
            assertEquals(0, ownerEvents.countForMillis(300) { it == created })
            assertEquals(0, peerEvents.countForMillis(300) { it == created })
            assertEquals(0, outsiderEvents.countForMillis(300) { it == created })
            assertEquals(listOf(messageId), peer.recentMessages(group.id).map(ChatMessage::id))
            peerSocket.delivered(group.id, messageId)
            ownerEvents.waitFor { event -> event is RealtimeEvent.RoomChanged && event.roomId == group.id &&
                event.kind in setOf("receipt:update", "message:delivered") }
            assertEquals("delivered", owner.recentMessages(group.id).single().status)

            // Explicitly disconnect the Kotlin peer, send while absent, and recover through REST
            // plus a freshly authorized socket; no packet replay from the closed connection.
            peerSocket.close()
            val missed = owner.sendText(group.id, "Synthetic Kotlin missed message", "socket-missed-key")
            ownerEvents.waitFor { it == created }
            assertFalse(peerSocket.isConnected())
            assertEquals(listOf(messageId, missed), peer.recentMessages(group.id).map(ChatMessage::id))
            peerEvents = Events()
            peerSocket = peer.connectRealtime(peerId, peerEvents::publish)
            peerEvents.waitFor { it == RealtimeEvent.Connected }
            peerSocket.join(group.id)
            peerEvents.waitFor { it == RealtimeEvent.RoomJoined(group.id) }
            val after = owner.sendText(group.id, "Synthetic Kotlin reconnected message", "socket-reconnected-key")
            ownerEvents.waitFor { it == created }
            peerEvents.waitFor { it == created }
            assertEquals(0, peerEvents.countForMillis(300) { it == created })
            assertEquals(listOf(messageId, missed, after), peer.recentMessages(group.id).map(ChatMessage::id))
            owner.removeGroupMember(ownerId, group.id, peerId)
            peerEvents.waitFor { it == RealtimeEvent.AccessRevoked(group.id) }
            assertEquals(403, assertFailsWith<ApiFailure> { peer.recentMessages(group.id) }.status)
            owner.sendText(group.id, "Synthetic after member removal", "socket-after-removal-key")
            assertEquals(0, peerEvents.countForMillis(400) { it == created })
            assertTrue(ownerSocket.isConnected())
            val sameAccount = api()
            sameAccount.login(ownerName, password)
            try {
                val session = owner.loginSessions().single { it.current }
                assertFalse(sameAccount.revokeLoginSession(session.id))
                ownerEvents.waitFor { it == RealtimeEvent.Disconnected }
                assertEquals(401, assertFailsWith<ApiFailure> { owner.conversations() }.status)
                assertFalse(ownerSocket.isConnected())
                assertTrue(sameAccount.conversations().any { it.id == group.id })
            } finally {
                sameAccount.logout()
            }
        } finally {
            ownerSocket.close()
            peerSocket.close()
            outsiderSocket.close()
            runCatching { owner.logout() }
            runCatching { peer.logout() }
            runCatching { outsider.logout() }
        }
    }

    @Test fun realCallSignallingBindsSelectedSessionAndRecoversActiveState() {
        val raw = System.getenv("VIREXO_ANDROID_TEST_ORIGIN")
        assumeTrue("Disposable local API only", raw != null)
        val origin = requireNotNull(raw)
        require(origin.matches(Regex("http://127[.]0[.]0[.]1:[0-9]{1,5}")))
        val password = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_PASSWORD"))
        fun api() = VirexoApi(origin, allowLocalHttp = true)
        val caller = api()
        val callee = api()
        val sibling = api()
        val callerId = caller.login(requireNotNull(System.getenv("VIREXO_ANDROID_TEST_USER")), password).id
        val calleeName = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_PEER_USER"))
        val calleeId = callee.login(calleeName, password).id
        assertEquals(calleeId, sibling.login(calleeName, password).id)
        val room = caller.openDirect(callerId, calleeId).chat
        val a = Events()
        val b = Events()
        val other = Events()
        val sa = caller.connectRealtime(callerId, a::publish)
        val sb = callee.connectRealtime(calleeId, b::publish)
        val sc = sibling.connectRealtime(calleeId, other::publish)
        fun send(socket: RealtimeConnection, signal: CallSignal): Boolean {
            val ack = java.util.concurrent.CompletableFuture<Boolean>()
            socket.sendCallSignal(signal) { ack.complete(it) }
            return ack.get(8, TimeUnit.SECONDS)
        }
        try {
            a.waitFor { it == RealtimeEvent.Connected }
            b.waitFor { it == RealtimeEvent.Connected }
            other.waitFor { it == RealtimeEvent.Connected }
            val call = caller.startCall(callerId, room.id, "audio")
            b.waitFor { it == RealtimeEvent.CallChanged(call.id) }
            other.waitFor { it == RealtimeEvent.CallChanged(call.id) }
            assertEquals("ringing", callee.activeCall(calleeId)?.state)
            assertFalse(send(sa, CallSignal.Description(call.id, "offer", "v=0\r\n")))
            val active = callee.actOnCall(calleeId, call.id, CallAction.ACCEPT)
            assertTrue(active.selectedSession)
            a.waitFor { it == RealtimeEvent.CallChanged(call.id) }
            assertTrue(caller.callDetails(callerId, call.id).selectedSession)
            assertFalse(sibling.callDetails(calleeId, call.id).selectedSession)
            assertEquals("all", caller.callIceConfig(callerId, call.id).policy)
            assertFalse(send(sc, CallSignal.Description(call.id, "answer", "v=0\r\n")))
            assertTrue(send(sa, CallSignal.Description(call.id, "offer", "v=0\r\n")))
            val offer = (b.waitFor { it is RealtimeEvent.CallSignalReceived } as RealtimeEvent.CallSignalReceived).signal as CallSignal.Description
            assertEquals(call.id, offer.callId)
            assertEquals("offer", offer.kind)
            assertTrue(send(sb, CallSignal.Description(call.id, "answer", "v=0\r\n")))
            val answer = (a.waitFor { it is RealtimeEvent.CallSignalReceived } as RealtimeEvent.CallSignalReceived).signal as CallSignal.Description
            assertEquals("answer", answer.kind)
            assertTrue(send(sa, CallSignal.Ice(call.id, "candidate:fixture", "0", 0)))
            val ice = (b.waitFor { it is RealtimeEvent.CallSignalReceived } as RealtimeEvent.CallSignalReceived).signal as CallSignal.Ice
            assertEquals("candidate:fixture", ice.candidate)
            assertEquals(0, other.countForMillis(300) { it is RealtimeEvent.CallSignalReceived })
            assertEquals("ended", caller.actOnCall(callerId, call.id, CallAction.HANGUP).state)
            assertFalse(send(sa, CallSignal.Ice(call.id, "candidate:fixture", "0", 0)))
            assertNull(callee.activeCall(calleeId))
            val outgoing = caller.callHistory(callerId, limit = 1).entries.single()
            val incoming = sibling.callHistory(calleeId, limit = 1).entries.single()
            assertEquals(call.id, outgoing.id)
            assertEquals(call.id, incoming.id)
            assertEquals("outgoing", outgoing.direction)
            assertEquals("incoming", incoming.direction)
            assertEquals(callerId, incoming.peer.id)
            assertEquals(calleeId, outgoing.peer.id)
            assertEquals("hangup", incoming.reason)
            assertFalse(incoming.missed)
            assertNotNull(incoming.acceptedAt)
            assertEquals("SESSION_CHANGED", assertFailsWith<ApiFailure> { sibling.callHistory(callerId) }.code)
            val outsider = api()
            val outsiderId = outsider.login(requireNotNull(System.getenv("VIREXO_ANDROID_TEST_OUTSIDER_USER")), password).id
            try {
                assertTrue(outsider.callHistory(outsiderId).entries.none { it.id == call.id })
                assertEquals(404, assertFailsWith<ApiFailure> { outsider.callHistory(outsiderId, before = call.id) }.status)
            } finally { outsider.logout() }

        } finally {
            sa.close(); sb.close(); sc.close()
            caller.logout(); callee.logout(); sibling.logout()
        }
    }
}
