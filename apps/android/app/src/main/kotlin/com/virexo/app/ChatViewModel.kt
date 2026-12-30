package com.virexo.app

import android.app.Application
import android.os.SystemClock
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.virexo.transport.ApiFailure
import com.virexo.transport.Chat
import com.virexo.transport.ChatMessage
import com.virexo.transport.Identity
import com.virexo.transport.EmailCodeRequest
import com.virexo.transport.LoginSession
import com.virexo.transport.VirexoApi
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import com.virexo.transport.PendingText
import com.virexo.transport.TextOutbox

data class ChatUi(
    val identity: Identity? = null,
    val chats: List<Chat> = emptyList(),
    val room: Chat? = null,
    val messages: List<ChatMessage> = emptyList(),
    val busy: Boolean = false,
    val notice: String? = null,
    val queuedCount: Int = 0,
    val composer: String = "",
    val emailCodeMode: Boolean = false,
    val codeEmail: String? = null,
    val resendDeadline: Long = 0L,
    val devicesOpen: Boolean = false,
    val devices: List<LoginSession>? = null,
)
class ChatViewModel(application: Application) : AndroidViewModel(application) {
    private val store = RoomTextOutbox(application)
    private var emailAttempt: EmailCodeRequest? = null
    private val api = BuildConfig.API_ORIGIN.takeIf { it.isNotBlank() }
        ?.let { VirexoApi(it, allowLocalHttp = BuildConfig.DEBUG) }
    var state by mutableStateOf(ChatUi(notice = if (api == null) "This build has no API origin." else null))
        private set

    fun login(identifier: String, password: String) {
        if (state.identity != null || state.emailCodeMode) return
        work { api ->
            val identity = withContext(Dispatchers.IO) { api.login(identifier, password) }
            signedIn(api, identity)
        }
    }

    fun openEmailCode() {
        if (state.identity != null || state.emailCodeMode) return
        work { api ->
            val available = withContext(Dispatchers.IO) { api.authMethods().emailCode }
            state = if (available) state.copy(emailCodeMode = true)
                else state.copy(notice = "Email-code sign-in is unavailable. Use your password.")
        }
    }

    fun requestCode(email: String) {
        if (state.identity != null || !state.emailCodeMode || state.busy) return
        val normalized = EmailCodeInput.normalizedEmail(email) ?: return
        if (SystemClock.elapsedRealtime() < state.resendDeadline) return
        work { api ->
            // A resend replaces the previous attempt. Do not leave a stale UI after a failure.
            emailAttempt = null
            state = state.copy(codeEmail = null)
            val attempt = withContext(Dispatchers.IO) { api.requestEmailCode(normalized) }
            emailAttempt = attempt
            state = state.copy(codeEmail = attempt.email,
                resendDeadline = SystemClock.elapsedRealtime() + EmailCodeInput.resendDelayMillis,
                notice = "If your account supports email-code sign-in, a code will be sent.")
        }
    }

    fun verifyCode(code: String) {
        if (state.identity != null || !state.emailCodeMode || !EmailCodeInput.validCode(code)) return
        val attempt = emailAttempt ?: return
        work { api ->
            val identity = withContext(Dispatchers.IO) { api.verifyEmailCode(attempt, code) }
            emailAttempt = null
            signedIn(api, identity)
        }
    }

    fun cancelEmailCode() {
        if (state.identity != null || !state.emailCodeMode) return
        work { api ->
            withContext(Dispatchers.IO) { api.cancelEmailCode() }
            emailAttempt = null
            state = ChatUi(busy = true)
        }
    }

    private suspend fun signedIn(api: VirexoApi, identity: Identity) {
        state = ChatUi(identity = identity, busy = true)
        syncQueue(api)
        loadInbox(api)
    }

    fun openDevices() {
        if (state.identity == null) return
        work { api ->
            state = state.copy(devicesOpen = true, devices = null)
            state = state.copy(devices = withContext(Dispatchers.IO) { api.loginSessions() })
        }
    }

    fun closeDevices() {
        if (state.busy) return
        state = state.copy(devicesOpen = false, devices = null, notice = null)
        refresh()
    }

    fun revokeDevice(id: String) {
        val target = state.devices?.firstOrNull { it.id == id } ?: return
        if (!state.devicesOpen || target.current) return
        work { api ->
            state = state.copy(devices = null)
            val current = withContext(Dispatchers.IO) { api.revokeLoginSession(target.id) }
            if (current) {
                // Fail closed if the server identifies the supposedly remote device as ours.
                val accountId = state.identity?.id
                state = ChatUi(busy = true)
                if (accountId != null) withContext(Dispatchers.IO) { store.discardAccount(accountId) }
            } else {
                state = state.copy(devices = null, notice = "Session revoked.")
                state = state.copy(devices = withContext(Dispatchers.IO) { api.loginSessions() })
            }
        }
    }

