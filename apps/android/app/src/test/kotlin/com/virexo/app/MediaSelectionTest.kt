package com.virexo.app

import java.io.ByteArrayInputStream
import org.junit.Assert.*
import org.junit.Test

class MediaSelectionTest {
    @Test fun sanitizesNamesAndUsesVerifiedTypeExtension() {
        assertEquals("report.pdf", MediaSelection.filename("../report.exe", "application/pdf"))
        assertEquals("a_b.jpg", MediaSelection.filename("a/\\a\"b.png", "image/jpeg"))
        assertEquals("attachment.png", MediaSelection.filename(null, "image/png"))
        assertTrue(MediaSelection.filename("x".repeat(300), "image/webp").length <= 160)
        assertThrows(IllegalArgumentException::class.java) { MediaSelection.filename("a.zip", "application/zip") }
    }

    @Test fun actualBytesNotProviderMetadataDetermineLimit() {
        val full = ByteArray(MediaSelection.limit) { 12 }
        assertArrayEquals(full, MediaSelection.read(ByteArrayInputStream(full), 1))
        assertThrows(IllegalArgumentException::class.java) {
            MediaSelection.read(ByteArrayInputStream(ByteArray(MediaSelection.limit + 1)), 1)
        }
        assertThrows(IllegalArgumentException::class.java) {
            MediaSelection.read(ByteArrayInputStream(byteArrayOf(1)), MediaSelection.limit.toLong() + 1)
        }
        assertThrows(IllegalArgumentException::class.java) {
            MediaSelection.read(ByteArrayInputStream(byteArrayOf()), null)
        }
    }
}
