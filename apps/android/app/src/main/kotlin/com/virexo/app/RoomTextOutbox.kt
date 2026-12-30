package com.virexo.app

import android.content.Context
import androidx.room.Dao
import androidx.room.Database
import androidx.room.Delete
import androidx.room.Entity
import androidx.room.Insert
import androidx.room.Query
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.Update
import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase
import com.virexo.transport.DeliveryOutcome
import com.virexo.transport.PendingText
import com.virexo.transport.DrainResult
import com.virexo.transport.TextOutbox
import com.virexo.transport.TextOutboxStore

@Entity(tableName = "text_outbox", primaryKeys = ["accountId", "sendKey"])
internal data class QueuedTextRow(
    val accountId: String,
    val chatId: String,
    val text: String,
    val sendKey: String,
    val createdAtMillis: Long,
    val retryAtMillis: Long,
    val attempts: Int,
    val reviewCode: String? = null,
    val replyToId: String? = null,
) {
    fun pending() = PendingText(accountId, chatId, text, sendKey, createdAtMillis, retryAtMillis, attempts, replyToId)
}

@Dao
internal interface QueuedTextDao {
    @Query("""
        SELECT * FROM text_outbox
        WHERE accountId = :accountId AND reviewCode IS NULL
        ORDER BY createdAtMillis, sendKey LIMIT :limit
    """)
    fun pending(accountId: String, limit: Int): List<QueuedTextRow>

    @Query("SELECT COUNT(*) FROM text_outbox WHERE accountId = :accountId AND reviewCode IS NULL")
    fun pendingCount(accountId: String): Int

    @Query("SELECT COUNT(*) FROM text_outbox WHERE accountId = :accountId")
    fun count(accountId: String): Int

    @Query("SELECT * FROM text_outbox WHERE accountId = :accountId ORDER BY createdAtMillis, sendKey LIMIT :limit")
    fun snapshot(accountId: String, limit: Int): List<QueuedTextRow>

    @Query("""
        UPDATE text_outbox SET attempts = 0, retryAtMillis = MAX(createdAtMillis, :now), reviewCode = NULL
        WHERE accountId = :accountId AND sendKey = :sendKey
    """)
    fun resetRetry(accountId: String, sendKey: String, now: Long): Int

    @Query("DELETE FROM text_outbox WHERE accountId = :accountId AND sendKey = :sendKey")
    fun discardOne(accountId: String, sendKey: String): Int

    @Query("SELECT * FROM text_outbox WHERE accountId = :accountId AND sendKey = :sendKey")
    fun get(accountId: String, sendKey: String): QueuedTextRow?

    @Insert
    fun insert(row: QueuedTextRow)

    @Update
    fun update(row: QueuedTextRow): Int

    @Delete
    fun delete(row: QueuedTextRow): Int

    @Query("DELETE FROM text_outbox WHERE accountId = :accountId")
    fun deleteAccount(accountId: String): Int
}

@Database(entities = [QueuedTextRow::class], version = 2, exportSchema = false)
internal abstract class OutboxDatabase : RoomDatabase() {
    abstract fun rows(): QueuedTextDao
}

internal data class QueueItem(val pending: PendingText, val reviewCode: String?)

internal class RoomTextOutbox(context: Context, databaseName: String = "virexo-outbox.db") : TextOutboxStore {
    private val db = Room.databaseBuilder(
        context.applicationContext, OutboxDatabase::class.java, databaseName,
    ).addMigrations(object : Migration(1, 2) {
        override fun migrate(db: SupportSQLiteDatabase) {
            db.execSQL("ALTER TABLE text_outbox ADD COLUMN replyToId TEXT")
        }
    }).build()
    private val rows = db.rows()

    @Synchronized
    fun enqueue(entry: PendingText) = rows.insert(
        QueuedTextRow(
            entry.accountId, entry.chatId, entry.text, entry.sendKey,
            entry.createdAtMillis, entry.retryAtMillis, entry.attempts, replyToId = entry.replyToId,
        ),
    )

    @Synchronized
    fun discardAccount(accountId: String) { rows.deleteAccount(accountId) }

    fun count(accountId: String): Int = rows.count(accountId)
    fun pendingCount(accountId: String): Int = rows.pendingCount(accountId)

    /** Serialize foreground and background drains, and never race local retry/discard with delivery. */
    @Synchronized
    fun drain(accountId: String, send: (PendingText) -> String): DrainResult =
        TextOutbox(this, send).drain(accountId)

    fun snapshot(accountId: String, limit: Int = 100): List<QueueItem> =
        rows.snapshot(accountId, limit).map { QueueItem(it.pending(), it.reviewCode) }

    @Synchronized
    fun retry(accountId: String, sendKey: String, now: Long): Boolean =
        rows.resetRetry(accountId, sendKey, now) == 1

    @Synchronized
    fun discard(accountId: String, sendKey: String): Boolean =
        rows.discardOne(accountId, sendKey) == 1

    fun close() = db.close()

    override fun pending(accountId: String, limit: Int): List<PendingText> =
        rows.pending(accountId, limit).map(QueuedTextRow::pending)

    override fun apply(expected: PendingText, outcome: DeliveryOutcome): Boolean =
        db.runInTransaction(java.util.concurrent.Callable {
            val current = rows.get(expected.accountId, expected.sendKey)
            if (current == null || current.reviewCode != null || current.pending() != expected) {
                return@Callable false
            }
            when (outcome) {
                is DeliveryOutcome.Acknowledged -> rows.delete(current) == 1
                is DeliveryOutcome.Deferred -> {
                    val next = outcome.nextAttempt
                    require(next == expected.copy(attempts = next.attempts, retryAtMillis = next.retryAtMillis))
                    rows.update(current.copy(attempts = next.attempts, retryAtMillis = next.retryAtMillis)) == 1
                }
                is DeliveryOutcome.NeedsReview -> rows.update(current.copy(reviewCode = outcome.code)) == 1
            }
        })
}
