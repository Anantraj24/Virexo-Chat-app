package com.virexo.app

import android.app.Application
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.virexo.transport.ApiFailure
import com.virexo.transport.Chat
import com.virexo.transport.ChatMessage
import com.virexo.transport.Identity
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
)
class ChatViewModel(application: Application) : AndroidViewModel(application) {
    private val store = RoomTextOutbox(application)
    private val api = BuildConfig.API_ORIGIN.takeIf { it.isNotBlank() }
        ?.let { VirexoApi(it, allowLocalHttp = BuildConfig.DEBUG) }
    var state by mutableStateOf(ChatUi(notice = if (api == null) "This build has no API origin." else null))
        private set

    fun login(identifier: String, password: String) = work {
        val identity = withContext(Dispatchers.IO) { it.login(identifier, password) }
        state = ChatUi(identity = identity, busy = true)
        syncQueue(it)
        loadInbox(it)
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
                    401 -> if (state.identity == null) ChatUi(notice = "Sign-in did not succeed. Check your credentials.")
                           else ChatUi(notice = "Your session expired. Sign in again.")
                    403, 404 -> state.copy(
                        room = null, messages = emptyList(), composer = "",
                        notice = "This action or conversation is not available. Refresh the inbox.",
                    )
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
