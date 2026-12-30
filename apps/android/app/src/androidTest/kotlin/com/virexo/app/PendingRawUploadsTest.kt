package com.virexo.app

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.io.RandomAccessFile
import java.security.MessageDigest
import java.util.UUID
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class PendingRawUploadsTest {
    @Test fun encryptedBoundedRecoveryAndRevocation() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val account = "raw_${UUID.randomUUID()}"
        val other = "raw_${UUID.randomUUID()}"
        val room = "room_${UUID.randomUUID()}"
        val bytes = "synthetic private upload fixture".toByteArray()
        val raw = RawUpload(RawUploadInfo(account, room, "fixture.pdf", "application/pdf", bytes.size), bytes)
        val store = PendingRawUploads(context)
        val digest = { input: String -> MessageDigest.getInstance("SHA-256").digest(input.toByteArray()).joinToString("") { "%02x".format(it) } }
        val file = File(context.noBackupFilesDir, "virexo-raw-uploads-v1/${digest(account)}/${digest(room)}.bin")
        fun rejects(block: () -> Unit) {
            var rejected = false
            try { block() } catch (_: Exception) { rejected = true }
            assertTrue(rejected)
        }
        try {
            store.save(raw, store.generation(account))
            assertFalse(file.readBytes().toString(Charsets.ISO_8859_1).contains(String(bytes)))
            val reopened = PendingRawUploads(context)
            val recovered = requireNotNull(reopened.read(account, room))
            try { assertTrue(raw.same(recovered)) } finally { recovered.clear() }
            assertEquals(raw.info, reopened.info(account, room))
            assertNull(reopened.info(other, room))
            assertNull(reopened.info(account, "other_room"))
            rejects { reopened.save(raw.copy(bytes = ByteArray(bytes.size)), reopened.generation(account)) }
            for (i in 1..2) reopened.save(raw.copy(info = raw.info.copy(roomId = "room_$i")), reopened.generation(account))
            rejects { reopened.save(raw.copy(info = raw.info.copy(roomId = "room_3")), reopened.generation(account)) }
            RandomAccessFile(file, "rw").use { data ->
                val position = data.length() - 1
                data.seek(position); val value = data.read(); data.seek(position); data.write(value xor 1)
            }
            rejects { reopened.info(account, room) }
            reopened.remove(account, room)
            reopened.save(raw, reopened.generation(account))
            val previous = reopened.generation(account)
            reopened.markRevoked(account, room)
            assertNull(reopened.info(account, room))
            assertFalse(reopened.revalidate(account, room, previous))
            reopened.removeRevoked(account, room)
            assertFalse(file.exists())
            assertTrue(reopened.revalidate(account, room, reopened.generation(account)))
            reopened.clear(account)
            assertNull(PendingRawUploads(context).info(account, "room_1"))
        } finally {
            store.clear(account)
            store.clear(other)
            raw.clear()
        }
    }
}
