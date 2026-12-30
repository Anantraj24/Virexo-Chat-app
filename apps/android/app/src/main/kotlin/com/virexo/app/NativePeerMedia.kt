package com.virexo.app

import android.content.Context
import android.media.AudioDeviceInfo
import android.media.AudioDeviceCallback
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import com.virexo.transport.CallIceConfig
import com.virexo.transport.CallSignal
import org.webrtc.*
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/** A single process EGL root avoids releasing a context while a Compose renderer is being removed. */
internal object NativeCallGraphics {
    val egl: EglBase by lazy { EglBase.create() }
}

/** WebRTC owns media tracks; all public mutations are serialized and teardown is idempotent. */
internal class NativePeerMedia(
    context: Context, private val callId: String, private val video: Boolean, private val config: CallIceConfig,
    private val emit: (CallSignal) -> Unit, private val onVideo: (VideoTrack?, VideoTrack?) -> Unit,
    private val onConnection: (PeerConnection.PeerConnectionState) -> Unit,
    private val onError: () -> Unit,
    private val onAudioRoutes: (CallAudioRoutes) -> Unit,
) : AutoCloseable {
    private val app = context.applicationContext
    private val executor = Executors.newSingleThreadExecutor()
    private val closed = AtomicBoolean(false)
    private var factory: PeerConnectionFactory? = null
    private var peer: PeerConnection? = null
    private var audioSource: AudioSource? = null
    private var audioTrack: AudioTrack? = null
    private var videoSource: VideoSource? = null
    private var localVideo: VideoTrack? = null
    private var remoteVideo: VideoTrack? = null
    private var camera: CameraVideoCapturer? = null
    private var texture: SurfaceTextureHelper? = null
    private var remoteSet = false
    private var remotePending = false
    private var offered = false
    private var capturing = false
    private val pendingIce = mutableListOf<IceCandidate>()
    private val audio = app.getSystemService(AudioManager::class.java)
    private var originalMode: Int? = null
    private var originalSpeaker: Boolean? = null
    private var deviceCallback: AudioDeviceCallback? = null
    private var removeRouteListener: (() -> Unit)? = null

    private fun submit(action: () -> Unit) {
        if (closed.get()) return
        runCatching {
            executor.execute {
                if (!closed.get()) try { action() } catch (_: Exception) { if (!closed.get()) onError() }
            }
        }
    }

    fun start(caller: Boolean) = submit {
        PeerConnectionFactory.initialize(PeerConnectionFactory.InitializationOptions.builder(app).createInitializationOptions())
        val egl = NativeCallGraphics.egl.eglBaseContext
        val createdFactory = PeerConnectionFactory.builder()
            .setVideoEncoderFactory(DefaultVideoEncoderFactory(egl, true, true))
            .setVideoDecoderFactory(DefaultVideoDecoderFactory(egl)).createPeerConnectionFactory()
        factory = createdFactory
        val iceServers = config.servers.map { server ->
            PeerConnection.IceServer.builder(server.urls).setUsername(server.username).setPassword(server.credential).createIceServer()
        }
        val configuration = PeerConnection.RTCConfiguration(iceServers).apply {
            sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
            iceTransportsType = if (config.policy == "relay") PeerConnection.IceTransportsType.RELAY else PeerConnection.IceTransportsType.ALL
        }
        val connection = createdFactory.createPeerConnection(configuration, observer()) ?: error("Peer creation failed")
        peer = connection
        audio?.let {
            originalMode = it.mode
            originalSpeaker = it.isSpeakerphoneOn
            it.mode = AudioManager.MODE_IN_COMMUNICATION
            observeAudioRoutes(it)
        }
        val mic = createdFactory.createAudioSource(MediaConstraints())
        audioSource = mic
        val track = createdFactory.createAudioTrack("virexo-audio", mic)
        audioTrack = track
        connection.addTrack(track, listOf("virexo")) ?: error("Audio track failed")
        if (video) {
            val enumerator: CameraEnumerator = if (Camera2Enumerator.isSupported(app)) Camera2Enumerator(app) else Camera1Enumerator(false)
            val cameraId = enumerator.deviceNames.firstOrNull { enumerator.isFrontFacing(it) }
                ?: enumerator.deviceNames.firstOrNull() ?: error("Camera unavailable")
            val capturer = enumerator.createCapturer(cameraId, null) ?: error("Camera unavailable")
            camera = capturer
            val helper = SurfaceTextureHelper.create("VirexoCallCamera", egl)
            texture = helper
            val source = createdFactory.createVideoSource(false)
            videoSource = source
            capturer.initialize(helper, app, source.capturerObserver)
            val local = createdFactory.createVideoTrack("virexo-video", source)
            localVideo = local
            connection.addTrack(local, listOf("virexo")) ?: error("Video track failed")
            capturer.startCapture(640, 480, 24)
            capturing = true
            onVideo(local, null)
        }
        if (caller) describe("offer")
    }

    private fun observer() = object : PeerConnection.Observer {
        override fun onSignalingChange(state: PeerConnection.SignalingState) = Unit
        override fun onIceConnectionChange(state: PeerConnection.IceConnectionState) = Unit
        override fun onIceConnectionReceivingChange(receiving: Boolean) = Unit
        override fun onIceGatheringChange(state: PeerConnection.IceGatheringState) = Unit
        override fun onIceCandidate(candidate: IceCandidate) {
            if (!closed.get()) emit(CallSignal.Ice(callId, candidate.sdp, candidate.sdpMid, candidate.sdpMLineIndex))
        }
        override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>) = Unit
        override fun onAddStream(stream: MediaStream) = Unit
        override fun onRemoveStream(stream: MediaStream) = Unit
        override fun onDataChannel(channel: DataChannel) = Unit
        override fun onRenegotiationNeeded() = Unit
        override fun onConnectionChange(state: PeerConnection.PeerConnectionState) {
            if (!closed.get()) onConnection(state)
        }
        override fun onAddTrack(receiver: RtpReceiver, streams: Array<out MediaStream>) {
            val track = receiver.track() as? VideoTrack ?: return
            submit {
                remoteVideo = track
                onVideo(localVideo, track)
            }
        }
        override fun onTrack(transceiver: RtpTransceiver) {
            val track = transceiver.receiver.track() as? VideoTrack ?: return
            submit { remoteVideo = track; onVideo(localVideo, track) }
        }
    }

    private fun sdpObserver(created: ((SessionDescription) -> Unit)? = null, applied: (() -> Unit)? = null) =
        object : SdpObserver {
            override fun onCreateSuccess(description: SessionDescription) { submit { created?.invoke(description) } }
            override fun onSetSuccess() { submit { applied?.invoke() } }
            override fun onCreateFailure(error: String) { if (!closed.get()) onError() }
            override fun onSetFailure(error: String) { if (!closed.get()) onError() }
        }

    private fun describe(kind: String) {
        val connection = peer ?: return
        if (kind == "offer" && offered) return
        if (kind == "offer") offered = true
        val observer = sdpObserver(created = { local ->
            connection.setLocalDescription(sdpObserver(applied = {
                val sdp = connection.localDescription?.description ?: error("Missing local description")
                emit(CallSignal.Description(callId, kind, sdp))
            }), local)
        })
        if (kind == "offer") connection.createOffer(observer, MediaConstraints())
        else connection.createAnswer(observer, MediaConstraints())
    }

    fun receive(signal: CallSignal) = submit {
        if (signal.callId != callId) return@submit
        val connection = peer ?: return@submit
        when (signal) {
            is CallSignal.Ice -> {
                val candidate = IceCandidate(signal.sdpMid ?: "", signal.sdpMLineIndex ?: -1, signal.candidate)
                if (remoteSet) {
                    if (!connection.addIceCandidate(candidate)) onError()
                } else if (pendingIce.size < 128) pendingIce.add(candidate)
            }
            is CallSignal.Description -> {
                if (remoteSet || remotePending) return@submit
                if (signal.kind == "answer" && !offered || signal.kind == "offer" && offered) return@submit
                remotePending = true
                val description = SessionDescription(if (signal.kind == "offer") SessionDescription.Type.OFFER else SessionDescription.Type.ANSWER, signal.sdp)
                connection.setRemoteDescription(sdpObserver(applied = {
                    remoteSet = true
                    remotePending = false
                    pendingIce.forEach { if (!connection.addIceCandidate(it)) onError() }
                    pendingIce.clear()
                    if (signal.kind == "offer") describe("answer")
                }), description)
            }
        }
    }

    fun mute(muted: Boolean) = submit { audioTrack?.setEnabled(!muted) }
    fun cameraEnabled(enabled: Boolean) = submit {
        val capturer = camera ?: return@submit
        localVideo?.setEnabled(enabled)
        if (enabled && !capturing) { capturer.startCapture(640, 480, 24); capturing = true }
        else if (!enabled && capturing) { capturer.stopCapture(); capturing = false }
    }
    fun switchCamera() = submit { if (capturing) camera?.switchCamera(null) }
    private fun routeLabel(device: AudioDeviceInfo): String {
        val kind = when (device.type) {
            AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> "Earpiece"
            AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> "Speaker"
            AudioDeviceInfo.TYPE_BLUETOOTH_SCO, AudioDeviceInfo.TYPE_BLE_HEADSET,
            AudioDeviceInfo.TYPE_BLE_SPEAKER, AudioDeviceInfo.TYPE_HEARING_AID -> "Bluetooth"
            AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADPHONES -> "Wired audio"
            AudioDeviceInfo.TYPE_USB_DEVICE, AudioDeviceInfo.TYPE_USB_HEADSET -> "USB audio"
            else -> "Other audio"
        }
        // System-provided display name stays in the call UI, never sent or logged.
        val name = device.productName?.toString()?.trim()?.take(48).orEmpty()
        return if (kind in setOf("Bluetooth", "Wired audio", "USB audio", "Other audio") && name.isNotEmpty()) "$kind: $name" else kind
    }

    private fun readRoutes(manager: AudioManager, feedback: String? = null): CallAudioRoutes =
        if (Build.VERSION.SDK_INT >= 31) {
            val devices = manager.availableCommunicationDevices.filter { it.isSink }.map { CallAudioRoute(it.id, routeLabel(it)) }
            val current = manager.communicationDevice?.let { CallAudioRoute(it.id, routeLabel(it)) }
            CallAudioRoutePolicy.modern(devices, current, feedback)
        } else CallAudioRoutePolicy.legacy(manager.isSpeakerphoneOn, feedback)

    private fun publishRoutes(manager: AudioManager, feedback: String? = null) {
        if (!closed.get()) onAudioRoutes(runCatching { readRoutes(manager, feedback) }
            .getOrElse { CallAudioRoutes(feedback = "Audio route unavailable on this device.") })
    }

    private fun observeAudioRoutes(manager: AudioManager) {
        if (Build.VERSION.SDK_INT >= 31) {
            // Notify only while this foreground media engine owns the call; no Bluetooth scanning.
            val listener = AudioManager.OnCommunicationDeviceChangedListener { publishRoutes(manager) }
            runCatching {
                manager.addOnCommunicationDeviceChangedListener(executor, listener)
                removeRouteListener = { manager.removeOnCommunicationDeviceChangedListener(listener) }
            }
            val callback = object : AudioDeviceCallback() {
                override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>) { submit { publishRoutes(manager) } }
                override fun onAudioDevicesRemoved(removedDevices: Array<out AudioDeviceInfo>) { submit { publishRoutes(manager) } }
            }
            runCatching {
                manager.registerAudioDeviceCallback(callback, Handler(Looper.getMainLooper()))
                deviceCallback = callback
            }
        }
        publishRoutes(manager)
    }

    fun selectAudioRoute(id: Int) = submit {
        val manager = audio ?: return@submit
        val outcome = runCatching {
            if (!CallAudioRoutePolicy.mayRequest(readRoutes(manager), id)) return@runCatching "Audio output is no longer available."
            if (Build.VERSION.SDK_INT >= 31) {
                if (id == CallAudioRoutePolicy.SYSTEM_DEFAULT) {
                    manager.clearCommunicationDevice()
                    null
                } else {
                    val device = manager.availableCommunicationDevices.firstOrNull { it.isSink && it.id == id }
                        ?: return@runCatching "Audio output is no longer available."
                    if (!manager.setCommunicationDevice(device)) "Audio output selection was rejected."
                    else if (manager.communicationDevice?.id != id) "Waiting for the system route."
                    else null
                }
            } else {
                manager.isSpeakerphoneOn = id == CallAudioRoutePolicy.LEGACY_SPEAKER
                if (manager.isSpeakerphoneOn != (id == CallAudioRoutePolicy.LEGACY_SPEAKER)) "Audio output selection was not confirmed."
                else null
            }
        }.getOrElse { "Audio output unavailable on this device." }
        publishRoutes(manager, outcome)
    }

    override fun close() {
        if (!closed.compareAndSet(false, true)) return
        executor.execute {
            // Stop capture/tracks and release each even if a device driver throws.
            pendingIce.clear()
            runCatching { if (capturing) camera?.stopCapture() }
            capturing = false
            runCatching { camera?.dispose() }
            runCatching { localVideo?.setEnabled(false) }
            runCatching { audioTrack?.setEnabled(false) }
            runCatching { peer?.close() }
            runCatching { peer?.dispose() }
            runCatching { localVideo?.dispose() }
            runCatching { audioTrack?.dispose() }
            runCatching { videoSource?.dispose() }
            runCatching { audioSource?.dispose() }
            runCatching { texture?.dispose() }
            runCatching { factory?.dispose() }
            runCatching { removeRouteListener?.invoke() }
            removeRouteListener = null
            runCatching { deviceCallback?.let { audio?.unregisterAudioDeviceCallback(it) } }
            deviceCallback = null
            runCatching {
                if (originalMode != null && Build.VERSION.SDK_INT >= 31) audio?.clearCommunicationDevice()
                if (Build.VERSION.SDK_INT < 31) originalSpeaker?.let { audio?.isSpeakerphoneOn = it }
                originalMode?.let { audio?.mode = it }
            }
            executor.shutdown()
        }
    }
}
