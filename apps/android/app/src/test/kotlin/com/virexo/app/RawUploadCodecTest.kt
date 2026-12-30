package com.virexo.app

import org.junit.Assert.*
import org.junit.Test

class RawUploadCodecTest {
    private val raw = RawUpload(RawUploadInfo("account_a", "room_a", "photo.png", "image/png", 4),
        byteArrayOf(1, 2, 3, 4))

    @Test fun exactSourceRoundTripsAndDoesNotChangeScope() {
        val encoded = RawUploadCodec.encode(raw)
        val restored = RawUploadCodec.decode(encoded, raw.info.accountId, raw.info.roomId)
        assertTrue(raw.same(restored))
        assertTrue(restored.info.matches("account_a", "room_a"))
        restored.clear()
        assertTrue(restored.bytes.all { it == 0.toByte() })
        assertArrayEquals(byteArrayOf(1, 2, 3, 4), raw.bytes)
    }

    @Test fun rejectsMalformedWrongScopeAndOversizedSources() {
        fun rejects(block: () -> Unit) {
            var rejected = false
            try { block() } catch (_: Exception) { rejected = true }
            assertTrue(rejected)
        }
        val encoded = RawUploadCodec.encode(raw)
        rejects { RawUploadCodec.decode(encoded, "account_b", "room_a") }
        rejects { RawUploadCodec.decode(encoded, "account_a", "room_b") }
        rejects { RawUploadCodec.decode(encoded + 0.toByte(), "account_a", "room_a") }
        rejects { RawUploadCodec.decode(encoded.copyOf().also { it[3] = 2 }, "account_a", "room_a") }
        rejects { RawUploadCodec.encode(raw.copy(info = raw.info.copy(filename = "../unsafe.png"))) }
        rejects { RawUploadCodec.encode(raw.copy(info = raw.info.copy(mime = "application/executable"))) }
        rejects { RawUploadCodec.encode(raw.copy(info = raw.info.copy(size = 3))) }
        rejects { RawUploadCodec.encode(raw.copy(info = raw.info.copy(size = MediaSelection.limit + 1))) }
    }
}
