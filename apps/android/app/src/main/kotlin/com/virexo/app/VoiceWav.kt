package com.virexo.app

import java.nio.ByteBuffer
import java.nio.ByteOrder

internal object VoiceWav {
    const val sampleRate = 16_000
    const val maxSeconds = 30
    const val maxSamples = sampleRate * maxSeconds

    fun encode(samples: ShortArray, count: Int): ByteArray {
        require(count in 1..maxSamples && count <= samples.size)
        val dataBytes = count * 2
        val buffer = ByteBuffer.allocate(44 + dataBytes).order(ByteOrder.LITTLE_ENDIAN)
        buffer.put("RIFF".toByteArray(Charsets.US_ASCII)).putInt(36 + dataBytes)
        buffer.put("WAVEfmt ".toByteArray(Charsets.US_ASCII)).putInt(16)
        buffer.putShort(1).putShort(1).putInt(sampleRate).putInt(sampleRate * 2)
        buffer.putShort(2).putShort(16)
        buffer.put("data".toByteArray(Charsets.US_ASCII)).putInt(dataBytes)
        for (index in 0 until count) buffer.putShort(samples[index])
        return buffer.array()
    }
}
