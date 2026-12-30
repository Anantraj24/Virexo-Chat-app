package com.virexo.app

import android.Manifest
import android.app.Application
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.ContextCompat
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import com.google.android.gms.tasks.Task
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import com.virexo.transport.ApiFailure
import com.virexo.transport.VirexoApi
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

internal object NativePush {
    const val channel = "virexo_chat_updates"
    private const val notificationId = 7310
    private const val callNotificationId = 7311
    private const val callChannel = "virexo_call_updates"
    private const val tag = "virexo-native-push"
    private val stateLock = Any()
    private val networkLock = Any()
    @Volatile var foreground = false

    private fun prefs(context: Context) = context.getSharedPreferences("virexo-push-consent", Context.MODE_PRIVATE)

    fun consent(context: Context): PushConsent? = synchronized(stateLock) {
        val saved = prefs(context)
        val account = saved.getString("account", null) ?: return@synchronized null
        val login = saved.getString("login", null) ?: return@synchronized null
        val epoch = saved.getString("epoch", null) ?: return@synchronized null
        if (!PushConsent.valid(account, login, epoch)) return@synchronized null
        PushConsent(account, login, epoch, saved.getBoolean("confirmed", false))
    }

    private fun store(context: Context, scope: PushConsent) = synchronized(stateLock) {
        val editor = prefs(context).edit()
        if (consent(context)?.matches(scope.accountId, scope.loginId, scope.epoch) != true) editor.remove("notifiedCallId")
        check(editor.putString("account", scope.accountId).putString("login", scope.loginId)
            .putString("epoch", scope.epoch).putBoolean("confirmed", scope.confirmed).commit()) { "Push consent unavailable." }
    }

    private fun same(context: Context, scope: PushConsent): Boolean =
        consent(context)?.matches(scope.accountId, scope.loginId, scope.epoch) == true

    fun permit(context: Context): Boolean {
        val manager = context.getSystemService(NotificationManager::class.java)
        return manager?.areNotificationsEnabled() == true &&
            (Build.VERSION.SDK_INT < 33 || ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED)
    }

    fun clearDisplayed(context: Context) {
        context.getSystemService(NotificationManager::class.java)?.let {
            it.cancel(notificationId)
            it.cancel(callNotificationId)
        }
    }

    fun clearCallDisplayed(context: Context) {
        context.getSystemService(NotificationManager::class.java)?.cancel(callNotificationId)
    }

    fun clearLocal(context: Context) {
        val wasOptedIn = synchronized(stateLock) {
            val value = consent(context) != null
            prefs(context).edit().clear().commit()
            value
        }
        clearDisplayed(context)
        WorkManager.getInstance(context).cancelAllWorkByTag(tag)
        if (wasOptedIn && BuildConfig.FIREBASE_CONFIGURED) runCatching { FirebaseMessaging.getInstance().unregister() }
    }

    private fun currentLogin(api: VirexoApi, account: String): String =
        api.loginSessions(account).single { it.current }.id

    suspend fun enable(context: Context, api: VirexoApi, account: String): Boolean = withContext(Dispatchers.IO) {
        if (!BuildConfig.FIREBASE_CONFIGURED || !permit(context)) return@withContext false
        val login = currentLogin(api, account)
        val scope = PushConsent(account, login, UUID.randomUUID().toString())
        store(context, scope)
        try {
            FirebaseMessaging.getInstance().register().complete()
            // onRegistered uploads the FID asynchronously; never mark success at provider acceptance.
            true
        } catch (cancelled: CancellationException) { throw cancelled }
        catch (_: Exception) { if (same(context, scope)) clearLocal(context); false }
    }

    suspend fun disable(context: Context, api: VirexoApi, account: String): Boolean {
        clearLocal(context)
        return withContext(Dispatchers.IO) {
            synchronized(networkLock) {
                try { api.revokeAndroidInstallation(account); true }
                catch (_: Exception) { false }
            }
        }
    }

