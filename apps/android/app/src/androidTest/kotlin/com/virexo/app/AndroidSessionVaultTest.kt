package com.virexo.app

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.virexo.transport.VaultSession
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.io.RandomAccessFile
import java.util.UUID

@RunWith(AndroidJUnit4::class)
class AndroidSessionVaultTest {
    @Test
    fun encryptedReplacementReopenTamperAndClear() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val slot = "test-${UUID.randomUUID()}"
        val file = File(context.noBackupFilesDir, "virexo-session-$slot.bin")
        val first = VaultSession("https://example.test:443", "account_a", "fixture-bearer", "refreshToken=fixture-cookie")
        val second = VaultSession(first.origin, "account_b", "rotated-bearer", "refreshToken=rotated-cookie")
        val vault = AndroidSessionVault(context, slot)
        try {
            assertNull(vault.read())
            vault.replace(first)
            val ciphertext = file.readBytes()
            assertFalse(ciphertext.toString(Charsets.ISO_8859_1).contains(first.accessToken))
            assertFalse(ciphertext.toString(Charsets.ISO_8859_1).contains(first.refreshCookie))
            val reopened = AndroidSessionVault(context, slot)
            assertEquals(first.accountId, reopened.read()?.accountId)
            assertEquals(first.refreshCookie, reopened.read()?.refreshCookie)
            reopened.replace(second)
            assertEquals(second.accountId, AndroidSessionVault(context, slot).read()?.accountId)
            assertEquals(second.accessToken, AndroidSessionVault(context, slot).read()?.accessToken)
            RandomAccessFile(file, "rw").use { data ->
                val last = data.length() - 1
                data.seek(last)
                val old = data.read()
                data.seek(last)
                data.write(old xor 1)
            }
            try {
                reopened.read()
                fail("Tampered ciphertext was accepted")
            } catch (_: Exception) {
                // Authenticated encryption must reject the tampered record.
            }
            reopened.clear()
            assertNull(AndroidSessionVault(context, slot).read())
            assertFalse(file.exists())
            reopened.replace(first)
            assertEquals(first.accountId, reopened.read()?.accountId)
        } finally {
            vault.clear()
        }
    }
}
