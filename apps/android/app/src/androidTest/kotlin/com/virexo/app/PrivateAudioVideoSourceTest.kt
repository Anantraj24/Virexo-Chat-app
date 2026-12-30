package com.virexo.app

import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.IOException

@RunWith(AndroidJUnit4::class)
class PrivateAudioVideoSourceTest {
    @Test fun boundedRandomAccessAndCloseClearsPrivateBytes() {
        val data = byteArrayOf(7, 8, 9, 10)
        val source = PrivateAudioVideoSource(data)
        val buffer = ByteArray(4)
        assertEquals(4L, source.size)
        assertEquals(2, source.readAt(2, buffer, 1, 3))
        assertArrayEquals(byteArrayOf(0, 9, 10, 0), buffer)
        assertEquals(-1, source.readAt(4, buffer, 0, 1))
        assertEquals(0, source.readAt(0, buffer, 0, 0))
        source.close()
        assertArrayEquals(ByteArray(4), data)
        try {
            source.readAt(0, buffer, 0, 1)
            fail("Closed media must not be readable")
        } catch (_: IOException) {}
    }
}