    fun refreshRegistration(context: Context, account: String, loginId: String) {
        val scope = consent(context) ?: return
        if (!scope.matches(account, loginId, scope.epoch) || !permit(context)) {
            clearLocal(context)
        } else if (BuildConfig.FIREBASE_CONFIGURED) {
            // FID auto-init is disabled. Trigger a fresh callback only for this explicit saved opt-in.
            runCatching { FirebaseMessaging.getInstance().register() }
        }
    }

    fun enqueue(context: Context, operation: String, fid: String? = null) {
        val scope = consent(context) ?: return
        if (!BuildConfig.FIREBASE_CONFIGURED || !permit(context) || operation == "register" && !PushConsent.validFid(fid) ||
            operation in setOf("wake", "call-wake") && !scope.confirmed) return
        val request = OneTimeWorkRequestBuilder<NativePushWorker>()
            .setInputData(workDataOf("operation" to operation, "account" to scope.accountId,
                "login" to scope.loginId, "epoch" to scope.epoch, "fid" to fid, "receivedAt" to System.currentTimeMillis()))
            .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 10, TimeUnit.SECONDS)
            .addTag(tag).build()
        WorkManager.getInstance(context).enqueueUniqueWork("$tag-$operation-${scope.epoch}",
            if (operation == "register") ExistingWorkPolicy.APPEND_OR_REPLACE else ExistingWorkPolicy.KEEP, request)
    }

    fun runWorker(context: Context, api: VirexoApi, scope: PushConsent, operation: String, fid: String?, receivedAt: Long): Boolean =
        synchronized(networkLock) {
            if (!same(context, scope) || !permit(context) ||
                operation == "call-wake" && (foreground || !PushConsent.freshCallWake(receivedAt, System.currentTimeMillis()))) return@synchronized true
            if (api.resumeSessionForAccount(scope.accountId)?.id != scope.accountId ||
                currentLogin(api, scope.accountId) != scope.loginId) {
                if (same(context, scope)) clearLocal(context)
                return@synchronized true
            }
            if (!same(context, scope)) return@synchronized true
            when (operation) {
                "register" -> {
                    if (!PushConsent.validFid(fid)) return@synchronized true
                    val registered = api.registerAndroidInstallation(requireNotNull(fid), scope.accountId)
                    synchronized(stateLock) {
                        if (same(context, scope) && registered) store(context, scope.copy(confirmed = true))
                    }
                    registered
                }
                "wake" -> {
                    val registered = api.androidInstallationRegistered(scope.accountId)
                    synchronized(stateLock) {
                        if (PushConsent.canNotify(consent(context), scope.accountId, scope.loginId, scope.epoch,
                                registered, permit(context), foreground)) showGeneric(context)
                    }
                    true
                }
                "call-wake" -> {
                    val registered = api.androidInstallationRegistered(scope.accountId)
                    if (!registered || !same(context, scope) || foreground) return@synchronized true
                    // This endpoint revalidates the ring, recipient consent, mute, block, membership,
                    // registration and the current server flag. Provider data has no caller or call ID.
                    val call = api.incomingCallWake(scope.accountId) ?: return@synchronized true
                    synchronized(stateLock) {
                        val now = System.currentTimeMillis()
                        val saved = prefs(context)
                        val notified = saved.getString("notifiedCallId", null)
                        if (PushConsent.canNotify(consent(context), scope.accountId, scope.loginId, scope.epoch,
                                registered, permit(context), foreground) &&
                            PushConsent.freshCallWake(receivedAt, now) &&
                            PushConsent.canNotifyCallId(call.id, notified, call.expiresAt, now)) {
                            // Keep only the last opaque identifier for this login; persist before showing
                            // to deduplicate even if the process dies between receipt and notification.
                            if (saved.edit().putString("notifiedCallId", call.id).commit())
                                showIncomingCall(context, call.expiresAt - now)
                        }
                    }
                    true
                }
                else -> true
            }
        }

    private fun showIncomingCall(context: Context, remainingMs: Long) {
        if (remainingMs !in 1..PushConsent.CALL_WAKE_WINDOW_MS) return
        val manager = context.getSystemService(NotificationManager::class.java) ?: return
        manager.createNotificationChannel(NotificationChannel(callChannel, "Incoming call updates", NotificationManager.IMPORTANCE_HIGH))
        // Open the app; existing authenticated foreground call refresh determines whether a call
        // is still ringing. No auto-answer, microphone access, caller identity or full-screen intent.
        val intent = Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val open = PendingIntent.getActivity(context, 1, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val notice = Notification.Builder(context, callChannel).setSmallIcon(android.R.drawable.ic_menu_call)
            .setContentTitle("Virexo").setContentText("Incoming call update. Open Virexo to respond.")
            .setCategory(Notification.CATEGORY_CALL).setVisibility(Notification.VISIBILITY_SECRET)
            .setTimeoutAfter(remainingMs).setOnlyAlertOnce(true).setContentIntent(open).setAutoCancel(true).build()
        try { manager.notify(callNotificationId, notice) } catch (_: SecurityException) { /* Permission was revoked. */ }
    }

    private fun showGeneric(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java) ?: return
        manager.createNotificationChannel(NotificationChannel(channel, "Chat updates", NotificationManager.IMPORTANCE_DEFAULT))
        val intent = Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val open = PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val notice = Notification.Builder(context, channel).setSmallIcon(android.R.drawable.ic_dialog_email)
            .setContentTitle("Virexo").setContentText("You have a chat update.")
            .setVisibility(Notification.VISIBILITY_SECRET).setContentIntent(open).setAutoCancel(true).build()
        try { manager.notify(notificationId, notice) } catch (_: SecurityException) { /* Permission changed while posting. */ }
    }
}

