package com.virexo.app

import android.app.Application
import android.net.Uri
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.provider.OpenableColumns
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
import com.virexo.transport.HistoryCursor
import com.virexo.transport.SavedMessage
import com.virexo.transport.SavedCursor
import com.virexo.transport.EmailCodeRequest
import com.virexo.transport.LoginSession
import com.virexo.transport.VirexoApi
import com.virexo.transport.RealtimeConnection
import com.virexo.transport.RealtimeEvent
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.concurrent.atomic.AtomicReference
import com.virexo.transport.PendingText
import com.virexo.transport.TextOutbox

internal enum class RealtimeStatus { OFFLINE, CONNECTING, CONNECTED, RECONNECTING }

internal data class AttachmentImagePreview(val target: AttachmentTarget, val bitmap: Bitmap)

internal data class ChatUi(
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
    val restoreLocked: Boolean = false,
    val replyTarget: ChatMessage? = null,
    val queueOpen: Boolean = false,
    val queueItems: List<QueueItem>? = null,
    val olderCursor: HistoryCursor? = null,
    val unreadCount: Int? = null,
    val latestRevision: Long = 0,
    val directoryMode: NewConversationMode? = null,
    val directoryQuery: String = "",
    val directoryResults: List<Identity>? = null,
    val selectedPeople: List<Identity> = emptyList(),
    val groupName: String = "",
    val groupDescription: String = "",
    val groupCreateUncertain: Boolean = false,
    val realtimeStatus: RealtimeStatus = RealtimeStatus.OFFLINE,
    val joinedRoomId: String? = null,
    val typingUsers: Set<String> = emptySet(),
    val mediaDraft: MediaDraftState? = null,
    val imagePreview: AttachmentImagePreview? = null,
    val reactionUncertain: Set<String> = emptySet(),
    val savedOpen: Boolean = false,
    val savedRows: List<SavedMessage>? = null,
    val savedCursor: SavedCursor? = null,
    val searchState: ConversationSearchState? = null,
)
/** One process, one transport and protected vault. Activity recreation must not race refreshes. */
private object AppSessionClient {
    private var client: VirexoApi? = null
    private var outbox: RoomTextOutbox? = null

    @Synchronized
    fun outbox(application: Application): RoomTextOutbox = outbox ?: RoomTextOutbox(application).also { outbox = it }

    @Synchronized
    fun get(application: Application): VirexoApi? {
        val origin = BuildConfig.API_ORIGIN.takeIf { it.isNotBlank() } ?: return null
        return client ?: VirexoApi(origin, allowLocalHttp = BuildConfig.DEBUG, vault = AndroidSessionVault(application))
            .also { client = it }
    }
}

internal class ChatViewModel(application: Application) : AndroidViewModel(application) {
    private val store = AppSessionClient.outbox(application)
    private var emailAttempt: EmailCodeRequest? = null
    private val api = AppSessionClient.get(application)
    private var foreground = false
    private var connection: RealtimeConnection? = null
    private var socketEpoch = 0L
    private var connectingJob: Job? = null
    private var reconnectJob: Job? = null
    private var refreshJob: Job? = null
    private var typingJob: Job? = null
    private var typingRoom: String? = null
    private var lastTypingAt = 0L
    private var reconnectDelay = 1_000L
    private var dirtyRoom: String? = null
    private var dirtyInbox = false
    private var needsQueueDrain = false
    private var lastDeliveredRoom: String? = null
    private var lastDeliveredId: String? = null
    private var pendingPicker: Pair<String, String>? = null
    private var pendingExport: AttachmentTarget? = null
    var state by mutableStateOf(ChatUi(
        notice = if (api == null) "This build has no API origin." else null,
        restoreLocked = api != null,
    ))
        private set

    init {
        if (api != null) restoreSavedSession()
    }

    fun setForeground(visible: Boolean) {
        foreground = visible
        if (visible) beginRealtime()
        else stopRealtime()
    }

    private fun stopRealtime() {
        stopTyping()
        socketEpoch++
        connectingJob?.cancel()
        connectingJob = null
        reconnectJob?.cancel()
        reconnectJob = null
        refreshJob?.cancel()
        refreshJob = null
        connection?.close()
        connection = null
        dirtyRoom = null
        dirtyInbox = false
        needsQueueDrain = false
        lastDeliveredRoom = null
        lastDeliveredId = null
        state = state.copy(realtimeStatus = RealtimeStatus.OFFLINE, joinedRoomId = null, typingUsers = emptySet())
    }

    private fun beginRealtime() {
        val signedIn = state.identity ?: return
        val client = api ?: return
        if (!foreground || connection != null || connectingJob?.isActive == true || reconnectJob?.isActive == true) return
        val epoch = ++socketEpoch
        state = state.copy(realtimeStatus = RealtimeStatus.CONNECTING, joinedRoomId = null, typingUsers = emptySet())
        connectingJob = viewModelScope.launch {
            val created = AtomicReference<RealtimeConnection?>(null)
            try {
                val opened = withContext(Dispatchers.IO) {
                    client.connectRealtime(signedIn.id) { event ->
                        viewModelScope.launch {
                            if (foreground && socketEpoch == epoch && state.identity?.id == signedIn.id) {
                                handleRealtime(event)
                            }
                        }
                    }.also { created.set(it) }
                }
                if (!foreground || socketEpoch != epoch || state.identity?.id != signedIn.id) {
                    opened.close()
                    return@launch
                }
                connection = opened
                if (opened.isConnected()) handleRealtime(RealtimeEvent.Connected)
            } catch (cancelled: CancellationException) {
                created.get()?.close()
                throw cancelled
            } catch (failure: ApiFailure) {
                if (socketEpoch != epoch || state.identity?.id != signedIn.id) return@launch
                if (failure.code == "SESSION_STORAGE_FAILED" || failure.status in setOf(401, 403)) {
                    stopRealtime()
                    state = if (failure.code == "SESSION_STORAGE_FAILED")
                        ChatUi(restoreLocked = true, notice = "Protected sign-in storage is unavailable. Try again or forget the saved sign-in.")
                    else ChatUi(notice = "Your session ended. Sign in again.")
                } else scheduleReconnect()
            } catch (_: Exception) {
                if (socketEpoch == epoch && state.identity?.id == signedIn.id) scheduleReconnect()
            } finally {
                if (socketEpoch == epoch) connectingJob = null
            }
        }
    }

