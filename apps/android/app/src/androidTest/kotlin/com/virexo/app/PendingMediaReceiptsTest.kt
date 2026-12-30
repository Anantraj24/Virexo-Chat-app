package com.virexo.app

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.virexo.transport.PrivateDraft
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.io.RandomAccessFile
import java.security.MessageDigest
import java.time.Instant
import java.util.UUID

@RunWith(AndroidJUnit4::class)
class PendingMediaReceiptsTest {
    @Test fun encryptedReopenIsolationTamperAndRevocation() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val account = "receipt_${UUID.randomUUID()}"
        val other = "receipt_${UUID.randomUUID()}"
        val room = "room_${UUID.randomUUID()}"
        val attempt = MediaDraftState(PrivateDraft(account, room, "ticket_fixture", "private.jpg",
            "image", 10, Instant.EPOCH)).prepare("private fixture caption")
        val store = PendingMediaReceipts(context)
        val digest = { input: String -> MessageDigest.getInstance("SHA-256").digest(input.toByteArray()).joinToString("") { "%02x".format(it) } }
        val file = File(context.noBackupFilesDir, "virexo-media-retries-v1/${digest(account)}/${digest(room)}.bin")
        try {
            assertNull(store.read(account, room))
            val unsent = attempt.copy(attempt = null)
            store.save(unsent, store.generation(account))
            val selected = PendingMediaReceipts(context)
            assertEquals(unsent, selected.read(account, room))
            selected.save(attempt, selected.generation(account))
            assertFalse(file.readBytes().toString(Charsets.ISO_8859_1).contains(requireNotNull(attempt.attempt).caption))
            val reopened = PendingMediaReceipts(context)
            assertEquals(attempt, reopened.read(account, room))
            assertNull(reopened.read(other, room))
            assertNull(reopened.read(account, "other_room"))
            // Same intent may be saved again, but a new key cannot replace an ambiguous send.
            reopened.save(attempt, reopened.generation(account))
            var rejected = false
            try {
                reopened.save(attempt.copy(attempt = MediaDraftState.SendAttempt("another_key", "caption")), reopened.generation(account))
            } catch (_: Exception) { rejected = true }
            assertTrue(rejected)
            RandomAccessFile(file, "rw").use { data ->
                val offset = data.length() - 1
                data.seek(offset)
                val old = data.read()
                data.seek(offset)
                data.write(old xor 1)
            }
            rejected = false
            try { reopened.read(account, room) } catch (_: Exception) { rejected = true }
            assertTrue(rejected)
            reopened.remove(account, room)
            reopened.save(attempt, reopened.generation(account))
            val previous = reopened.generation(account)
            reopened.markRevoked(account, room)
            assertNull(reopened.read(account, room))
            assertFalse(reopened.revalidateRoom(account, room, previous))
            reopened.removeRevoked(account, room)
            assertFalse(file.exists())
            assertTrue(reopened.revalidateRoom(account, room, reopened.generation(account)))
            reopened.save(attempt, reopened.generation(account))
            reopened.clear(account)
            assertNull(PendingMediaReceipts(context).read(account, room))
        } finally {
            store.clear(account)
            store.clear(other)
        }
    }
}
