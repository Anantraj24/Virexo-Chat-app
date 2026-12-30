package com.virexo.app

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import com.virexo.transport.Chat
import org.webrtc.SurfaceViewRenderer
import org.webrtc.VideoTrack

@Composable
private fun CallVideo(track: VideoTrack, modifier: Modifier = Modifier, mirrored: Boolean = false) {
    key(track) {
        val context = LocalContext.current
        val renderer = remember {
            SurfaceViewRenderer(context).apply {
                init(NativeCallGraphics.egl.eglBaseContext, null)
                setMirror(mirrored)
            }
        }
        DisposableEffect(renderer, track) {
            track.addSink(renderer)
            onDispose {
                runCatching { track.removeSink(renderer) }
                renderer.release()
            }
        }
        AndroidView(factory = { renderer }, modifier = modifier)
    }
}

/** Media capture is only started after an explicit call/accept action and runtime permission. */
@Composable
internal fun NativeCallControls(ui: ChatUi, model: ChatViewModel, room: Chat? = null) {
    val controller = model.calls
    val state = controller.state
    val context = LocalContext.current
    var pending by remember(ui.identity?.id) { mutableStateOf<String?>(null) }
    var permissionDenied by remember(ui.identity?.id) { mutableStateOf(false) }
    var routeMenu by remember(state.call?.id) { mutableStateOf(false) }
    fun required(action: String) = if (action == "video" || action == "accept-video")
        arrayOf(Manifest.permission.RECORD_AUDIO, Manifest.permission.CAMERA) else arrayOf(Manifest.permission.RECORD_AUDIO)
    fun allowed(action: String) = required(action).all { ContextCompat.checkSelfPermission(context, it) == PackageManager.PERMISSION_GRANTED }
    fun execute(action: String) {
        permissionDenied = false
        if (action.startsWith("accept")) controller.accept()
        else room?.let { controller.start(it, action) }
    }
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        val action = pending
        pending = null
        if (action != null) {
            if (allowed(action)) execute(action) else permissionDenied = true
        }
    }
    fun request(action: String) {
        if (allowed(action)) execute(action)
        else { pending = action; launcher.launch(required(action)) }
    }
    if (room != null && !ui.cachedHistory && !room.isGroup && state.available && state.call == null) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            TextButton(onClick = { request("audio") }, enabled = !ui.busy && !state.busy && pending == null) { Text("Voice call") }
            TextButton(onClick = { request("video") }, enabled = !ui.busy && !state.busy && pending == null) { Text("Video call") }
        }
    }
    if (permissionDenied) Text("Call permission was not granted.", style = MaterialTheme.typography.bodySmall)
    if (room == null) state.call?.let { call ->
        val incoming = call.calleeId == ui.identity?.id
        AlertDialog(
            onDismissRequest = {},
            title = { Text(if (call.state == "ringing") if (incoming) "Incoming ${call.kind} call" else "Calling…" else "${call.kind.replaceFirstChar { it.uppercase() }} call") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(ui.chats.firstOrNull { it.id == call.roomId }?.name ?: "Direct conversation")
                    Text(state.status ?: "Checking call status…")
                    state.remoteVideo?.let { CallVideo(it, Modifier.fillMaxWidth().height(210.dp)) }
                    state.localVideo?.let { CallVideo(it, Modifier.width(100.dp).height(85.dp), mirrored = true) }
                    if (call.state == "active" && call.selectedSession && state.mediaConnected) {
                        Row {
                            TextButton(onClick = controller::mute) { Text(if (state.micMuted) "Unmute" else "Mute") }
                            Box {
                                TextButton(onClick = { routeMenu = true }, enabled = state.audioRoutes.choices.isNotEmpty()) {
                                    Text("Audio output")
                                }
                                DropdownMenu(expanded = routeMenu && state.audioRoutes.choices.isNotEmpty(), onDismissRequest = { routeMenu = false }) {
                                    state.audioRoutes.choices.forEach { route ->
                                        DropdownMenuItem(text = { Text(route.label) }, onClick = {
                                            routeMenu = false
                                            controller.selectAudioRoute(route.id)
                                        })
                                    }
                                }
                            }
                        }
                        Text("Current audio: ${state.audioRoutes.selectedLabel}", style = MaterialTheme.typography.bodySmall)
                        state.audioRoutes.feedback?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
                        if (call.kind == "video") Row {
                            TextButton(onClick = controller::camera) { Text(if (state.cameraOff) "Camera on" else "Camera off") }
                            TextButton(onClick = controller::switchCamera) { Text("Switch camera") }
                        }
                    }
                    if (permissionDenied) Text("Microphone/camera permission is required.")
                }
            },
            confirmButton = {
                if (call.state == "ringing" && incoming) Button(onClick = { request(if (call.kind == "video") "accept-video" else "accept-audio") },
                    enabled = !state.busy && pending == null) { Text("Accept") }
                else Button(onClick = controller::hangup, enabled = !state.busy) { Text(if (call.state == "ringing") "Cancel" else "End call") }
            },
            dismissButton = {
                if (call.state == "ringing" && incoming) TextButton(onClick = controller::decline, enabled = !state.busy) { Text("Decline") }
                else TextButton(onClick = controller::refresh, enabled = !state.busy) { Text("Refresh") }
            },
        )
    }
    if (state.call == null && room == null) state.status?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
}