    private fun scheduleReconnect() {
        if (!foreground || state.identity == null) return
        stopTyping()
        socketEpoch++
        connectingJob = null
        connection?.close()
        connection = null
        lastDeliveredRoom = null
        lastDeliveredId = null
        state = state.copy(realtimeStatus = RealtimeStatus.RECONNECTING, joinedRoomId = null, typingUsers = emptySet())
        reconnectJob?.cancel()
        val wait = reconnectDelay
        reconnectDelay = (reconnectDelay * 2).coerceAtMost(30_000L)
        reconnectJob = viewModelScope.launch {
            delay(wait)
            reconnectJob = null
            beginRealtime()
        }
    }

    private fun handleRealtime(event: RealtimeEvent) {
        when (event) {
            RealtimeEvent.Connected -> {
                reconnectDelay = 1_000L
                state = state.copy(realtimeStatus = RealtimeStatus.CONNECTED)
                dirtyInbox = true
                needsQueueDrain = true
                state.room?.id?.let { connection?.join(it) }
                scheduleLiveRefresh()
            }
            RealtimeEvent.Disconnected, RealtimeEvent.ConnectionFailed -> scheduleReconnect()
            is RealtimeEvent.RoomJoined -> if (state.room?.id == event.roomId) {
                state = state.copy(joinedRoomId = event.roomId, typingUsers = emptySet())
                dirtyRoom = event.roomId
                scheduleLiveRefresh()
            }
            is RealtimeEvent.RoomRejected -> if (state.room?.id == event.roomId) {
                pendingPicker = null
                pendingExport = null
                state = state.copy(joinedRoomId = null, typingUsers = emptySet(), room = null, searchState = null, mediaDraft = null, imagePreview = null, reactionUncertain = emptySet(),
                    messages = emptyList(), olderCursor = null, unreadCount = null, replyTarget = null,
                    composer = "", notice = "Could not rejoin this conversation. Refresh chats to check access.")
                dirtyInbox = true
                scheduleLiveRefresh()
            }
            is RealtimeEvent.AccessRevoked -> {
                if (state.room?.id == event.roomId) {
                    pendingPicker = null
                    pendingExport = null
                    state = state.copy(room = null, searchState = null, mediaDraft = null, imagePreview = null, reactionUncertain = emptySet(), joinedRoomId = null, typingUsers = emptySet(),
                        messages = emptyList(), olderCursor = null, unreadCount = null, replyTarget = null,
                        composer = "", notice = "Access to this conversation was revoked.")
                    dirtyRoom = null
                    stopTyping()
                }
                dirtyInbox = true
                scheduleLiveRefresh()
            }
            is RealtimeEvent.RoomChanged -> {
                if (state.room?.id == event.roomId) {
                    dirtyRoom = event.roomId
                    state.searchState?.let { search ->
                        state = state.copy(searchState = search.invalidate())
                    }
                } else dirtyInbox = true
                scheduleLiveRefresh()
            }
            is RealtimeEvent.Typing -> if (state.joinedRoomId == event.roomId && state.identity?.id != event.userId) {
                state = state.copy(typingUsers = if (event.active) state.typingUsers + event.userId
                    else state.typingUsers - event.userId)
            }
        }
    }

    private fun scheduleLiveRefresh() {
        if (!foreground || state.identity == null || state.busy || refreshJob?.isActive == true ||
            state.queueOpen || state.devicesOpen || state.savedOpen || state.directoryMode != null) return
        val room = state.room
        val shouldRefresh = needsQueueDrain || (if (room != null) dirtyRoom == room.id else dirtyInbox)
        if (!shouldRefresh) return
        refreshJob = viewModelScope.launch {
            delay(180)
            refreshJob = null
            if (!foreground || state.busy || state.identity == null || state.queueOpen || state.devicesOpen ||
                state.savedOpen || state.directoryMode != null) return@launch
            val current = state.room
            val drain = needsQueueDrain
            needsQueueDrain = false
            if (current != null && (dirtyRoom == current.id || drain)) {
                dirtyRoom = null
                work { client ->
                    if (drain) syncQueue(client)
                    if (state.room?.id == current.id) loadRoom(client, current, scrollToLatest = false)
                }
            } else if (current == null && (dirtyInbox || drain)) {
                dirtyInbox = false
                work { client ->
                    if (drain) syncQueue(client)
                    loadInbox(client)
                }
            }
        }
    }

    private fun emitTyping(text: String) {
        val room = state.room ?: return
        if (!foreground || !room.canPost || state.joinedRoomId != room.id) return
        if (text.isBlank()) { stopTyping(); return }
        val now = SystemClock.elapsedRealtime()
        if (typingRoom != room.id || now - lastTypingAt >= 1_800L) {
            connection?.typing(room.id, true)
            typingRoom = room.id
            lastTypingAt = now
        }
        typingJob?.cancel()
        typingJob = viewModelScope.launch {
            delay(1_500)
            typingJob = null
            stopTyping()
        }
    }

