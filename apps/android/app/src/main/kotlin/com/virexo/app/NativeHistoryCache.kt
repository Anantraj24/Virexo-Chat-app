package com.virexo.app

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import androidx.room.*
import com.virexo.transport.Chat
import com.virexo.transport.ChatMessage
import java.security.KeyStore
import java.security.MessageDigest
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

@Entity(tableName = "private_text_cache", primaryKeys = ["accountId", "scope"])
internal data class TextCacheRow(val accountId: String, val scope: String, val savedAt: Long, val ciphertext: ByteArray)

@Dao
internal interface TextCacheDao {
    @Insert(onConflict = OnConflictStrategy.REPLACE) fun put(row: TextCacheRow)
    @Query("SELECT * FROM private_text_cache WHERE accountId = :account AND scope = :scope")
    fun get(account: String, scope: String): TextCacheRow?
    @Query("DELETE FROM private_text_cache WHERE accountId = :account AND scope = :scope")
    fun delete(account: String, scope: String)
    @Query("DELETE FROM private_text_cache WHERE accountId = :account")
    fun deleteAccount(account: String)
    @Query("DELETE FROM private_text_cache") fun deleteAll()
    @Query("""
        DELETE FROM private_text_cache WHERE accountId = :account AND scope != 'inbox'
        AND scope NOT IN (SELECT scope FROM private_text_cache WHERE accountId = :account AND scope != 'inbox'
        ORDER BY savedAt DESC, scope DESC LIMIT 30)
    """)
    fun prune(account: String)
}

@Database(entities = [TextCacheRow::class], version = 1, exportSchema = false)
internal abstract class TextCacheDatabase : RoomDatabase() { abstract fun rows(): TextCacheDao }

internal class NativeHistoryCache(context: Context, slot: String = "default") {
    private val name = slot.also { require(it.matches(Regex("[a-zA-Z0-9_-]{1,48}"))) }
    private val app = context.applicationContext
    private val prefs = app.getSharedPreferences("virexo-history-consent-$name", Context.MODE_PRIVATE)
    private val db = Room.databaseBuilder(app, TextCacheDatabase::class.java, "virexo-history-$name.db").build()
    private val rows = db.rows()
    private val generations = java.util.concurrent.ConcurrentHashMap<String, Long>()
    private val blockedRooms = java.util.concurrent.ConcurrentHashMap.newKeySet<Pair<String, String>>()

    fun generation(account: String): Long = generations[account] ?: 0L
    fun blockRoom(account: String, roomId: String) {
        blockedRooms.add(account to roomId)
        generations.merge(account, 1L, { old, delta -> old + delta })
    }

    private fun alias(account: String): String {
        require(account.matches(Regex("[a-zA-Z0-9_-]{1,128}")))
        val digest = MessageDigest.getInstance("SHA-256").digest(account.toByteArray())
        return "virexo.history.v1.$name." + digest.joinToString("") { "%02x".format(it) }
    }

    private fun keystore() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
    private fun key(account: String, create: Boolean): SecretKey {
        val alias = alias(account)
        val stored = keystore().getKey(alias, null) as? SecretKey
        if (stored != null) return stored
        check(create) { "History encryption key is unavailable." }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256).setRandomizedEncryptionRequired(true).build())
            generateKey()
        }
    }

    private fun aad(account: String, scope: String) = "virexo-history-v1\n$account\n$scope".toByteArray()
    private fun encrypt(account: String, scope: String, bytes: ByteArray): ByteArray {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key(account, true))
        cipher.updateAAD(aad(account, scope))
        require(cipher.iv.size == 12)
        return cipher.iv + cipher.doFinal(bytes)
    }
    private fun decrypt(account: String, scope: String, bytes: ByteArray): ByteArray {
        require(bytes.size in 28..HistoryCacheCodec.MAX_BYTES + 28)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key(account, false), GCMParameterSpec(128, bytes.copyOfRange(0, 12)))
        cipher.updateAAD(aad(account, scope))
        return cipher.doFinal(bytes, 12, bytes.size - 12)
    }

    @Synchronized fun enabled(account: String): Boolean = prefs.getBoolean(alias(account), false)
    @Synchronized fun enable(account: String) { check(prefs.edit().putBoolean(alias(account), true).commit()) }

    @Synchronized fun clear(account: String) {
        generations.merge(account, 1L, { old, delta -> old + delta })
        val name = alias(account)
        val removed = prefs.edit().remove(name).commit()
        try { keystore().deleteEntry(name) } finally { rows.deleteAccount(account) }
        check(removed) { "History preference storage is unavailable." }
    }

    @Synchronized fun clearAll() {
        val names = prefs.all.keys.filter { it.startsWith("virexo.history.v1.$name.") }
        val removed = prefs.edit().clear().commit()
        try { names.forEach { keystore().deleteEntry(it) } } finally { rows.deleteAll() }
        check(removed)
    }

    @Synchronized fun invalidateRoom(account: String, roomId: String) {
        rows.delete(account, "room:$roomId")
        rows.delete(account, "inbox")
    }

    private fun write(account: String, scope: String, bytes: ByteArray) {
        try { rows.put(TextCacheRow(account, scope, System.currentTimeMillis(), encrypt(account, scope, bytes))) }
        finally { bytes.fill(0) }
    }

    private fun <T> read(account: String, scope: String, decode: (ByteArray) -> T): T? {
        if (!enabled(account)) return null
        val row = rows.get(account, scope) ?: return null
        return try {
            val plaintext = decrypt(account, scope, row.ciphertext)
            try { decode(plaintext) } finally { plaintext.fill(0) }
        } catch (_: Exception) { rows.delete(account, scope); null }
    }

    @Synchronized fun saveInbox(account: String, chats: List<Chat>, expectedGeneration: Long) {
        if (enabled(account) && generation(account) == expectedGeneration) write(account, "inbox", HistoryCacheCodec.inbox(chats))
    }
    @Synchronized fun saveRoom(account: String, room: Chat, messages: List<ChatMessage>, expectedGeneration: Long) {
        if (enabled(account) && generation(account) == expectedGeneration) {
            blockedRooms.remove(account to room.id)
            write(account, "room:${room.id}", HistoryCacheCodec.history(room, messages, System.currentTimeMillis()))
            rows.prune(account)
        }
    }
    fun close() = db.close()

    @Synchronized fun inbox(account: String) = read(account, "inbox", HistoryCacheCodec::readInbox)?.filterNot { (account to it.id) in blockedRooms }
    @Synchronized fun history(account: String, roomId: String): CachedTextHistory? =
        if ((account to roomId) in blockedRooms) null
        else read(account, "room:$roomId", HistoryCacheCodec::readHistory)?.takeIf { it.room.id == roomId }
}
