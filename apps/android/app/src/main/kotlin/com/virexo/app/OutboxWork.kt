package com.virexo.app

import android.app.Application
import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import com.virexo.transport.ApiFailure
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.concurrent.TimeUnit

internal object OutboxWork {
    private const val ACCOUNT = "account"
    private const val TAG = "virexo-text-outbox"
    private fun name(accountId: String) = "virexo-text-outbox-$accountId"

    fun enqueue(context: Context, accountId: String) {
        require(accountId.matches(Regex("[a-zA-Z0-9_-]{1,128}")))
        val request = OneTimeWorkRequestBuilder<TextOutboxWorker>()
            .setInputData(workDataOf(ACCOUNT to accountId))
            .addTag(TAG)
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 10, TimeUnit.SECONDS)
            .build()
        WorkManager.getInstance(context).enqueueUniqueWork(name(accountId), ExistingWorkPolicy.APPEND_OR_REPLACE, request)
    }

    fun cancelAll(context: Context) {
        WorkManager.getInstance(context).cancelAllWorkByTag(TAG)
    }

    fun cancel(context: Context, accountId: String) {
        WorkManager.getInstance(context).cancelUniqueWork(name(accountId))
    }
}

/** Shares the process's protected session and serialized Room queue with the foreground client. */
class TextOutboxWorker(context: Context, parameters: WorkerParameters) : CoroutineWorker(context, parameters) {
    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val accountId = inputData.getString("account")?.takeIf { it.matches(Regex("[a-zA-Z0-9_-]{1,128}")) }
            ?: return@withContext Result.failure()
        val application = applicationContext as? Application ?: return@withContext Result.failure()
        val store = AppSessionClient.outbox(application)
        val api = AppSessionClient.get(application) ?: return@withContext Result.success()
        try {
            if (store.pendingCount(accountId) == 0) return@withContext Result.success()
            if (api.resumeSessionForAccount(accountId)?.id != accountId) return@withContext Result.success()
            val result = store.drain(accountId) { pending ->
                if (isStopped) throw CancellationException("Outbox work stopped")
                api.sendQueuedText(pending)
            }
            if (result.signInRequired || store.pendingCount(accountId) == 0) Result.success()
            else Result.retry()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (failure: ApiFailure) {
            if (failure.status in setOf(401, 403) || failure.code == "SESSION_STORAGE_FAILED") Result.success()
            else if (failure.status in setOf(0, 408, 429) || failure.status >= 500) Result.retry() else Result.failure()
        } catch (_: java.io.IOException) {
            Result.retry()
        }
    }
}