    private fun stopTyping() {
        typingJob?.cancel()
        typingJob = null
        typingRoom?.let { connection?.typing(it, false) }
        typingRoom = null
        lastTypingAt = 0L
    }

    override fun onCleared() {
        foreground = false
        stopRealtime()
        super.onCleared()
    }

    fun restoreSavedSession() {
        if (!state.restoreLocked || state.identity != null) return
        work { api ->
            val restored = try {
                withContext(Dispatchers.IO) { api.resumeSession() }
            } catch (failure: ApiFailure) {
                state = if (failure.status in setOf(401, 403) || failure.code == "INVALID_RESPONSE") {
                    ChatUi(busy = true, notice = "Your saved session ended. Sign in again.")
                } else {
                    state.copy(notice = if (failure.code == "SESSION_STORAGE_FAILED")
                        "Protected sign-in storage is unavailable. Try again or forget the saved sign-in."
                    else "Saved sign-in is locked until the server verifies it. Try again.")
                }
                return@work
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                state = state.copy(notice = "Saved sign-in is locked. Check your connection and try again.")
                return@work
            }
            if (restored == null) state = ChatUi(busy = true)
            else signedIn(api, restored)
        }
    }

    fun forgetSavedSession() {
        if (!state.restoreLocked || state.identity != null) return
        work { api ->
            withContext(Dispatchers.IO) { api.forgetSession() }
            state = ChatUi(busy = true, notice = "Saved sign-in removed from this device.")
        }
    }

    fun login(identifier: String, password: String) {
        if (state.identity != null || state.emailCodeMode || state.restoreLocked) return
        work { api ->
            val identity = withContext(Dispatchers.IO) { api.login(identifier, password) }
            signedIn(api, identity)
        }
    }

    fun openEmailCode() {
        if (state.identity != null || state.emailCodeMode || state.restoreLocked) return
        work { api ->
            val available = withContext(Dispatchers.IO) { api.authMethods().emailCode }
            state = if (available) state.copy(emailCodeMode = true)
                else state.copy(notice = "Email-code sign-in is unavailable. Use your password.")
        }
    }

    fun requestCode(email: String) {
        if (state.identity != null || !state.emailCodeMode || state.busy || state.restoreLocked) return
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
        if (state.identity != null || !state.emailCodeMode || state.restoreLocked || !EmailCodeInput.validCode(code)) return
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
        beginRealtime()
        syncQueue(api)
        loadInbox(api)
    }

    fun openDirectory(mode: NewConversationMode) {
        if (state.identity == null || state.busy || state.room != null || state.queueOpen || state.devicesOpen) return
        if (mode == NewConversationMode.GROUP && state.groupCreateUncertain) {
            state = state.copy(notice = "Group creation was not confirmed. Refresh chats and check your conversations first.")
            return
        }
        state = state.copy(directoryMode = mode, directoryQuery = "", directoryResults = null,
            selectedPeople = emptyList(), groupName = "", groupDescription = "", notice = null)
    }

    fun closeDirectory() {
        if (state.busy) return
        state = state.copy(directoryMode = null, directoryQuery = "", directoryResults = null,
            selectedPeople = emptyList(), groupName = "", groupDescription = "", notice = null)
        refresh()
    }

    fun editDirectoryQuery(value: String) {
        if (!state.busy && state.directoryMode != null) {
            state = state.copy(directoryQuery = value.take(200), directoryResults = null, notice = null)
        }
    }

    fun searchPeople() {
        val accountId = state.identity?.id ?: return
        val query = state.directoryQuery.trim()
        if (state.directoryMode == null || query.length < 2) return
        work { api ->
            state = state.copy(directoryResults = null)
            val hits = withContext(Dispatchers.IO) { api.searchUsers(accountId, query) }
            if (state.identity?.id == accountId && state.directoryMode != null && state.directoryQuery.trim() == query) {
                state = state.copy(directoryResults = PeopleSelection.results(accountId, hits))
            }
        }
    }

    fun editGroupName(value: String) {
        if (!state.busy && state.directoryMode == NewConversationMode.GROUP && !state.groupCreateUncertain)
            state = state.copy(groupName = value.take(100))
    }

    fun editGroupDescription(value: String) {
        if (!state.busy && state.directoryMode == NewConversationMode.GROUP && !state.groupCreateUncertain)
            state = state.copy(groupDescription = value.take(500))
    }

    fun toggleGroupMember(id: String) {
        val accountId = state.identity?.id ?: return
        if (state.busy || state.directoryMode != NewConversationMode.GROUP || state.groupCreateUncertain) return
        val person = state.selectedPeople.firstOrNull { it.id == id }
            ?: state.directoryResults?.firstOrNull { it.id == id } ?: return
        state = state.copy(selectedPeople = PeopleSelection.toggle(accountId, state.selectedPeople, person))
    }

    fun startDirect(personId: String) {
        val accountId = state.identity?.id ?: return
        if (state.directoryMode != NewConversationMode.DIRECT ||
            state.directoryResults?.any { it.id == personId && it.id != accountId } != true) return
        work { api ->
            val result = try {
                withContext(Dispatchers.IO) { api.openDirect(accountId, personId) }
            } catch (failure: ApiFailure) {
                if (failure.code == "DIRECT_MESSAGE_RESTRICTED") {
                    state = state.copy(notice = "This person does not accept new direct chats from you.")
                    return@work
                }
                throw failure
            }
            openCreatedRoom(api, result.chat)
        }
    }

