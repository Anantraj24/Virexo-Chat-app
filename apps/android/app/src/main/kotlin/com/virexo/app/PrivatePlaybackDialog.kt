package com.virexo.app

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.view.SurfaceHolder
import android.view.SurfaceView
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import kotlinx.coroutines.delay

/** Foreground-only preview of authorized in-memory media; no autoplay or permanent copy. */
@Composable
internal fun PrivatePlaybackDialog(playback: AttachmentPlayback, onClose: () -> Unit) {
    val context = LocalContext.current
    val audio = remember(context) { context.getSystemService(Context.AUDIO_SERVICE) as AudioManager }
    val player = remember(playback) { MediaPlayer() }
    val attributes = remember {
        AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MOVIE).build()
    }
    var ready by remember(playback) { mutableStateOf(false) }
    var playing by remember(playback) { mutableStateOf(false) }
    var surfaceReady by remember(playback) { mutableStateOf(false) }
    var duration by remember(playback) { mutableIntStateOf(0) }
    var position by remember(playback) { mutableIntStateOf(0) }
    var seeking by remember(playback) { mutableStateOf<Float?>(null) }
    var error by remember(playback) { mutableStateOf<String?>(null) }
    val isVideo = playback.target.attachment.type == "video"
    val focus = remember(player) {
        AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
            .setAudioAttributes(attributes).setWillPauseWhenDucked(true)
            .setOnAudioFocusChangeListener { change ->
                if (change < 0) {
                    runCatching { if (player.isPlaying) player.pause() }
                    playing = false
                }
            }.build()
    }
    fun pause() {
        runCatching { if (player.isPlaying) player.pause() }
        playing = false
        audio.abandonAudioFocusRequest(focus)
    }
    DisposableEffect(player) {
        try {
            player.setAudioAttributes(attributes)
            player.setDataSource(playback.source)
            player.setOnPreparedListener {
                ready = true
                duration = runCatching { it.duration }.getOrDefault(0).coerceAtLeast(0)
            }
            player.setOnCompletionListener {
                position = duration
                playing = false
                audio.abandonAudioFocusRequest(focus)
            }
            player.setOnErrorListener { _, _, _ ->
                ready = false; playing = false
                error = "Cannot play this file on your device."
                audio.abandonAudioFocusRequest(focus)
                true
            }
            player.prepareAsync()
        } catch (_: Exception) {
            error = "Cannot prepare this media."
        }
        onDispose {
            audio.abandonAudioFocusRequest(focus)
            runCatching { player.setOnPreparedListener(null); player.setOnErrorListener(null); player.setOnCompletionListener(null); player.release() }
        }
    }
    LaunchedEffect(playing, player) {
        while (playing) {
            position = runCatching { player.currentPosition }.getOrDefault(position).coerceIn(0, duration.coerceAtLeast(0))
            delay(250)
        }
    }
    AlertDialog(
        onDismissRequest = onClose,
        title = { Text(playback.target.attachment.filename) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                if (isVideo) AndroidView(factory = { ctx ->
                    SurfaceView(ctx).apply {
                        holder.addCallback(object : SurfaceHolder.Callback {
                            override fun surfaceCreated(holder: SurfaceHolder) {
                                if (runCatching { player.setDisplay(holder) }.isSuccess) surfaceReady = true
                            }
                            override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) = Unit
                            override fun surfaceDestroyed(holder: SurfaceHolder) {
                                surfaceReady = false
                                pause()
                                runCatching { player.setDisplay(null) }
                            }
                        })
                    }
                }, modifier = Modifier.fillMaxWidth().aspectRatio(16f / 9f))
                if (error != null) Text(error.orEmpty())
                else if (!ready) {
                    LinearProgressIndicator(Modifier.fillMaxWidth())
                    Text("Preparing private preview…")
                }
                if (ready && error == null) {
                    if (duration > 0) {
                        Slider(value = seeking ?: position.toFloat(), onValueChange = { seeking = it },
                            onValueChangeFinished = {
                                seeking?.let { value ->
                                    runCatching { player.seekTo(value.toInt()); position = value.toInt() }
                                }
                                seeking = null
                            }, valueRange = 0f..duration.toFloat())
                        Text("${formatPlaybackTime(seeking?.toInt() ?: position)} / ${formatPlaybackTime(duration)}")
                    }
                    Button(onClick = {
                        if (playing) pause()
                        else if (audio.requestAudioFocus(focus) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED) {
                            try {
                                if (duration > 0 && position >= duration) { player.seekTo(0); position = 0 }
                                player.start(); playing = true
                            } catch (_: Exception) {
                                error = "Playback failed. Close and retry."
                                pause()
                            }
                        } else error = "Audio is currently unavailable. Close and retry."
                    }, enabled = !isVideo || surfaceReady, modifier = Modifier.fillMaxWidth()) {
                        Text(if (playing) "Pause" else "Play")
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = onClose) { Text("Close") } },
    )
}

private fun formatPlaybackTime(millis: Int): String {
    val seconds = millis.coerceAtLeast(0) / 1000
    return "${seconds / 60}:${(seconds % 60).toString().padStart(2, '0')}"
}
