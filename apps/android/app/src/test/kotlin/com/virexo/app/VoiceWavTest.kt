package com.virexo.app

import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.junit.Test
import org.junit.Assert.*

class VoiceWavTest {
    @Test fun writesValidLittleEndianPcmWaveHeaderAndSamples() {
        val data = VoiceWav.encode(shortArrayOf(0x1234, -2, 0), 2)
        val view = ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN)
        assertEquals("RIFF", data.copyOfRange(0, 4).decodeToString())
        assertEquals(40, view.getInt(4))
        assertEquals("WAVEfmt ", data.copyOfRange(8, 16).decodeToString())
        assertEquals(16, view.getInt(16))
        assertEquals(1.toShort(), view.getShort(20))
        assertEquals(1.toShort(), view.getShort(22))
        assertEquals(16000, view.getInt(24))
        assertEquals(32000, view.getInt(28))
        assertEquals(16.toShort(), view.getShort(34))
        assertEquals("data", data.copyOfRange(36, 40).decodeToString())
        assertEquals(4, view.getInt(40))
        assertEquals(0x1234.toShort(), view.getShort(44))
        assertEquals((-2).toShort(), view.getShort(46))
    }
    @Test fun boundsRecordingAndRejectsEmptyOrOverflowingSamples() {
        assertThrows(IllegalArgumentException::class.java) { VoiceWav.encode(shortArrayOf(), 0) }
        assertThrows(IllegalArgumentException::class.java) { VoiceWav.encode(shortArrayOf(1), 2) }
        assertThrows(IllegalArgumentException::class.java) { VoiceWav.encode(ShortArray(VoiceWav.maxSamples + 1), VoiceWav.maxSamples + 1) }
        val bytes = VoiceWav.encode(ShortArray(VoiceWav.maxSamples), VoiceWav.maxSamples)
        assertTrue(bytes.size <= 10 * 1024 * 1024)
        assertEquals(44 + 2 * VoiceWav.maxSamples, bytes.size)
    }
}