private suspend fun Task<Void>.complete(): Unit = suspendCancellableCoroutine { continuation ->
    addOnCompleteListener { task ->
        if (continuation.isActive) {
            if (task.isSuccessful) continuation.resume(Unit)
            else continuation.resumeWithException(task.exception ?: IllegalStateException("Firebase registration unavailable"))
        }
    }
}

class VirexoFirebaseMessagingService : FirebaseMessagingService() {
    override fun onRegistered(installationId: String) {
        NativePush.enqueue(applicationContext, "register", installationId)
    }

    override fun onMessageReceived(message: RemoteMessage) {
        when (message.data["kind"]) {
            "sync_messages" -> NativePush.enqueue(applicationContext, "wake")
            "sync_calls" -> if (message.data.keys == setOf("kind")) NativePush.enqueue(applicationContext, "call-wake")
        }
    }
}

class NativePushWorker(context: Context, parameters: WorkerParameters) : CoroutineWorker(context, parameters) {
    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val account = inputData.getString("account") ?: return@withContext Result.success()
        val login = inputData.getString("login") ?: return@withContext Result.success()
        val epoch = inputData.getString("epoch") ?: return@withContext Result.success()
        val operation = inputData.getString("operation") ?: return@withContext Result.success()
        if (!PushConsent.valid(account, login, epoch)) return@withContext Result.success()
        val app = applicationContext as? Application ?: return@withContext Result.success()
        val api = AppSessionClient.get(app) ?: return@withContext Result.success()
        try {
            if (NativePush.runWorker(app, api, PushConsent(account, login, epoch), operation, inputData.getString("fid"), inputData.getLong("receivedAt", 0L))) Result.success()
            else Result.retry()
        } catch (cancelled: CancellationException) { throw cancelled }
        catch (failure: ApiFailure) {
            if (failure.status in setOf(401, 403, 404, 409)) Result.success()
            else if (failure.status in setOf(0, 408, 429) || failure.status >= 500) Result.retry() else Result.failure()
        } catch (_: java.io.IOException) { Result.retry() }
    }
}