    fun createGroup() {
        val accountId = state.identity?.id ?: return
        if (state.directoryMode != NewConversationMode.GROUP || state.groupCreateUncertain ||
            !PeopleSelection.validGroup(state.groupName, state.groupDescription, state.selectedPeople)) return
        val name = state.groupName.trim()
        val description = state.groupDescription.trim()
        val selected = state.selectedPeople.map(Identity::id)
        work { api ->
            val created = try {
                withContext(Dispatchers.IO) { api.createGroup(accountId, name, description, selected) }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: ApiFailure) {
                if (failure.status == 0 || failure.status in 200..299 || failure.status == 408 || failure.status >= 500) {
                    state = state.copy(groupCreateUncertain = true,
                        notice = "Group creation outcome is unknown. Return to chats and refresh before creating it again.")
                    return@work
                }
                throw failure
            } catch (_: Exception) {
                state = state.copy(groupCreateUncertain = true,
                    notice = "Group creation outcome is unknown. Return to chats and refresh before creating it again.")
                return@work
            }
            openCreatedRoom(api, Chat(created.id, created.name, created.announcementOnly))
        }
    }

    private suspend fun openCreatedRoom(api: VirexoApi, room: Chat) {
        state = state.copy(directoryMode = null, directoryResults = null, directoryQuery = "",
            selectedPeople = emptyList(), groupName = "", groupDescription = "",
            chats = listOf(room) + state.chats.filterNot { it.id == room.id },
            room = room, searchState = null, mediaDraft = null, imagePreview = null, reactionUncertain = emptySet(), messages = emptyList(), composer = "", replyTarget = null, olderCursor = null, unreadCount = null)
        loadRoom(api, room)
    }

    fun openConversationSearch() {
        val account = state.identity?.id ?: return
        val roomId = state.room?.id ?: return
        if (state.busy || state.queueOpen || state.mediaDraft != null || state.imagePreview != null) return
        state = state.copy(searchState = ConversationSearchState(account, roomId), notice = null)
    }

    fun closeConversationSearch() {
        if (state.busy) return
        state = state.copy(searchState = null, notice = null)
    }

    fun editConversationSearch(query: String) {
        if (state.busy) return
        state.searchState?.let { state = state.copy(searchState = it.edit(query)) }
    }

    fun submitConversationSearch() {
        val search = state.searchState?.submit() ?: return
        if (state.busy || !search.scoped(state.identity?.id, state.room?.id)) return
        state = state.copy(searchState = search)
        refreshConversationSearch()
    }

    fun refreshConversationSearch() {
        val search = state.searchState ?: return
        val query = search.submittedQuery ?: return
        if (!foreground || !search.scoped(state.identity?.id, state.room?.id)) return
        work { client ->
            val page = try {
                withContext(Dispatchers.IO) { client.searchMessages(search.accountId, query, search.roomId) }
            } catch (failure: Exception) {
                val current = state.searchState
                if (current?.scoped(state.identity?.id, state.room?.id) == true && current.submittedQuery == query && current.revision == search.revision) {
                    state = state.copy(searchState = current.invalidate())
                }
                throw failure
            }
            val current = state.searchState ?: return@work
            if (current.scoped(state.identity?.id, state.room?.id) && current.accountId == search.accountId &&
                current.roomId == search.roomId && current.submittedQuery == query && current.revision == search.revision) {
                state = state.copy(searchState = current.replace(page))
            }
        }
    }

    fun loadOlderSearchResults() {
        val current = state.searchState ?: return
        val query = current.submittedQuery ?: return
        val boundary = current.next ?: return
        if (!current.scoped(state.identity?.id, state.room?.id)) return
        work { client ->
            val page = withContext(Dispatchers.IO) { client.searchMessages(current.accountId, query, current.roomId, boundary) }
            if (state.searchState == current && current.scoped(state.identity?.id, state.room?.id)) {
                state = state.copy(searchState = current.append(page, boundary))
            }
        }
    }

    fun openSaved() {
        if (state.identity == null || state.room != null || state.busy || state.directoryMode != null ||
            state.devicesOpen || state.queueOpen) return
        state = state.copy(savedOpen = true, savedRows = null, savedCursor = null)
        refreshSaved()
    }

    fun closeSaved() {
        if (state.busy) return
        state = state.copy(savedOpen = false, savedRows = null, savedCursor = null, notice = null)
        refresh()
    }

    fun refreshSaved() {
        val account = state.identity?.id ?: return
        if (!state.savedOpen || !foreground) return
        work { client -> loadSaved(client, account) }
    }

    private suspend fun loadSaved(client: VirexoApi, account: String) {
        val page = try {
            withContext(Dispatchers.IO) { client.savedPage(account) }
        } catch (failure: Exception) {
            if (state.identity?.id == account && state.savedOpen) state = state.copy(savedRows = null, savedCursor = null)
            throw failure
        }
        if (state.identity?.id == account && state.savedOpen) {
            // Replace the current window instead of retaining deleted or inaccessible bookmarks.
            state = state.copy(savedRows = page.messages, savedCursor = page.next)
        }
    }

    fun loadOlderSaved() {
        val account = state.identity?.id ?: return
        val cursor = state.savedCursor ?: return
        if (!state.savedOpen) return
        work { client ->
            val page = withContext(Dispatchers.IO) { client.savedPage(account, cursor) }
            if (state.identity?.id == account && state.savedOpen && state.savedCursor == cursor) {
                val rows = state.savedRows.orEmpty()
                if (page.messages.any { next -> rows.any { it.id == next.id } }) {
                    loadSaved(client, account)
                } else state = state.copy(savedRows = rows + page.messages, savedCursor = page.next)
            }
        }
    }

