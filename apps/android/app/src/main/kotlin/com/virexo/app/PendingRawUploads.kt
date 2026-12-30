package com.virexo.app

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import java.io.File
import java.security.KeyStore
import java.security.MessageDigest
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Bounded private, no-backup encrypted upload sources. Never auto-sends or uploads. */
internal class PendingRawUploads(context: Context) {
    private val root = File(context.applicationContext.noBackupFilesDir, "virexo-raw-uploads-v1")
    private val generations = mutableMapOf<String, Long>()
    private val revoked = mutableSetOf<Pair<String, String>>()

    private fun digest(value: String): String {
        require(value.matches(Regex("[a-zA-Z0-9_-]{1,128}")))
        return MessageDigest.getInstance("SHA-256").digest(value.toByteArray()).joinToString("") { "%02x".format(it) }
    }

    private fun directory(account: String) = File(root, digest(account))
    private fun file(account: String, room: String) = File(directory(account), "${digest(room)}.bin")
    private fun alias(account: String) = "virexo.raw.upload.v1.${digest(account)}"
    private fun keys() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    private fun key(account: String, create: Boolean): SecretKey {
        val alias = alias(account)
        val existing = keys().getKey(alias, null) as? SecretKey
        if (existing != null) return existing
        check(create) { "Protected upload key is unavailable." }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256).setRandomizedEncryptionRequired(true).build())
            generateKey()
        }
    }
    private fun aad(account: String, room: String) = "virexo-raw-upload-v1\n$account\n$room".toByteArray()
    private fun exists(file: File) = listOf(file, File("${file.path}.bak"), File("${file.path}.new")).any { it.exists() }

    @Synchronized fun generation(account: String): Long = generations.getOrPut(account) { 0L }

    @Synchronized fun read(account: String, room: String): RawUpload? {
        if ((account to room) in revoked) return null
        val file = file(account, room)
        if (!exists(file)) return null
        val encrypted = AtomicFile(file).openRead().use { source ->
            val bytes = java.io.ByteArrayOutputStream()
            val buffer = ByteArray(32 * 1024)
            while (true) {
                val count = source.read(buffer)
                if (count < 0) break
                require(bytes.size() + count <= RawUploadCodec.MAX_BYTES + 29)
                bytes.write(buffer, 0, count)
            }
            bytes.toByteArray()
        }
        require(encrypted.size in 30..RawUploadCodec.MAX_BYTES + 29 && encrypted[0] == 1.toByte())
        val plain = Cipher.getInstance("AES/GCM/NoPadding").run {
            init(Cipher.DECRYPT_MODE, key(account, false), GCMParameterSpec(128, encrypted.copyOfRange(1, 13)))
            updateAAD(aad(account, room))
            doFinal(encrypted, 13, encrypted.size - 13)
        }
        return try { RawUploadCodec.decode(plain, account, room) } finally { plain.fill(0) }
    }

    @Synchronized fun info(account: String, room: String): RawUploadInfo? =
        read(account, room)?.let { try { it.info } finally { it.clear() } }

    @Synchronized fun revalidate(account: String, room: String, expectedGeneration: Long): Boolean {
        if (generation(account) != expectedGeneration) return false
        if ((account to room) in revoked) {
            remove(account, room)
            revoked.remove(account to room)
        }
        return true
    }

    @Synchronized fun save(value: RawUpload, expectedGeneration: Long) {
        RawUploadCodec.validate(value)
        val (account, room) = value.info
        check(generation(account) == expectedGeneration && (account to room) !in revoked)
        val folder = directory(account)
        check(folder.isDirectory || folder.mkdirs())
        val file = file(account, room)
        if (exists(file)) {
            val previous = checkNotNull(read(account, room))
            try { check(previous.same(value)) { "Remove the previous upload first." } }
            finally { previous.clear() }
            return
        }
        check(folder.listFiles()?.map { it.name.removeSuffix(".new").removeSuffix(".bak") }
            ?.filter { it.endsWith(".bin") }?.distinct()?.size?.let { it < 3 } == true) {
            "At most three unfinished uploads can be kept on this account."
        }
        val plain = RawUploadCodec.encode(value)
        val encrypted = try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, key(account, true))
            cipher.updateAAD(aad(account, room))
            check(cipher.iv.size == 12)
            byteArrayOf(1) + cipher.iv + cipher.doFinal(plain)
        } finally { plain.fill(0) }
        val atomic = AtomicFile(file)
        val output = atomic.startWrite()
        try {
            output.write(encrypted)
            output.fd.sync()
            atomic.finishWrite(output)
        } catch (failure: Exception) {
            atomic.failWrite(output)
            throw failure
        }
        val verified = checkNotNull(read(account, room))
        try { check(verified.same(value)) { "Upload source was not saved." } }
        finally { verified.clear() }
    }

    @Synchronized fun remove(account: String, room: String) {
        val file = file(account, room)
        AtomicFile(file).delete()
        check(!exists(file)) { "Could not remove the upload source." }
    }

    @Synchronized fun removeIfCurrent(account: String, room: String, expectedGeneration: Long): Boolean {
        if (generation(account) != expectedGeneration) return false
        remove(account, room)
        return true
    }

    @Synchronized fun markRevoked(account: String, room: String) {
        revoked.add(account to room)
        generations[account] = generation(account) + 1L
    }

    @Synchronized fun removeRevoked(account: String, room: String) {
        if ((account to room) in revoked) remove(account, room)
    }

    @Synchronized fun clear(account: String) {
        generations[account] = generation(account) + 1L
        try { keys().deleteEntry(alias(account)) }
        finally { check(directory(account).deleteRecursively()) { "Could not remove protected upload sources." } }
    }

    @Synchronized fun clearAll() {
        generations.keys.toList().forEach { generations[it] = generation(it) + 1L }
        val store = keys()
        try { store.aliases().toList().filter { it.startsWith("virexo.raw.upload.v1.") }.forEach(store::deleteEntry) }
        finally { check(root.deleteRecursively()) { "Could not remove protected upload sources." } }
    }
}
