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

/** Private encrypted retry receipts are independent of optional read-only history caching. */
internal class PendingMediaReceipts(context: Context) {
    private val root = File(context.applicationContext.noBackupFilesDir, "virexo-media-retries-v1")
    private val generations = mutableMapOf<String, Long>()
    private val blockedRooms = mutableSetOf<Pair<String, String>>()

    private fun digest(value: String): String {
        require(value.matches(Regex("[a-zA-Z0-9_-]{1,128}")))
        return MessageDigest.getInstance("SHA-256").digest(value.toByteArray()).joinToString("") { "%02x".format(it) }
    }
    private fun directory(account: String) = File(root, digest(account))
    private fun base(account: String, room: String) = File(directory(account), "${digest(room)}.bin")
    private fun alias(account: String) = "virexo.media.retry.v1.${digest(account)}"
    private fun keys() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    private fun key(account: String, create: Boolean): SecretKey {
        val alias = alias(account)
        val existing = keys().getKey(alias, null) as? SecretKey
        if (existing != null) return existing
        check(create) { "Pending attachment key is unavailable." }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256).setRandomizedEncryptionRequired(true).build())
            generateKey()
        }
    }
    private fun aad(account: String, room: String) = "virexo-media-retry-v1\n$account\n$room".toByteArray()
    private fun exists(file: File) = listOf(file, File("${file.path}.bak"), File("${file.path}.new")).any { it.exists() }

    @Synchronized fun generation(account: String): Long = generations.getOrPut(account) { 0L }

    @Synchronized fun read(account: String, room: String): MediaDraftState? {
        if ((account to room) in blockedRooms) return null
        val base = base(account, room)
        if (!exists(base)) return null
        val bytes = AtomicFile(base).openRead().use { source ->
            val output = java.io.ByteArrayOutputStream()
            val buffer = ByteArray(4096)
            while (true) {
                val count = source.read(buffer)
                if (count < 0) break
                require(output.size() + count <= PendingMediaCodec.MAX_BYTES + 29)
                output.write(buffer, 0, count)
            }
            output.toByteArray()
        }
        require(bytes.size in 29..PendingMediaCodec.MAX_BYTES + 29 && bytes[0] == 1.toByte())
        val clear = Cipher.getInstance("AES/GCM/NoPadding").run {
            init(Cipher.DECRYPT_MODE, key(account, false), GCMParameterSpec(128, bytes.copyOfRange(1, 13)))
            updateAAD(aad(account, room))
            doFinal(bytes, 13, bytes.size - 13)
        }
        return try { PendingMediaCodec.decode(clear, account, room) } finally { clear.fill(0) }
    }

    @Synchronized fun revalidateRoom(account: String, room: String, expectedGeneration: Long): Boolean {
        if (generation(account) != expectedGeneration) return false
        if ((account to room) in blockedRooms) {
            remove(account, room)
            blockedRooms.remove(account to room)
        }
        return true
    }

    @Synchronized fun save(value: MediaDraftState, expectedGeneration: Long) {
        val account = value.draft.accountId
        val room = value.draft.conversationId
        check(generation(account) == expectedGeneration && (account to room) !in blockedRooms)
        val folder = directory(account)
        check(folder.isDirectory || folder.mkdirs())
        val file = base(account, room)
        if (!exists(file)) {
            check(folder.listFiles()?.map { it.name.removeSuffix(".bak").removeSuffix(".new") }?.filter { it.endsWith(".bin") }?.distinct()?.size?.let { it < 20 } == true) {
                "Too many pending attachment retries."
            }
        } else {
            val previous = checkNotNull(read(account, room))
            check(PendingMediaCodec.mayReplace(previous, value)) { "A different retry is already stored for this chat." }
        }
        val plaintext = PendingMediaCodec.encode(value)
        val encrypted = try {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, key(account, true))
            cipher.updateAAD(aad(account, room))
            check(cipher.iv.size == 12)
            byteArrayOf(1) + cipher.iv + cipher.doFinal(plaintext)
        } finally { plaintext.fill(0) }
        val atomic = AtomicFile(file)
        val stream = atomic.startWrite()
        try {
            stream.write(encrypted)
            stream.fd.sync()
            atomic.finishWrite(stream)
        } catch (failure: Exception) {
            atomic.failWrite(stream)
            throw failure
        }
        check(read(account, room) == value) { "Attachment retry was not saved." }
    }

    @Synchronized fun remove(account: String, room: String) {
        val file = base(account, room)
        AtomicFile(file).delete()
        check(!exists(file)) { "Could not remove the local retry." }
    }

    @Synchronized fun markRevoked(account: String, room: String) {
        blockedRooms.add(account to room)
        generations[account] = generation(account) + 1L
    }

    @Synchronized fun removeRevoked(account: String, room: String) {
        if ((account to room) in blockedRooms) remove(account, room)
    }

    @Synchronized fun clear(account: String) {
        generations[account] = generation(account) + 1L
        try { keys().deleteEntry(alias(account)) }
        finally { check(directory(account).deleteRecursively()) { "Could not remove private retry files." } }
    }

    @Synchronized fun clearAll() {
        generations.keys.toList().forEach { generations[it] = generation(it) + 1L }
        val store = keys()
        try { store.aliases().toList().filter { it.startsWith("virexo.media.retry.v1.") }.forEach(store::deleteEntry) }
        finally { check(root.deleteRecursively()) { "Could not remove private retry files." } }
    }
}