    fun removeBookmark(messageId: String) {
        val account = state.identity?.id ?: return
        if (!state.savedOpen || state.savedRows?.none { it.id == messageId } != false) return
        work { client ->
            withContext(Dispatchers.IO) { client.removeSavedMessage(account, messageId) }
            loadSaved(client, account)
        }
    }

    fun openSavedConversation(messageId: String) {
        val account = state.identity?.id ?: return
        val saved = state.savedRows?.firstOrNull { it.id == messageId } ?: return
        if (!state.savedOpen) return
        work { client ->
            val room = withContext(Dispatchers.IO) { client.conversationDetails(account, saved.conversationId) }
            if (state.savedOpen && state.identity?.id == account) {
                state = state.copy(savedOpen = false, savedRows = null, savedCursor = null,
                    room = room, messages = emptyList(), composer = "", replyTarget = null,
                    olderCursor = null, unreadCount = null, reactionUncertain = emptySet())
                loadRoom(client, room)
            }
        }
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
        if (state.queueOpen) return@work
        val room = state.room
        if (room == null) loadInbox(api) else loadRoom(api, room)
    }

    fun open(room: Chat) = work { api ->
        state = state.copy(room = room, searchState = null, mediaDraft = null, imagePreview = null, reactionUncertain = emptySet(), messages = emptyList(), composer = "", replyTarget = null, olderCursor = null, unreadCount = null)
        loadRoom(api, room)
    }

    fun backToInbox() {
        if (state.busy) return
        if (state.mediaDraft != null) {
            state = state.copy(notice = "Send or remove the selected attachment before leaving this chat.")
            return
        }
        pendingPicker = null
        pendingExport = null
        stopTyping()
        state.room?.id?.let { connection?.leave(it) }
        dirtyRoom = null
        lastDeliveredRoom = null
        lastDeliveredId = null
        state = state.copy(joinedRoomId = null, typingUsers = emptySet(), room = null, searchState = null, mediaDraft = null, imagePreview = null, reactionUncertain = emptySet(), messages = emptyList(), composer = "", replyTarget = null, olderCursor = null, unreadCount = null, notice = null)
        refresh()
    }

    fun editComposer(text: String) {
        if (!state.busy && state.mediaDraft?.attempt == null) {
            state = state.copy(composer = text.take(2000))
            emitTyping(state.composer)
        }
    }

    fun chooseReply(messageId: String) {
        if (state.busy || state.mediaDraft != null || state.room == null || state.room?.canPost != true) return
        val message = state.messages.firstOrNull { it.id == messageId && !it.deleted } ?: return
        state = state.copy(replyTarget = message)
    }

    fun cancelReply() {
        if (!state.busy) state = state.copy(replyTarget = null)
    }

    fun openQueue() {
        val accountId = state.identity?.id ?: return
        work {
            state = state.copy(queueOpen = true, queueItems = null)
            updateQueue(accountId)
        }
    }

    fun closeQueue() {
        if (state.busy) return
        state = state.copy(queueOpen = false, queueItems = null, notice = null)
        refresh()
    }

    fun retryQueued(sendKey: String) {
        val accountId = state.identity?.id ?: return
        if (!state.queueOpen || state.queueItems?.any { it.pending.sendKey == sendKey && it.pending.accountId == accountId } != true) return
        work { api ->
            val changed = withContext(Dispatchers.IO) { store.retry(accountId, sendKey, System.currentTimeMillis()) }
            if (changed) syncQueue(api)
            else {
                updateQueue(accountId)
                state = state.copy(notice = "This message is no longer queued.")
            }
        }
    }

    fun discardQueued(sendKey: String) {
        val accountId = state.identity?.id ?: return
        if (!state.queueOpen || state.queueItems?.any { it.pending.sendKey == sendKey && it.pending.accountId == accountId } != true) return
        work {
            val changed = withContext(Dispatchers.IO) { store.discard(accountId, sendKey) }
            updateQueue(accountId)
            state = state.copy(notice = if (changed) "Removed from this device's queue. A server copy, if any, was not deleted."
                else "This message is no longer queued.")
        }
    }

    fun previewAttachment(messageId: String, attachmentId: String) {
        val account = state.identity?.id ?: return
        val roomId = state.room?.id ?: return
        val message = state.messages.firstOrNull { it.id == messageId && !it.deleted } ?: return
        val attachment = message.privateAttachments.singleOrNull { it.id == attachmentId && it.type == "image" } ?: return
        val target = AttachmentTarget(account, roomId, messageId, attachment)
        work { client ->
            val bitmap = try {
                withContext(Dispatchers.IO) {
                    val content = client.readPrivateAttachment(account, attachment)
                    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                    BitmapFactory.decodeByteArray(content.bytes, 0, content.bytes.size, bounds)
                    val sample = ImagePreviewPolicy.sampleSize(bounds.outWidth, bounds.outHeight)
                    val options = BitmapFactory.Options().apply { inSampleSize = sample }
                    val decoded = BitmapFactory.decodeByteArray(content.bytes, 0, content.bytes.size, options)
                        ?: throw IllegalArgumentException("Cannot preview this image.")
                    if (decoded.width > 1600 || decoded.height > 1600) {
                        decoded.recycle()
                        throw IllegalArgumentException("Image preview is too large.")
                    }
                    decoded
                }
            } catch (failure: IllegalArgumentException) {
                state = state.copy(notice = failure.message ?: "Cannot preview this image.")
                return@work
            }
            if (target.matches(state.identity?.id, state.room?.id, state.messages)) {
                state = state.copy(imagePreview = AttachmentImagePreview(target, bitmap))
            } else bitmap.recycle()
        }
    }

