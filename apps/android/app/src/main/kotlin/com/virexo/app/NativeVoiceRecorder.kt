package com.virexo.app

import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.SystemClock
import kotlinx.coroutines.delay
import java.util.concurrent.atomic.AtomicReference

internal class VoiceRecordingControl {
    enum class Mode { RECORD, STOP, CANCEL }
    private val value = AtomicReference(Mode.RECORD)
    val mode: Mode get() = value.get()
    fun stop() { value.compareAndSet(Mode.RECORD, Mode.STOP) }
    fun cancel() { value.set(Mode.CANCEL) }
}

internal class VoiceDraft(val accountId: String, val roomId: String, val bytes: ByteArray, val seconds: Int) {
    fun matches(account: String?, room: String?) = accountId == account && roomId == room
    fun clear() = bytes.fill(0)
}

/** The caller verifies Android microphone permission and foreground scope before starting. */
@SuppressLint("MissingPermission")
internal suspend fun recordVoice(control: VoiceRecordingControl, onSeconds: (Int) -> Unit): Pair<ByteArray, Int>? {
    if (control.mode != VoiceRecordingControl.Mode.RECORD) return null
    val minBuffer = AudioRecord.getMinBufferSize(VoiceWav.sampleRate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
    require(minBuffer > 0) { "Microphone format unavailable." }
    val audio = AudioRecord(MediaRecorder.AudioSource.MIC, VoiceWav.sampleRate,
        AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(minBuffer * 2, 4096))
    val samples = ShortArray(VoiceWav.maxSamples)
    var count = 0
    try {
        check(audio.state == AudioRecord.STATE_INITIALIZED)
        if (control.mode != VoiceRecordingControl.Mode.RECORD) return null
        audio.startRecording()
        check(audio.recordingState == AudioRecord.RECORDSTATE_RECORDING)
        val start = SystemClock.elapsedRealtime()
        var seconds = -1
        while (control.mode == VoiceRecordingControl.Mode.RECORD && count < samples.size &&
            SystemClock.elapsedRealtime() - start < VoiceWav.maxSeconds * 1000L) {
            val size = audio.read(samples, count, minOf(1024, samples.size - count), AudioRecord.READ_NON_BLOCKING)
            if (size < 0) throw IllegalStateException("Microphone read failed.")
            count += size
            val elapsed = (count / VoiceWav.sampleRate).coerceIn(0, VoiceWav.maxSeconds)
            if (seconds != elapsed) { seconds = elapsed; onSeconds(elapsed) }
            if (size == 0) delay(20)
        }
        if (control.mode == VoiceRecordingControl.Mode.CANCEL || count < VoiceWav.sampleRate / 4) return null
        return VoiceWav.encode(samples, count) to ((count + VoiceWav.sampleRate - 1) / VoiceWav.sampleRate)
    } finally {
        runCatching { audio.stop() }
        runCatching { audio.release() }
        samples.fill(0)
    }
}
