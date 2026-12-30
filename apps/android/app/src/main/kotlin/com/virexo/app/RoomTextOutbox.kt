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
import com.virexo.transport.DeliveryOutcome
import com.virexo.transport.PendingText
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
) {
    fun pending() = PendingText(accountId, chatId, text, sendKey, createdAtMillis, retryAtMillis, attempts)
}

@Dao
internal interface QueuedTextDao {
    @Query("""
        SELECT * FROM text_outbox
        WHERE accountId = :accountId AND reviewCode IS NULL
        ORDER BY createdAtMillis, sendKey LIMIT :limit
    """)
    fun pending(accountId: String, limit: Int): List<QueuedTextRow>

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

@Database(entities = [QueuedTextRow::class], version = 1, exportSchema = false)
internal abstract class OutboxDatabase : RoomDatabase() {
    abstract fun rows(): QueuedTextDao
}

internal class RoomTextOutbox(context: Context, databaseName: String = "virexo-outbox.db") : TextOutboxStore {
    private val db = Room.databaseBuilder(
        context.applicationContext, OutboxDatabase::class.java, databaseName,
    ).build()
    private val rows = db.rows()

    fun enqueue(entry: PendingText) = rows.insert(
        QueuedTextRow(
            entry.accountId, entry.chatId, entry.text, entry.sendKey,
            entry.createdAtMillis, entry.retryAtMillis, entry.attempts,
        ),
    )

    fun discardAccount(accountId: String) { rows.deleteAccount(accountId) }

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