    fun logoutAll() {
        val accountId = state.identity?.id ?: return
        if (!state.devicesOpen) return
        work { api ->
            withContext(Dispatchers.IO) { api.logoutAll() }
            state = ChatUi(busy = true, notice = "All sessions signed out.")
            withContext(Dispatchers.IO) { store.discardAccount(accountId) }
        }
    }

    fun refresh() = work { api ->
        syncQueue(api)
        val room = state.room
        if (room == null) loadInbox(api) else loadRoom(api, room)
    }

    fun open(room: Chat) = work { api ->
        state = state.copy(room = room, messages = emptyList(), composer = "")
        loadRoom(api, room)
    }

    fun backToInbox() {
        if (state.busy) return
        state = state.copy(room = null, messages = emptyList(), composer = "", notice = null)
        refresh()
    }

    fun editComposer(text: String) {
        if (!state.busy) state = state.copy(composer = text.take(2000))
    }

    fun send() {
        val room = state.room ?: return
        val account = state.identity ?: return
        val text = state.composer.trim().takeIf(String::isNotEmpty) ?: return
        work { api ->
            withContext(Dispatchers.IO) {
                store.enqueue(PendingText.create(account.id, room.id, text, System.currentTimeMillis()))
            }
            state = state.copy(composer = "")
            syncQueue(api)
            loadRoom(api, room)
        }
    }

    fun logout() = work { api ->
        val accountId = state.identity?.id
        try {
            withContext(Dispatchers.IO) {
                try {
                    if (accountId != null) store.discardAccount(accountId)
                } finally {
                    api.logout()
                }
            }
        } finally { state = ChatUi() }
    }

    private suspend fun syncQueue(api: VirexoApi) {
        val accountId = state.identity?.id ?: return
        val (result, remaining) = withContext(Dispatchers.IO) {
            val result = TextOutbox(store, api::sendQueuedText).drain(accountId)
            result to store.pending(accountId, 50).size
        }
        if (result.signInRequired) throw ApiFailure(401, "UNAUTHENTICATED")
        state = state.copy(
            queuedCount = remaining,
            notice = if (result.needsReview > 0) "A queued message was rejected. Check the conversation before sending it again."
                else state.notice,
        )
    }

    private suspend fun loadInbox(api: VirexoApi) {
        val chats = withContext(Dispatchers.IO) { api.conversations() }
        state = state.copy(chats = chats)
    }

    private suspend fun loadRoom(api: VirexoApi, room: Chat) {
        val messages = withContext(Dispatchers.IO) { api.recentMessages(room.id) }
        state = state.copy(room = room, messages = messages)
    }

    private fun work(action: suspend (VirexoApi) -> Unit) {
        val activeApi = api ?: return
        if (state.busy) return
        state = state.copy(busy = true, notice = null)
        viewModelScope.launch {
            try {
                action(activeApi)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: ApiFailure) {
                val copy = when (failure.status) {
                    401 -> when {
                        state.identity != null -> {
                            emailAttempt = null
                            ChatUi(notice = "Your session expired. Sign in again.")
                        }
                        state.emailCodeMode && failure.code == "INVALID_EMAIL_CODE" ->
                            state.copy(notice = "That code is invalid or expired. Check it or request a new code.")
                        state.emailCodeMode -> {
                            emailAttempt = null
                            state.copy(codeEmail = null, notice = "Request a new sign-in code.")
                        }
                        else -> ChatUi(notice = "Sign-in did not succeed. Check your credentials.")
                    }
                    403, 404 -> state.copy(
                        room = null, messages = emptyList(), composer = "",
                        notice = "This action or conversation is not available. Refresh the inbox.",
                    )
                    429 -> state.copy(notice = "Too many attempts. Wait before trying again.")
                    503 -> state.copy(notice = if (state.emailCodeMode) "Email-code sign-in is unavailable. Use your password or retry later."
                        else "The service is temporarily unavailable. Try again.")
                    else -> state.copy(notice = "The server rejected the request. Try again.")
                }
                state = copy
            } catch (_: Exception) {
                state = state.copy(notice = "Could not contact the server. Check your connection and retry.")
            } finally {
                state = state.copy(busy = false)
            }
        }
    }
}
