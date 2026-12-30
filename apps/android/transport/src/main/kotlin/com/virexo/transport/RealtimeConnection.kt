package com.virexo.transport

import io.socket.client.AckWithTimeout
import io.socket.client.IO
import io.socket.client.Socket
import okhttp3.ConnectionSpec
import okhttp3.OkHttpClient
import org.json.JSONObject
import java.net.URI
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference

/** Events are invalidation hints, not trusted cached messages. Revalidate data via the API. */
sealed interface RealtimeEvent {
    data object Connected : RealtimeEvent
    data object Disconnected : RealtimeEvent
    data object ConnectionFailed : RealtimeEvent
    data class RoomJoined(val roomId: String) : RealtimeEvent
    data class RoomRejected(val roomId: String) : RealtimeEvent
    data class RoomChanged(val roomId: String, val kind: String) : RealtimeEvent
    data class AccessRevoked(val roomId: String) : RealtimeEvent
    data class Typing(val roomId: String, val userId: String, val active: Boolean) : RealtimeEvent
    data class CallChanged(val callId: String) : RealtimeEvent
    data class CallSignalReceived(val signal: CallSignal) : RealtimeEvent
}

/**
 * One fresh authenticated socket per login. Automatic manager reconnection is disabled:
 * the consumer must obtain a newly server-validated socket after interruption.
 * Callbacks occur on the socket event thread; dispatch UI changes to the main thread.
 */
