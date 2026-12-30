package com.virexo.app

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.virexo.transport.*
import kotlinx.coroutines.*
import org.webrtc.PeerConnection
import org.webrtc.VideoTrack

internal data class NativeCallUi(
    val available: Boolean = false,
    val call: DirectCall? = null,
    val busy: Boolean = false,
    val status: String? = null,
    val micMuted: Boolean = false,
    val cameraOff: Boolean = false,
    val audioRoutes: CallAudioRoutes = CallAudioRoutes(),
    val localVideo: VideoTrack? = null,
    val remoteVideo: VideoTrack? = null,
    val mediaConnected: Boolean = false,
)

/** Foreground one-to-one calling, backed by the shared session-bound signalling API. */
internal class NativeCallController(
    private val context: Context, private val scope: CoroutineScope,
    private val api: VirexoApi?, private val account: () -> String?,
    private val connection: () -> RealtimeConnection?,
) {
    var state by mutableStateOf(NativeCallUi())
        private set
    private var foreground = false
    private var requested = false
    private var requestedRoom: String? = null
    private var generation = 0L
    private var refreshJob: Job? = null
    private var ringJob: Job? = null
    private var connectJob: Job? = null
    private var media: NativePeerMedia? = null
    private var mediaLoading = false
    private var endingCallId: String? = null
    private val signals = mutableListOf<CallSignal>()

    fun foreground(visible: Boolean) {
        foreground = visible
        if (visible) refresh()
        else {
            val call = state.call
            val own = requested
            clearMedia()
            if (call != null && own) end(call, if (call.state == "active") CallAction.HANGUP else CallAction.CANCEL)
        }
    }

    fun reset() {
        generation++
        requested = false
        requestedRoom = null
        endingCallId = null
        refreshJob?.cancel()
        refreshJob = null
        clearMedia()
        state = NativeCallUi()
    }

    private fun clearMedia() {
        ringJob?.cancel(); ringJob = null
        connectJob?.cancel(); connectJob = null
        media?.close(); media = null
        mediaLoading = false
        signals.clear()
        state = state.copy(localVideo = null, remoteVideo = null, mediaConnected = false, micMuted = false, cameraOff = false, audioRoutes = CallAudioRoutes())
    }

    fun socketLost() {
        val call = state.call ?: return
        val own = requested
        clearMedia()
        state = state.copy(status = "Call connection interrupted.")
        if (own && call.state == "active") end(call, CallAction.HANGUP)
        else if (own && call.state == "ringing") end(call, CallAction.CANCEL)
    }

    fun refresh() {
        val user = account() ?: return
        val client = api ?: return
        if (!foreground || refreshJob?.isActive == true || state.busy) return
        val revision = generation
        refreshJob = scope.launch {
            try {
                val current = state.call
                val call = withContext(Dispatchers.IO) {
                    if (current != null) client.callDetails(user, current.id) else client.activeCall(user)
                }
                if (generation != revision || account() != user) return@launch
                state = state.copy(available = true)
                update(call)
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (failure: ApiFailure) {
                if (generation != revision) return@launch
                if (failure.status in setOf(401, 403, 404)) {
                    clearMedia()
                    requested = false
                    requestedRoom = null
                    state = NativeCallUi(status = if (state.call != null) "Call no longer available." else null)
                }
            } catch (_: Exception) {
                if (generation == revision && state.call != null) state = state.copy(status = "Call status unavailable. Check connection.")
            } finally { if (generation == revision) refreshJob = null }
        }
    }

    fun onSignal(signal: CallSignal) {
        if (!foreground || state.call?.id != signal.callId || !requested) return
        val engine = media
        if (engine != null && CallOwnership.ownsMedia(state.call, account(), requested, foreground)) engine.receive(signal)
        else if (signals.size < 128) signals.add(signal)
    }

    fun start(room: Chat, kind: String) {
        if (!CallOwnership.mayStart(room.isGroup, state.available, foreground, connection()?.isConnected() == true,
                state.busy || state.call != null)) return
        val user = account() ?: return
        val client = api ?: return
        requested = true
        requestedRoom = room.id
        state = state.copy(busy = true, status = null)
        val rev = generation
        scope.launch {
            try {
                val call = withContext(Dispatchers.IO) { client.startCall(user, room.id, kind) }
                if (generation != rev || account() != user) return@launch
                if (!foreground) { end(call, CallAction.CANCEL); return@launch }
                update(call)
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (_: Exception) {
                if (generation == rev) state = state.copy(status = "Call start was not confirmed. Checking active call before retrying.")
            } finally {
                if (generation == rev) { state = state.copy(busy = false); refresh() }
            }
        }
    }

    fun accept() {
        val call = state.call ?: return
        if (!foreground || state.busy || call.state != "ringing" || call.calleeId != account() || connection()?.isConnected() != true) return
        requested = true; requestedRoom = call.roomId
        act(call, CallAction.ACCEPT)
    }

    fun decline() { state.call?.takeIf { it.state == "ringing" && it.calleeId == account() }?.let { act(it, CallAction.DECLINE) } }
    fun hangup() {
        val call = state.call ?: return
        val action = when {
            call.state == "active" && call.selectedSession -> CallAction.HANGUP
            call.state == "ringing" && call.callerId == account() && requested -> CallAction.CANCEL
            call.state == "ringing" && call.calleeId == account() -> CallAction.DECLINE
            else -> return
        }
        end(call, action)
    }

    private fun end(call: DirectCall, action: CallAction) {
        if (endingCallId == call.id) return
        endingCallId = call.id
        clearMedia()
        requested = false; requestedRoom = null
        act(call, action)
    }

    private fun act(call: DirectCall, action: CallAction) {
        val user = account() ?: return
        val client = api ?: return
        if (state.busy && action == CallAction.ACCEPT) return
        val rev = generation
        state = state.copy(busy = true)
        scope.launch {
            try {
                val next = withContext(Dispatchers.IO) { client.actOnCall(user, call.id, action) }
                if (generation != rev || user != account()) return@launch
                update(next)
                if (!foreground && next.state == "active" && next.selectedSession) end(next, CallAction.HANGUP)
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (_: Exception) {
                if (generation == rev) {
                    clearMedia(); requested = false; requestedRoom = null
                    state = state.copy(status = "Call action was not confirmed. Refreshing status.")
                }
            } finally { if (generation == rev) {
                if (endingCallId == call.id) endingCallId = null
                state = state.copy(busy = false); refresh()
            } }
        }
    }

    private fun update(call: DirectCall?) {
        if (call == null || call.state == "ended") {
            clearMedia()
            requested = false; requestedRoom = null
            state = state.copy(call = null, status = call?.reason?.let { "Call ended: $it" } ?: state.status)
            return
        }
        if (requestedRoom != null && call.roomId != requestedRoom) { requested = false; requestedRoom = null; clearMedia() }
        if (state.call?.id != null && state.call?.id != call.id) clearMedia()
        if (call.state == "active" && !call.selectedSession) {
            clearMedia(); requested = false; requestedRoom = null
            state = state.copy(call = null, status = "Call answered on another login.")
            return
        }
        state = state.copy(call = call, status = if (call.state == "ringing") "Ringing" else if (state.mediaConnected) "Connected" else "Connecting media")
        if (call.state == "ringing") {
            ringJob?.cancel()
            ringJob = scope.launch {
                delay((call.ringExpiresAt - System.currentTimeMillis() + 250).coerceIn(250, 30_500))
                refresh()
            }
        } else if (CallOwnership.ownsMedia(call, account(), requested, foreground)) prepareMedia(call)
        else state = state.copy(status = "Call active without media on this device. End the call before trying again.")
    }

    private fun prepareMedia(call: DirectCall) {
        val user = account() ?: return
        val client = api ?: return
        if (media != null || mediaLoading) return
        mediaLoading = true
        val rev = generation
        scope.launch {
            try {
                val ice = withContext(Dispatchers.IO) { client.callIceConfig(user, call.id) }
                if (generation != rev || state.call?.id != call.id ||
                    !CallOwnership.ownsMedia(state.call, account(), requested, foreground)) return@launch
                fun active() = generation == rev && state.call?.id == call.id && requested && foreground
                val engine = NativePeerMedia(context, call.id, call.kind == "video", ice,
                    emit = { signal -> scope.launch {
                        if (active()) connection()?.sendCallSignal(signal) { success ->
                            if (!success) scope.launch { if (active()) failMedia(call) }
                        } ?: failMedia(call)
                    } },
                    onVideo = { local, remote -> scope.launch { if (active()) state = state.copy(localVideo = local, remoteVideo = remote) } },
                    onConnection = { status -> scope.launch {
                        if (active()) when (status) {
                            PeerConnection.PeerConnectionState.CONNECTED -> {
                                connectJob?.cancel(); state = state.copy(mediaConnected = true, status = "Connected")
                            }
                            PeerConnection.PeerConnectionState.DISCONNECTED -> {
                                state = state.copy(mediaConnected = false, status = "Media disconnected")
                                connectJob?.cancel()
                                connectJob = scope.launch { delay(8_000); if (active() && !state.mediaConnected) failMedia(call) }
                            }
                            PeerConnection.PeerConnectionState.FAILED -> failMedia(call)
                            else -> state = state.copy(status = status.name.lowercase().replaceFirstChar { it.uppercase() })
                        }
                    } },
                    onError = { scope.launch { if (active()) failMedia(call) } },
                    onAudioRoutes = { routes -> scope.launch { if (active() && media != null) state = state.copy(audioRoutes = routes) } })
                media = engine
                engine.start(caller = call.callerId == user)
                signals.toList().also { signals.clear() }.forEach(engine::receive)
                connectJob = scope.launch { delay(20_000); if (active() && !state.mediaConnected) failMedia(call) }
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (_: Exception) { if (generation == rev && state.call?.id == call.id) failMedia(call) }
            finally { mediaLoading = false }
        }
    }

    private fun failMedia(call: DirectCall) {
        state = state.copy(status = "Could not establish call media.")
        end(call, CallAction.HANGUP)
    }

    fun mute() {
        val engine = media ?: return
        val muted = !state.micMuted
        engine.mute(muted); state = state.copy(micMuted = muted)
    }
    fun camera() {
        val engine = media ?: return
        val off = !state.cameraOff
        engine.cameraEnabled(!off); state = state.copy(cameraOff = off)
    }
    fun selectAudioRoute(id: Int) {
        val engine = media ?: return
        if (state.mediaConnected && CallAudioRoutePolicy.mayRequest(state.audioRoutes, id)) engine.selectAudioRoute(id)
    }
    fun switchCamera() { media?.switchCamera() }
}
