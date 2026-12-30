package com.virexo.app

import com.virexo.transport.PrivateAttachment
import com.virexo.transport.SharedMediaCursor
import com.virexo.transport.SharedMediaEntry
import com.virexo.transport.SharedMediaPage
import java.time.Instant
import org.junit.Test
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue

class SharedMediaWindowTest {
    private fun row(i: Int) = SharedMediaEntry("message-$i",
        PrivateAttachment("file-$i", "image-$i.png", "image", 20), Instant.EPOCH)
    private val cursor = SharedMediaCursor("file", "1970-01-01T00:00:00.000Z")

    @Test fun pageStateIsScopedAndClearedOnFilterOrRevocation() {
        val gallery = SharedMediaWindow("account", "room").replace(SharedMediaPage(listOf(row(1)), cursor))
        assertTrue(gallery.scoped("account", "room"))
        assertFalse(gallery.scoped("different", "room"))
        assertFalse(gallery.scoped("account", "different"))
        val clear = gallery.clear("video")
        assertEquals("video", clear.type)
        assertNull(clear.entries)
        assertNull(clear.next)
        assertEquals(gallery.revision + 1, clear.revision)
    }

    @Test fun paginationDeduplicatesAndNeverKeepsMoreThan96Entries() {
        val gallery = SharedMediaWindow("account", "room").replace(SharedMediaPage((1..50).map(::row), cursor))
        val next = gallery.append(SharedMediaPage((50..100).map(::row), cursor))
        assertEquals(96, next.entries?.size)
        assertEquals(96, next.entries?.distinctBy { it.attachment.id }?.size)
        assertNull(next.next)
    }
}