class RealtimeConnection internal constructor(
    origin: URI,
    accessToken: String,
    private val isCurrent: () -> Boolean,
    private val observer: (RealtimeEvent) -> Unit,
) : AutoCloseable {
    private val closed = AtomicBoolean(false)
    private val desired = AtomicReference<String?>(null)
    private val joinGeneration = AtomicLong(0)
    private val joined = AtomicReference<String?>(null)
    private val httpClient = OkHttpClient.Builder()
        .followRedirects(false)
        .followSslRedirects(false)
        .connectionSpecs(if (origin.scheme == "https") listOf(ConnectionSpec.MODERN_TLS) else listOf(ConnectionSpec.CLEARTEXT))
        .connectTimeout(8, TimeUnit.SECONDS)
        .build()
    private val socket = IO.socket(origin, IO.Options.builder()
        .setForceNew(true)
        .setMultiplex(false)
        .setReconnection(false)
        .setTimeout(8_000)
        .setTransports(arrayOf("websocket"))
        .setAuth(mapOf("token" to accessToken))
        .build().apply {
            callFactory = httpClient
            webSocketFactory = httpClient
        })

    init {
        socket.on(Socket.EVENT_CONNECT) { publish(RealtimeEvent.Connected) }
        socket.on(Socket.EVENT_DISCONNECT) {
            joined.set(null)
            desired.set(null)
            publish(RealtimeEvent.Disconnected)
        }
        socket.on(Socket.EVENT_CONNECT_ERROR) {
            joined.set(null)
            desired.set(null)
            publish(RealtimeEvent.ConnectionFailed)
        }
        socket.on("conversation:access_revoked") { args ->
            val room = roomId(args.firstOrNull()) ?: return@on
            if (joined.get() == room || desired.get() == room) {
                joined.compareAndSet(room, null)
                desired.compareAndSet(room, null)
            }
            publish(RealtimeEvent.AccessRevoked(room))
        }
        listOf("message:new", "message:edited", "message:deleted", "message:pinned", "message:unpinned",
            "message:reaction_added", "message:reaction_removed", "receipt:update",
            "message:read", "message:delivered", "conversation:posting_changed", "unread:update").forEach { name ->
            socket.on(name) { args ->
                val room = roomId(args.firstOrNull()) ?: return@on
                // Most events require room membership; unread changes can arrive in the account room.
                if (joined.get() == room || name == "unread:update") publish(RealtimeEvent.RoomChanged(room, name))
            }
        }
        socket.on("call:changed") { args ->
            val id = (args.firstOrNull() as? JSONObject)?.opt("callId") as? String ?: return@on
            if (validId(id)) publish(RealtimeEvent.CallChanged(id))
        }
        socket.on("call:signal") { args ->
            CallSignalCodec.decode(args.firstOrNull())?.let { publish(RealtimeEvent.CallSignalReceived(it)) }
        }
        socket.on("typing:indicator") { args ->
            val payload = args.firstOrNull() as? JSONObject ?: return@on
            val room = roomId(payload) ?: return@on
            val user = payload.opt("userId") as? String ?: return@on
            val active = payload.opt("isTyping") as? Boolean ?: return@on
            if (joined.get() == room && validId(user)) publish(RealtimeEvent.Typing(room, user, active))
        }
    }

    internal fun start() {
        if (!closed.get() && isCurrent()) socket.connect()
    }

    fun isConnected(): Boolean = !closed.get() && isCurrent() && socket.connected()

    /** Join the single visible room, with server acknowledgement and stale-join protection. */
    fun join(roomId: String) {
        require(validId(roomId))
        if (!isConnected()) return
        if (joined.get() == roomId && desired.get() == roomId) return
        val attempt = joinGeneration.incrementAndGet()
        val previous = desired.getAndSet(roomId)
        if (previous != null && previous != roomId) leaveOnSocket(previous)
        joined.set(null)
        socket.emit("conversation:join", JSONObject().put("conversationId", roomId), object : AckWithTimeout(5_000) {
            override fun onTimeout() { reject(roomId, attempt) }
            override fun onSuccess(vararg args: Any?) {
                val ack = args.firstOrNull() as? JSONObject
                if (!isConnected() || desired.get() != roomId || joinGeneration.get() != attempt) {
                    // The room may have been joined after the UI navigated away.
                    if (desired.get() != roomId && isConnected()) leaveOnSocket(roomId)
                    return
                }
                if (ack?.opt("success") == true && ack.opt("conversationId") == roomId) {
                    joined.set(roomId)
                    publish(RealtimeEvent.RoomJoined(roomId))
                } else reject(roomId, attempt)
            }
        })
    }

    private fun reject(roomId: String, attempt: Long) {
        if (joinGeneration.get() == attempt && desired.compareAndSet(roomId, null)) {
            joined.compareAndSet(roomId, null)
            if (isConnected()) leaveOnSocket(roomId)
            publish(RealtimeEvent.RoomRejected(roomId))
        }
    }

    private fun leaveOnSocket(roomId: String) {
        socket.emit("conversation:leave", JSONObject().put("conversationId", roomId))
    }

    fun leave(roomId: String) {
        if (!validId(roomId)) return
        if (desired.compareAndSet(roomId, null)) joinGeneration.incrementAndGet()
        joined.compareAndSet(roomId, null)
        if (isConnected()) leaveOnSocket(roomId)
    }

    fun typing(roomId: String, active: Boolean) {
        if (isConnected() && joined.get() == roomId) {
            socket.emit(if (active) "typing:start" else "typing:stop", JSONObject().put("conversationId", roomId))
        }
    }

    fun delivered(roomId: String, messageId: String) {
        if (isConnected() && joined.get() == roomId && validId(messageId)) {
            socket.emit("message:delivered", JSONObject().put("conversationId", roomId).put("messageId", messageId))
        }
    }

    fun sendCallSignal(signal: CallSignal, completed: (Boolean) -> Unit) {
        val payload = CallSignalCodec.encode(signal)
        if (payload == null || !isConnected()) { completed(false); return }
        socket.emit("call:signal", payload, object : AckWithTimeout(5_000) {
            override fun onTimeout() { completed(false) }
            override fun onSuccess(vararg args: Any?) {
                completed(isConnected() && (args.firstOrNull() as? JSONObject)?.opt("success") == true)
            }
        })
    }

    private fun publish(event: RealtimeEvent) {
        if (!closed.get() && isCurrent()) {
            try { observer(event) } catch (_: RuntimeException) { /* Observer errors must not stop the socket's event loop. */ }
        }
    }

    override fun close() {
        if (!closed.compareAndSet(false, true)) return
        desired.set(null)
        joined.set(null)
        socket.off()
        socket.disconnect()
        httpClient.dispatcher.cancelAll()
        httpClient.connectionPool.evictAll()
        httpClient.dispatcher.executorService.shutdown()
    }

    private fun roomId(value: Any?): String? =
        ((value as? JSONObject)?.opt("conversationId") as? String)?.takeIf(::validId)

    private fun validId(value: String): Boolean = value.matches(Regex("[a-zA-Z0-9_-]{1,128}"))
}
