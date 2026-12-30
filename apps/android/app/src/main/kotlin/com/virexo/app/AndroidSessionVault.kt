package com.virexo.app

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import com.virexo.transport.SessionVault
import com.virexo.transport.VaultSession
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.File
import java.security.KeyStore
import java.security.MessageDigest
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Credentials are encrypted at rest, in app-private storage excluded from OS backup. */
internal class AndroidSessionVault(context: Context, slot: String = "default") : SessionVault {
    private val name = slot.also { require(it.matches(Regex("[a-zA-Z0-9_-]{1,48}"))) }
    private val alias = "virexo.session.v1.$name"
    private val base = File(context.applicationContext.noBackupFilesDir, "virexo-session-$name.bin")
    private val file = AtomicFile(base)

    private fun keyStore(): KeyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    private fun existingKey(): SecretKey? = keyStore().getKey(alias, null) as? SecretKey

    private fun encryptionKey(): SecretKey = existingKey() ?: KeyGenerator.getInstance(
        KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore",
    ).run {
        init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setRandomizedEncryptionRequired(true)
            .build())
        generateKey()
    }

    private fun associatedFiles(): List<File> = listOf(base, File("${base.path}.bak"), File("${base.path}.new"))

    @Synchronized
    override fun read(): VaultSession? {
        if (associatedFiles().none { it.exists() }) return null
        val bytes = readBounded()
        require(bytes[0] == version && bytes.size >= 1 + ivSize + tagSize)
        val key = checkNotNull(existingKey()) { "Saved sign-in key unavailable" }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply {
            init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, bytes.copyOfRange(1, 1 + ivSize)))
            updateAAD(aad)
        }
        val plaintext = cipher.doFinal(bytes, 1 + ivSize, bytes.size - 1 - ivSize)
        try {
            require(plaintext.size <= maxPlaintext)
            return DataInputStream(ByteArrayInputStream(plaintext)).use { input ->
                val record = VaultSession(input.readUTF(), input.readUTF(), input.readUTF(), input.readUTF())
                require(input.read() == -1)
                record
            }
        } finally {
            plaintext.fill(0)
        }
    }

    @Synchronized
    override fun replace(value: VaultSession) {
        val plaintext = ByteArrayOutputStream().let { output ->
            DataOutputStream(output).use {
                it.writeUTF(value.origin)
                it.writeUTF(value.accountId)
                it.writeUTF(value.accessToken)
                it.writeUTF(value.refreshCookie)
            }
            output.toByteArray()
        }
        val encrypted = try {
            require(plaintext.size <= maxPlaintext)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply {
                init(Cipher.ENCRYPT_MODE, encryptionKey())
                updateAAD(aad)
            }
            require(cipher.iv.size == ivSize)
            byteArrayOf(version) + cipher.iv + cipher.doFinal(plaintext)
        } finally {
            plaintext.fill(0)
        }
        val stream = file.startWrite()
        try {
            stream.write(encrypted)
            stream.fd.sync()
            file.finishWrite(stream)
        } catch (failure: Exception) {
            file.failWrite(stream)
            throw failure
        }
        // AtomicFile's finishWrite returns void. Verify the committed ciphertext can be read back.
        check(MessageDigest.isEqual(encrypted, readBounded())) { "Saved sign-in commit failed" }
    }

    @Synchronized
    override fun clear() {
        // Invalidate the encryption key as well as removing the ciphertext.
        val keys = keyStore()
        if (keys.containsAlias(alias)) keys.deleteEntry(alias)
        check(!keys.containsAlias(alias)) { "Saved sign-in key could not be removed" }
        file.delete()
        check(associatedFiles().none { it.exists() }) { "Saved sign-in file could not be removed" }
    }

    private fun readBounded(): ByteArray = file.openRead().use { stream ->
        val length = stream.channel.size()
        require(length in 1L..(maxPlaintext + 1 + ivSize + tagSize).toLong())
        ByteArray(length.toInt()).also { bytes ->
            val input = DataInputStream(stream)
            input.readFully(bytes)
            require(input.read() == -1)
        }
    }

    private companion object {
        const val version: Byte = 1
        const val ivSize = 12
        const val tagSize = 16
        const val maxPlaintext = 32_768
        val aad = "Virexo protected session v1".toByteArray(Charsets.UTF_8)
    }
}