    fun closeImagePreview() {
        // Compose may still be rendering the old bitmap; do not recycle it manually here.
        state = state.copy(imagePreview = null)
    }

    fun beginAttachmentExport(messageId: String, attachmentId: String): String? {
        val account = state.identity?.id ?: return null
        val roomId = state.room?.id ?: return null
        if (state.busy || pendingExport != null || pendingPicker != null) return null
        val message = state.messages.firstOrNull { it.id == messageId && !it.deleted } ?: return null
        val attachment = message.privateAttachments.singleOrNull { it.id == attachmentId } ?: return null
        val target = AttachmentTarget(account, roomId, messageId, attachment)
        pendingExport = target
        return target.suggestedFilename()
    }

    fun exportAttachment(uri: Uri?) {
        val target = pendingExport
        pendingExport = null
        if (uri == null || target == null || uri.scheme != "content") return
        if (!target.matches(state.identity?.id, state.room?.id, state.messages) || state.busy) {
            state = state.copy(notice = "The conversation changed. Select the attachment again.")
            return
        }
        work { client ->
            val content = withContext(Dispatchers.IO) {
                // Downloads are authenticated and server membership checked, including deleted-message access.
                client.readPrivateAttachment(target.accountId, target.attachment)
            }
            if (!target.matches(state.identity?.id, state.room?.id, state.messages)) return@work
            try {
                withContext(Dispatchers.IO) {
                    val resolver = getApplication<Application>().contentResolver
                    resolver.openOutputStream(uri, "w")?.use { output -> output.write(content.bytes) }
                        ?: throw java.io.IOException("Unable to open destination.")
                }
                if (target.matches(state.identity?.id, state.room?.id, state.messages)) {
                    state = state.copy(notice = "File copy saved to your selected location.")
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                state = state.copy(notice = "Could not save the file. The selected location may contain a partial copy.")
            }
        }
    }

    fun beginMediaPicker(): Boolean {
        val account = state.identity?.id ?: return false
        val room = state.room?.takeIf { it.canPost } ?: return false
        if (state.busy || state.mediaDraft != null || state.replyTarget != null || pendingPicker != null || pendingExport != null) return false
        pendingPicker = account to room.id
        return true
    }

    fun selectMedia(uri: Uri?) {
        val scope = pendingPicker
        pendingPicker = null
        if (uri == null || scope == null) return
        val (account, roomId) = scope
        if (state.identity?.id != account || state.room?.id != roomId || state.room?.canPost != true) return
        if (state.busy || state.mediaDraft != null || state.replyTarget != null) {
            state = state.copy(notice = "The chat changed while choosing a file. Choose it again.")
            return
        }
        if (uri.scheme != "content") {
            state = state.copy(notice = "Choose a file from the Android document picker.")
            return
        }
        work { client ->
            val draft = try {
                withContext(Dispatchers.IO) {
                    val resolver = getApplication<Application>().contentResolver
                    val mime = resolver.getType(uri) ?: throw IllegalArgumentException("Unsupported file type.")
                    var displayName: String? = null
                    var size: Long? = null
                    resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { cursor ->
                        if (cursor.moveToFirst()) {
                            val nameColumn = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                            if (nameColumn >= 0 && !cursor.isNull(nameColumn)) displayName = cursor.getString(nameColumn)
                            val sizeColumn = cursor.getColumnIndex(OpenableColumns.SIZE)
                            if (sizeColumn >= 0 && !cursor.isNull(sizeColumn)) size = cursor.getLong(sizeColumn).takeIf { it >= 0 }
                        }
                    }
                    val filename = MediaSelection.filename(displayName, mime)
                    val bytes = MediaSelection.read(resolver.openInputStream(uri)
                        ?: throw IllegalArgumentException("Could not read the selected file."), size)
                    client.uploadPrivateDraft(account, roomId, filename, mime, bytes)
                }
            } catch (failure: IllegalArgumentException) {
                state = state.copy(notice = failure.message ?: "Cannot attach this file.")
                return@work
            }
            if (state.identity?.id == account && state.room?.id == roomId && state.room?.canPost == true) {
                state = state.copy(mediaDraft = MediaDraftState(draft), notice = "Attachment ready. Send when you are ready.")
            } else {
                // Do not expose a late upload in a different account/chat. Server cleanup also expires drafts.
                withContext(Dispatchers.IO) {
                    try { client.discardPrivateDraft(draft) } catch (cancelled: CancellationException) { throw cancelled }
                    catch (_: Exception) { }
                }
            }
        }
    }

    fun removeMedia() {
        val selected = state.mediaDraft ?: return
        if (!selected.matches(state.identity?.id, state.room?.id) || state.busy) return
        if (selected.attempt != null) {
            // An ambiguous send may already be committed. Never claim this removes a sent message.
            state = state.copy(mediaDraft = null, composer = "", notice = "Local retry discarded. Refresh messages to check whether it was sent.")
            return
        }
        work { client ->
            withContext(Dispatchers.IO) { client.discardPrivateDraft(selected.draft) }
            if (state.mediaDraft == selected) state = state.copy(mediaDraft = null)
        }
    }

    private fun sendMedia(room: Chat, account: Identity, selected: MediaDraftState) {
        if (!selected.matches(account.id, room.id) || state.busy || state.replyTarget != null) return
        val prepared = selected.prepare(state.composer)
        val attempt = checkNotNull(prepared.attempt)
        work { client ->
            if (!selected.matches(state.identity?.id, state.room?.id) || state.mediaDraft != selected || state.room?.canPost != true) return@work
            // Preserve the exact claim ticket, caption and idempotency key before the write.
            state = state.copy(mediaDraft = prepared)
            try {
                withContext(Dispatchers.IO) {
                    client.sendPrivateMessage(account.id, room.id, attempt.caption, attempt.key, listOf(prepared.draft))
                }
            } catch (failure: ApiFailure) {
                if (failure.status !in setOf(403, 404, 409, 410)) throw failure
                // A missing/expired claim is distinct from losing room access. Revalidate before retaining details.
                try {
                    loadRoom(client, room, scrollToLatest = false)
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (check: Exception) {
                    state = state.copy(room = null, searchState = null, mediaDraft = null, imagePreview = null, reactionUncertain = emptySet(), messages = emptyList(),
                        olderCursor = null, unreadCount = null, replyTarget = null, composer = "")
                    throw check
                }
                if (state.mediaDraft == prepared) state = state.copy(
                    notice = "Attachment send was not confirmed. Check the conversation before retrying or forgetting it.")
                return@work
            }
            if (state.identity?.id == account.id && state.room?.id == room.id && state.mediaDraft == prepared) {
                stopTyping()
                state = state.copy(mediaDraft = null, composer = "")
                loadRoom(client, room)
            }
        }
    }

    fun send() {
        val room = state.room ?: return
        if (!room.canPost) return
        val account = state.identity ?: return
        state.mediaDraft?.let { sendMedia(room, account, it); return }
        val text = state.composer.trim().takeIf(String::isNotEmpty) ?: return
        val target = state.replyTarget
        if (target?.deleted == true) return
        work { api ->
            withContext(Dispatchers.IO) {
                store.enqueue(PendingText.create(account.id, room.id, text, System.currentTimeMillis(), replyToId = target?.id))
            }
            stopTyping()
            state = state.copy(composer = "", replyTarget = null)
            syncQueue(api)
            loadRoom(api, room)
        }
    }

    fun logout() = work { api ->
        pendingPicker = null
        pendingExport = null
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
        val result = withContext(Dispatchers.IO) { TextOutbox(store, api::sendQueuedText).drain(accountId) }
        if (result.signInRequired) throw ApiFailure(401, "UNAUTHENTICATED")
        updateQueue(accountId)
        if (result.needsReview > 0) {
            state = state.copy(notice = "A queued message needs review. Open the queue to retry the same message or remove it locally.")
        }
    }

    private suspend fun updateQueue(accountId: String) {
        val showing = state.queueOpen
        val (count, items) = withContext(Dispatchers.IO) {
            store.count(accountId) to if (showing) store.snapshot(accountId) else null
        }
        if (state.identity?.id == accountId) state = state.copy(queuedCount = count, queueItems = items)
    }

    private suspend fun loadInbox(api: VirexoApi) {
        val accountId = state.identity?.id ?: return
        val chats = withContext(Dispatchers.IO) { api.conversations() }
        if (state.identity?.id == accountId) state = state.copy(chats = chats, groupCreateUncertain = false)
    }

    fun loadOlder() {
        val room = state.room ?: return
        val accountId = state.identity?.id ?: return
        val boundary = state.olderCursor ?: return
        if (state.queueOpen || state.devicesOpen) return
        work { api ->
            val page = withContext(Dispatchers.IO) {
                api.messagePage(room.id, olderThan = boundary, expectedAccountId = accountId)
            }
            if (state.room?.id == room.id && state.olderCursor == boundary && state.identity?.id == accountId) {
                state = state.copy(messages = HistoryWindow.prepend(state.messages, boundary, page),
                    olderCursor = page.next, unreadCount = page.unreadCount ?: state.unreadCount)
            }
        }
    }

    fun markRoomRead() {
        val room = state.room ?: return
        val accountId = state.identity?.id ?: return
        if (state.queueOpen || state.devicesOpen || (state.unreadCount ?: 0) == 0) return
        work { api ->
            val receipt = withContext(Dispatchers.IO) { api.markRead(accountId, room.id) }
            if (state.room?.id == room.id && state.identity?.id == accountId) {
                state = state.copy(unreadCount = receipt.unreadCount)
            }
        }
    }

    fun setMessagePin(messageId: String) {
        val account = state.identity?.id ?: return
        val room = state.room ?: return
        val message = state.messages.firstOrNull { it.id == messageId } ?: return
        if (!MessageActionPolicy.canSetPin(account, room, message)) return
        mutateMessage(room, account) { client -> client.setPinned(account, messageId, !message.pinned) }
    }

    fun reactToMessage(messageId: String, emoji: String) {
        val account = state.identity?.id ?: return
        val room = state.room ?: return
        if (emoji !in MessageActionPolicy.reactions || messageId in state.reactionUncertain ||
            state.messages.none { it.id == messageId && !it.deleted }) return
        work { client ->
            if (state.identity?.id != account || state.room?.id != room.id ||
                state.messages.none { it.id == messageId && !it.deleted }) return@work
            // Toggle is deliberately not retried automatically. An uncertain reply may already have changed the server.
            state = state.copy(reactionUncertain = state.reactionUncertain + messageId)
            val result = withContext(Dispatchers.IO) { client.toggleReaction(account, messageId, emoji) }
            if (state.identity?.id == account && state.room?.id == room.id) {
                val messages = state.messages.map { if (it.id == messageId) result.message else it }
                state = state.copy(messages = messages, reactionUncertain = state.reactionUncertain - messageId,
                    imagePreview = state.imagePreview?.takeIf { it.target.matches(account, room.id, messages) })
            }
        }
    }

    fun saveMessage(messageId: String) {
        val account = state.identity?.id ?: return
        val roomId = state.room?.id ?: return
        if (state.messages.none { it.id == messageId && !it.deleted }) return
        work { client ->
            withContext(Dispatchers.IO) { client.saveMessage(account, messageId) }
            if (state.identity?.id == account && state.room?.id == roomId) {
                state = state.copy(notice = "Message saved.")
            }
        }
    }

    fun editMessage(messageId: String, text: String) {
        val accountId = state.identity?.id ?: return
        val room = state.room ?: return
        val original = state.messages.firstOrNull { it.id == messageId && it.senderId == accountId && !it.deleted } ?: return
        val content = text.trim().takeIf { it.isNotEmpty() && it.length <= 2000 && it != original.content } ?: return
        mutateMessage(room, accountId) { api -> api.editText(accountId, messageId, content) }
    }

    fun deleteMessage(messageId: String) {
        val accountId = state.identity?.id ?: return
        val room = state.room ?: return
        if (state.messages.none { it.id == messageId && it.senderId == accountId && !it.deleted }) return
        mutateMessage(room, accountId) { api -> api.deleteForEveryone(accountId, messageId) }
    }

    private fun mutateMessage(room: Chat, accountId: String, mutation: (VirexoApi) -> ChatMessage) {
        if (state.queueOpen || state.devicesOpen) return
        work { api ->
            val updated = try {
                withContext(Dispatchers.IO) { mutation(api) }
            } catch (failure: ApiFailure) {
                if (failure.status !in setOf(403, 404)) throw failure
                // Distinguish a denied message operation from revoked conversation access.
                try {
                    loadRoom(api, room)
                } catch (check: Exception) {
                    // Do not retain private room content when an access denial cannot be revalidated.
                    state = state.copy(room = null, searchState = null, mediaDraft = null, imagePreview = null, reactionUncertain = emptySet(), messages = emptyList(), olderCursor = null,
                        unreadCount = null, replyTarget = null, composer = "")
                    throw check
                }
                state = state.copy(notice = "This message action was not allowed. Messages refreshed.")
                return@work
            }
            if (state.identity?.id == accountId && state.room?.id == room.id) {
                val updatedMessages = state.messages.map { if (it.id == updated.id) updated else it }
                state = state.copy(messages = updatedMessages,
                    imagePreview = state.imagePreview?.takeIf { it.target.matches(accountId, room.id, updatedMessages) },
                    replyTarget = if (state.replyTarget?.id == updated.id) updated else state.replyTarget)
            }
        }
    }

    private suspend fun loadRoom(api: VirexoApi, room: Chat, scrollToLatest: Boolean = true) {
        val accountId = state.identity?.id ?: return
        val (details, page) = withContext(Dispatchers.IO) {
            api.conversationDetails(accountId, room.id) to api.messagePage(room.id, expectedAccountId = accountId)
        }
        if (state.identity?.id != accountId || state.room?.id != room.id) return
        val target = state.replyTarget
        val updatedTarget = target?.let { selected -> page.messages.firstOrNull { it.id == selected.id } }
        // Drop earlier cached pages (including old reply previews) on fresh authorization.
        state = state.copy(room = details, messages = page.messages, replyTarget = updatedTarget,
            reactionUncertain = emptySet(),
            mediaDraft = state.mediaDraft?.takeIf { details.canPost && it.matches(accountId, room.id) },
            imagePreview = state.imagePreview?.takeIf { it.target.matches(accountId, room.id, page.messages) },
            olderCursor = page.next, unreadCount = page.unreadCount,
            latestRevision = state.latestRevision + if (scrollToLatest) 1 else 0,
            notice = if (target != null && updatedTarget == null)
                "Reply target is no longer loaded. Your text is retained; select the target again."
            else state.notice)
        if (foreground) {
            if (state.joinedRoomId != room.id) connection?.join(room.id)
            else page.messages.lastOrNull { it.senderId != accountId && !it.deleted }?.let {
                if (lastDeliveredRoom != room.id || lastDeliveredId != it.id) {
                    connection?.delivered(room.id, it.id)
                    lastDeliveredRoom = room.id
                    lastDeliveredId = it.id
                }
            }
        }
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
                val copy = when {
                    failure.code == "SESSION_STORAGE_FAILED" -> {
                        emailAttempt = null
                        ChatUi(restoreLocked = true, notice = "Protected sign-in storage is unavailable. Try again or forget the saved sign-in.")
                    }
                    else -> when (failure.status) {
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
                        savedRows = null, savedCursor = null,
                        room = null, searchState = null, mediaDraft = null, imagePreview = null, reactionUncertain = emptySet(), messages = emptyList(), composer = "", replyTarget = null, olderCursor = null, unreadCount = null,
                        notice = "This action or conversation is not available. Refresh the inbox.",
                    )
                    429 -> state.copy(notice = "Too many attempts. Wait before trying again.")
                    503 -> state.copy(notice = if (state.emailCodeMode) "Email-code sign-in is unavailable. Use your password or retry later."
                        else "The service is temporarily unavailable. Try again.")
                    else -> state.copy(notice = "The server rejected the request. Try again.")
                    }
                }
                state = copy
            } catch (_: Exception) {
                state = state.copy(notice = "Could not contact the server. Check your connection and retry.",
                    searchState = state.searchState?.invalidate(),
                    savedRows = if (state.savedOpen) null else state.savedRows,
                    savedCursor = if (state.savedOpen) null else state.savedCursor)
            } finally {
                state = state.copy(busy = false)
                if (state.identity == null) { pendingPicker = null; pendingExport = null; stopRealtime() }
                else if (foreground) {
                    beginRealtime()
                    scheduleLiveRefresh()
                }
            }
        }
    }
}
