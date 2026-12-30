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
import com.virexo.transport.AccountAccessInput
import com.virexo.transport.Chat
import com.virexo.transport.ChatMessage
import com.virexo.transport.Identity
import com.virexo.transport.HistoryCursor
import com.virexo.transport.SavedMessage
import com.virexo.transport.SavedCursor
import com.virexo.transport.CommunitySummary
import com.virexo.transport.EmailCodeRequest
import com.virexo.transport.GoogleAndroidChallenge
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
import com.virexo.transport.SyncedDraft
import com.virexo.transport.GroupPushMode
import com.virexo.transport.OwnProfile
import com.virexo.transport.PrivacyChange
import com.virexo.transport.CallHistoryEntry
import com.virexo.transport.ReportTarget
import com.virexo.transport.ReportReason
import com.virexo.transport.OwnReport
import com.virexo.transport.PrivateDraft
import com.virexo.transport.MediaUploadControl
import com.virexo.transport.UploadCancelled

internal enum class RealtimeStatus { OFFLINE, CONNECTING, CONNECTED, RECONNECTING }

internal data class AttachmentImagePreview(val target: AttachmentTarget, val bitmap: Bitmap)

internal data class ChatUi(
    val identity: Identity? = null,
    val chats: List<Chat> = emptyList(),
    val cachedInbox: Boolean = false,
    val cachedHistory: Boolean = false,
    val cachedAt: Long? = null,
    val cacheSettingsOpen: Boolean = false,
    val profileOpen: Boolean = false,
    val accountClosureAvailable: Boolean = false,
    val accountClosureUncertain: Boolean = false,
    val callHistoryOpen: Boolean = false,
    val forwardText: ForwardTextState? = null,
    val reportDraft: ReportDraft? = null,
    val ownReports: List<OwnReport>? = null,
    val ownReportsNext: String? = null,
    val callHistoryRows: List<CallHistoryEntry>? = null,
    val callHistoryNext: String? = null,
    val ownProfile: OwnProfile? = null,
    val cacheEnabled: Boolean = false,
    val room: Chat? = null,
    val messages: List<ChatMessage> = emptyList(),
    val busy: Boolean = false,
    val notice: String? = null,
    val queuedCount: Int = 0,
    val composer: String = "",
    val syncedDraft: SyncedDraft? = null,
    val draftSyncNotice: String? = null,
    val accountAccessMode: AccountAccessMode? = null,
    val emailCodeMode: Boolean = false,
    val codeEmail: String? = null,
    val resendDeadline: Long = 0L,
    val devicesOpen: Boolean = false,
    val devices: List<LoginSession>? = null,
    val restoreLocked: Boolean = false,
    val googleAvailable: Boolean = false,
    val googleCapabilitiesChecked: Boolean = false,
    val googleAttempt: GoogleAndroidChallenge? = null,
    val googleSettingsOpen: Boolean = false,
    val pushSettingsOpen: Boolean = false,
    val pushServerRegistered: Boolean? = null,
    val pushConsent: PushConsent? = null,
    val groupPushMode: GroupPushMode? = null,
    val incomingCallPush: Boolean? = null,
    val googleLinked: Boolean? = null,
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
    val mediaRetryUnavailable: Boolean = false,
    val rawRetry: RawUploadInfo? = null,
    val rawRetryUnavailable: Boolean = false,
    val mediaUploading: Boolean = false,
    val voiceRecording: Boolean = false,
    val voiceRecordingSeconds: Int = 0,
    val mediaUploadProgress: Int? = null,
    val mediaUploadCancelling: Boolean = false,
    val imagePreview: AttachmentImagePreview? = null,
    val reactionUncertain: Set<String> = emptySet(),
    val savedOpen: Boolean = false,
    val savedRows: List<SavedMessage>? = null,
    val savedCursor: SavedCursor? = null,
    val searchState: ConversationSearchState? = null,
    val galleryState: SharedMediaWindow? = null,
    val muteState: ConversationMuteState? = null,
    val directContactState: DirectContactState? = null,
    val blockedContactWindow: BlockedContactWindow? = null,
    val groupState: GroupManagementState? = null,
    val threadState: ThreadWindow? = null,
    val pollState: PollWindow? = null,
    val communityState: CommunityDirectoryState? = null,
)
/** One process, one transport and protected vault. Activity recreation must not race refreshes. */
internal object AppSessionClient {
    private var client: VirexoApi? = null
    private var outbox: RoomTextOutbox? = null
    private var mediaReceiptStore: PendingMediaReceipts? = null
    private var rawUploadStore: PendingRawUploads? = null

    @Synchronized
    fun mediaReceipts(application: Application): PendingMediaReceipts =
        mediaReceiptStore ?: PendingMediaReceipts(application).also { mediaReceiptStore = it }

    @Synchronized
    fun rawUploads(application: Application): PendingRawUploads =
        rawUploadStore ?: PendingRawUploads(application).also { rawUploadStore = it }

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
    private val historyCache = NativeHistoryCache(application)
    private val mediaReceipts = AppSessionClient.mediaReceipts(application)
    private val rawUploads = AppSessionClient.rawUploads(application)
    private val cameraStore = CameraCaptureStore(application).also { it.clearStale() }
    private var pendingCamera: CameraCapture? = null
    private var emailAttempt: EmailCodeRequest? = null
    private var googleLinkPassword: String? = null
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
    private var activeUpload: MediaUploadControl? = null
    private var voiceControl: VoiceRecordingControl? = null
    var voiceDraft by mutableStateOf<VoiceDraft?>(null)
        private set
    private var pendingExport: AttachmentTarget? = null
    private var pendingGalleryExport: AttachmentTarget? = null
    var state by mutableStateOf(ChatUi(
        notice = if (api == null) "This build has no API origin." else null,
        restoreLocked = api != null,
    ))
        private set
    val calls = NativeCallController(application, viewModelScope, api, { state.identity?.id }, { connection })
    var playback by mutableStateOf<AttachmentPlayback?>(null)
        private set

    init {
        if (api != null) restoreSavedSession()
    }

    fun setForeground(visible: Boolean) {
        foreground = visible
        calls.foreground(visible)
        NativePush.foreground = visible
        if (visible) NativePush.clearDisplayed(getApplication<Application>())
        if (visible) {
            beginRealtime()
            if (state.pushSettingsOpen) refreshPushSettings()
            if (state.profileOpen && !state.accountClosureUncertain) refreshClosureCapability()
        } else {
            state = state.copy(groupPushMode = null, incomingCallPush = null, accountClosureAvailable = false)
            discardVoice()
            closePlayback()
            currentManagement()?.let { setManagement(it, it.clear()) }
            currentGroup()?.let { setGroup(it, it.clear()) }
            state = state.copy(threadState = state.threadState?.clear(), pollState = state.pollState?.clear())
            stopRealtime()
        }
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
        state = state.copy(realtimeStatus = RealtimeStatus.OFFLINE, joinedRoomId = null, typingUsers = emptySet(),
            galleryState = state.galleryState?.clear(), muteState = null, directContactState = null, blockedContactWindow = null)
    }

    private fun beginRealtime() {
        val signedIn = state.identity ?: return
        val client = api ?: return
        if (!foreground || state.accountClosureUncertain || connection != null || connectingJob?.isActive == true || reconnectJob?.isActive == true) return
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
                    if (failure.status == 401 && failure.code != "SESSION_STORAGE_FAILED") {
                        withContext(Dispatchers.IO) { runCatching { clearMediaRecovery(signedIn.id) } }
                    }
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
        state = state.copy(realtimeStatus = RealtimeStatus.RECONNECTING, joinedRoomId = null, typingUsers = emptySet(),
            galleryState = state.galleryState?.clear(), muteState = null, directContactState = null, blockedContactWindow = null)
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
                calls.refresh()
                dirtyInbox = true
                needsQueueDrain = true
                state.room?.id?.let { connection?.join(it) }
                scheduleLiveRefresh()
            }
            RealtimeEvent.Disconnected, RealtimeEvent.ConnectionFailed -> {
                calls.socketLost(); scheduleReconnect()
            }
            is RealtimeEvent.CallChanged -> calls.refresh()
            is RealtimeEvent.CallSignalReceived -> calls.onSignal(event.signal)
            is RealtimeEvent.RoomJoined -> if (state.room?.id == event.roomId) {
                state = state.copy(joinedRoomId = event.roomId, typingUsers = emptySet())
                dirtyRoom = event.roomId
                scheduleLiveRefresh()
            }
            is RealtimeEvent.RoomRejected -> if (state.room?.id == event.roomId) {
                activeUpload?.cancel()
                discardVoice()
                closePlayback()
                discardCameraCapture()
                pendingPicker = null
                pendingExport = null
                pendingGalleryExport = null
                state = state.copy(joinedRoomId = null, typingUsers = emptySet(), room = null, forwardText = null, reportDraft = null, syncedDraft = null, draftSyncNotice = null, cachedHistory = false, cachedAt = null, groupState = null, threadState = null, pollState = null, searchState = null, galleryState = null, muteState = null, directContactState = null, mediaDraft = null, mediaRetryUnavailable = false, rawRetry = null, rawRetryUnavailable = false, imagePreview = null, reactionUncertain = emptySet(),
                    messages = emptyList(), olderCursor = null, unreadCount = null, replyTarget = null,
                    composer = "", notice = "Could not rejoin this conversation. Refresh chats to check access.")
                dirtyInbox = true
                scheduleLiveRefresh()
            }
            is RealtimeEvent.AccessRevoked -> {
                state = state.copy(chats = state.chats.filterNot { it.id == event.roomId })
                state.identity?.id?.let { account ->
                    historyCache.blockRoom(account, event.roomId)
                    mediaReceipts.markRevoked(account, event.roomId)
                    rawUploads.markRevoked(account, event.roomId)
                    viewModelScope.launch(Dispatchers.IO) {
                        runCatching { historyCache.invalidateRoom(account, event.roomId) }
                        runCatching { mediaReceipts.removeRevoked(account, event.roomId) }
                        runCatching { rawUploads.removeRevoked(account, event.roomId) }
                    }
                }
                if (state.room?.id == event.roomId) {
                    activeUpload?.cancel()
                    discardVoice()
                    closePlayback()
                    discardCameraCapture()
                    pendingPicker = null
                    pendingExport = null
                    pendingGalleryExport = null
                    state = state.copy(room = null, forwardText = null, reportDraft = null, syncedDraft = null, draftSyncNotice = null, cachedHistory = false, cachedAt = null, groupState = null, threadState = null, pollState = null, searchState = null, galleryState = null, muteState = null, directContactState = null, mediaDraft = null, mediaRetryUnavailable = false, rawRetry = null, rawRetryUnavailable = false, imagePreview = null, reactionUncertain = emptySet(), joinedRoomId = null, typingUsers = emptySet(),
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
                    state.groupState?.let { state = state.copy(groupState = it.clear()) }
                    state.galleryState?.let { state = state.copy(galleryState = it.clear()) }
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
        if (!foreground || state.accountClosureUncertain || state.identity == null || state.busy || refreshJob?.isActive == true ||
            state.queueOpen || state.devicesOpen || state.savedOpen || state.communityState != null || state.directoryMode != null) return
        val room = state.room
        val shouldRefresh = needsQueueDrain || (if (room != null) dirtyRoom == room.id else dirtyInbox)
        if (!shouldRefresh) return
        refreshJob = viewModelScope.launch {
            delay(180)
            refreshJob = null
            if (!foreground || state.accountClosureUncertain || state.busy || state.identity == null || state.queueOpen || state.devicesOpen ||
                state.savedOpen || state.communityState != null || state.directoryMode != null) return@launch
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
        if (!foreground || state.cachedHistory || !room.canPost || state.joinedRoomId != room.id) return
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
        activeUpload?.cancel()
        discardVoice()
        closePlayback()
        discardCameraCapture()
        foreground = false
        calls.foreground(false)
        calls.reset()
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
                    val cleared = if (failure.status in setOf(401, 403)) withContext(Dispatchers.IO) {
                        runCatching { clearAllMediaRecovery() }.isSuccess
                    } else true
                    ChatUi(busy = true, notice = if (cleared) "Your saved session ended. Sign in again."
                        else "Your saved session ended. Protected attachment cleanup could not be confirmed.")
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
            if (restored == null) {
                val cleared = withContext(Dispatchers.IO) { runCatching { clearAllMediaRecovery() }.isSuccess }
                state = ChatUi(busy = true, notice = if (cleared) null else "Protected attachment cleanup could not be confirmed.")
            } else signedIn(api, restored)
        }
    }

    fun forgetSavedSession() {
        if (!state.restoreLocked || state.identity != null) return
        work { api ->
            NativePush.clearLocal(getApplication<Application>())
            OutboxWork.cancelAll(getApplication<Application>())
            withContext(Dispatchers.IO) {
                try { historyCache.clearAll() } finally { try { clearAllMediaRecovery() } finally { api.forgetSession() } }
            }
            state = ChatUi(busy = true, notice = "Saved sign-in removed from this device.")
        }
    }

    fun refreshGoogleAvailability() {
        if (state.restoreLocked || state.identity != null || state.busy || state.googleCapabilitiesChecked) return
        state = state.copy(googleCapabilitiesChecked = true)
        work { client ->
            val enabled = withContext(Dispatchers.IO) { client.authMethods().googleAndroid }
            if (state.identity == null && !state.restoreLocked) state = state.copy(googleAvailable = enabled)
        }
    }

    fun startGoogleLogin() {
        if (!state.googleAvailable || state.restoreLocked || state.identity != null ||
            state.emailCodeMode || state.googleAttempt != null || state.busy) return
        work { client ->
            val challenge = withContext(Dispatchers.IO) { client.beginGoogleAndroid() }
            state = state.copy(googleAttempt = challenge)
        }
    }

    fun cancelGoogleFlow(attempt: GoogleAndroidChallenge, message: String? = null) {
        if (state.googleAttempt !== attempt) return
        googleLinkPassword = null
        state = state.copy(googleAttempt = null, notice = message)
        viewModelScope.launch(Dispatchers.IO) { api?.cancelGoogleAndroid(attempt) }
    }

    fun finishGoogleFlow(attempt: GoogleAndroidChallenge, credential: String) {
        if (state.googleAttempt !== attempt || state.busy) return
        val password = googleLinkPassword
        googleLinkPassword = null
        state = state.copy(googleAttempt = null)
        work { client ->
            val account = state.identity?.id
            if (account == null) {
                val identity = withContext(Dispatchers.IO) { client.finishGoogleAndroidLogin(attempt, credential) }
                signedIn(client, identity)
            } else if (state.googleSettingsOpen && password != null) {
                try {
                    withContext(Dispatchers.IO) { client.finishGoogleAndroidLink(attempt, credential, password) }
                    state = state.copy(googleLinked = true, notice = "Google account linked.")
                } catch (failure: ApiFailure) {
                    // A rejected password or one-time proof is not an automatic Virexo sign-out.
                    if (withContext(Dispatchers.IO) { client.resumeSessionForAccount(account)?.id } != account) throw failure
                    state = state.copy(googleLinked = withContext(Dispatchers.IO) { client.googleLinked(account) },
                        notice = "Google linking was not confirmed. Check your password and start again.")
                }
            }
        }
    }

    fun openCallHistory() {
        if (state.identity == null || state.busy || state.room != null) return
        state = state.copy(callHistoryOpen = true, callHistoryRows = null, callHistoryNext = null)
        loadCallHistory()
    }

    fun loadCallHistory(older: Boolean = false) {
        val account = state.identity?.id ?: return
        if (!state.callHistoryOpen || state.busy) return
        val previous = if (older) state.callHistoryRows ?: return else emptyList()
        val cursor = if (older) state.callHistoryNext ?: return else null
        if (previous.size >= 100) return
        work { client ->
            try {
                val page = withContext(Dispatchers.IO) { client.callHistory(account, cursor) }
                if (state.identity?.id == account && state.callHistoryOpen) {
                    if (page.entries.any { item -> previous.any { it.id == item.id } }) {
                        state = state.copy(callHistoryNext = null, notice = "Call history changed. Refresh to review.")
                    } else {
                        val combined = previous + page.entries
                        state = state.copy(callHistoryRows = combined, callHistoryNext = page.next.takeIf { combined.size < 100 })
                    }
                }
            } catch (failure: ApiFailure) {
                if (failure.status == 404) {
                    state = state.copy(callHistoryRows = if (older) previous else null, callHistoryNext = null,
                        notice = if (older) "The older page is no longer available. Refresh history." else "Call history is unavailable on this server.")
                } else throw failure
            }
        }
    }

    fun closeCallHistory() {
        if (state.busy) return
        state = state.copy(callHistoryOpen = false, callHistoryRows = null, callHistoryNext = null, notice = null)
        refresh()
    }

    fun openCallConversation(roomId: String) {
        val account = state.identity?.id ?: return
        if (!state.callHistoryOpen || state.busy || state.callHistoryRows?.none { it.roomId == roomId } != false) return
        work { client ->
            val room = withContext(Dispatchers.IO) { client.conversationDetails(account, roomId) }
            if (state.identity?.id == account && state.callHistoryOpen) {
                state = state.copy(callHistoryOpen = false, callHistoryRows = null, callHistoryNext = null)
                openCreatedRoom(client, room)
            }
        }
    }

    fun openProfileSettings() {
        if (state.identity == null || state.room != null || state.busy) return
        state = state.copy(profileOpen = true, accountClosureAvailable = false, ownProfile = null, ownReports = null, ownReportsNext = null, blockedContactWindow = null)
        refreshOwnProfile()
    }

    fun refreshOwnProfile() {
        val id = state.identity?.id ?: return
        if (state.busy || !state.profileOpen) return
        val uncertain = state.accountClosureUncertain
        work { client ->
            val profile = try { withContext(Dispatchers.IO) { client.ownProfile(id) } }
            catch (failure: ApiFailure) {
                if (uncertain && failure.status in setOf(401, 403)) {
                    state = ChatUi(notice = "Your previous closure result was not confirmed and the account session is no longer accessible. Sign in to check if the account is still active.")
                    return@work
                }
                throw failure
            }
            if (state.identity?.id == id && state.profileOpen) {
                state = state.copy(identity = profile.identity, ownProfile = profile, accountClosureAvailable = false,
                    accountClosureUncertain = false, notice = if (uncertain) "Your account is still active. You can choose to close it again." else state.notice)
                if (uncertain) schedulePending(id)
                val enabled = withContext(Dispatchers.IO) { client.authMethods().accountClosure }
                if (state.identity?.id == id && state.profileOpen && foreground) state = state.copy(accountClosureAvailable = enabled)
            }
        }
    }

    private fun refreshClosureCapability() {
        val account = state.identity?.id ?: return
        if (state.busy || !state.profileOpen || !foreground) return
        work { client ->
            val enabled = withContext(Dispatchers.IO) { client.authMethods().accountClosure }
            if (state.identity?.id == account && state.profileOpen && foreground) state = state.copy(accountClosureAvailable = enabled)
        }
    }

    fun closeAccount(confirmation: String, password: String) {
        val account = state.identity?.id ?: return
        if (state.busy || !foreground || !state.profileOpen || !state.accountClosureAvailable ||
            state.accountClosureUncertain || state.ownProfile?.identity?.id != account ||
            confirmation != "CLOSE ACCOUNT" || password.isEmpty() || password.length > 128) return
        work { client ->
            // Prevent a device queue drain or reconnect during the irreversible request.
            stopRealtime()
            OutboxWork.cancel(getApplication<Application>(), account)
            val localCredentialCleanup = try {
                withContext(Dispatchers.IO) { client.closeOwnAccount(account, confirmation, password) }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: ApiFailure) {
                if (state.identity?.id == account) {
                    val explicitDenial = failure.code in setOf("ACCOUNT_CLOSURE_REAUTH_REQUIRED", "ACCOUNT_CLOSURE_OWNERSHIP", "ACCOUNT_CLOSURE_CONFIRMATION") || failure.status == 429
                    state = state.copy(accountClosureUncertain = !explicitDenial, notice = when (failure.code) {
                        "ACCOUNT_CLOSURE_REAUTH_REQUIRED" -> "Current password or active session could not be confirmed. Your account was not closed."
                        "ACCOUNT_CLOSURE_OWNERSHIP" -> "Resolve administrator, group or community ownership before closing the account."
                        "ACCOUNT_CLOSURE_CONFIRMATION" -> "Enter CLOSE ACCOUNT exactly and your current password."
                        else -> if (failure.status == 429) "Too many attempts. Wait before trying again."
                            else "Account closure was not confirmed. Refresh account settings before trying again."
                    })
                    if (explicitDenial) schedulePending(account)
                }
                return@work
            } catch (_: Exception) {
                if (state.identity?.id == account) state = state.copy(accountClosureUncertain = true,
                    notice = "Account closure was not confirmed. Refresh account settings to check whether the account is active. Do not retry blindly.")
                return@work
            }
            // 204 proves closure. Remove only this account's protected local data.
            if (state.identity?.id == null || state.identity?.id == account) {
                val deviceCleanup = runCatching {
                    discardVoice(); closePlayback(); discardCameraCapture(); pendingPicker = null; pendingExport = null; pendingGalleryExport = null
                    calls.reset(); stopRealtime()
                    NativePush.clearLocal(getApplication<Application>())
                    OutboxWork.cancel(getApplication<Application>(), account)
                }.isSuccess
                val cleared = withContext(Dispatchers.IO) {
                    runCatching {
                        try { historyCache.clear(account) }
                        finally { try { clearMediaRecovery(account) } finally { store.discardAccount(account) } }
                    }.isSuccess
                }
                state = ChatUi(notice = if (cleared && localCredentialCleanup && deviceCleanup)
                    "Account closed. Shared conversation history remains available to its other members."
                    else "Account closed. Protected data cleanup on this device was not fully confirmed.")
            }
        }
    }

    fun closeProfileSettings() {
        if (state.busy) return
        if (state.accountClosureUncertain) {
            state = state.copy(notice = "Check the account status before leaving settings.")
            return
        }
        state = state.copy(profileOpen = false, accountClosureAvailable = false, ownProfile = null, ownReports = null, ownReportsNext = null, blockedContactWindow = null, notice = null)
        refresh()
    }

    fun saveOwnProfile(username: String, displayName: String, bio: String) {
        val previous = state.ownProfile ?: return
        val id = state.identity?.id ?: return
        if (state.busy || !state.profileOpen || previous.identity.id != id) return
        val user = username.trim().takeIf { it != previous.identity.username }
        val name = displayName.trim().takeIf { it != previous.identity.displayName }
        val description = bio.trim().takeIf { it != previous.bio }
        if (user == null && name == null && description == null) return
        if (user != null && !user.matches(Regex("[a-zA-Z0-9_]{3,30}"))) {
            state = state.copy(notice = "Username needs 3–30 letters, numbers or underscores.")
            return
        }
        work { client ->
            try {
                val changed = withContext(Dispatchers.IO) { client.updateOwnProfile(id, user, name, description) }
                if (state.identity?.id == id && state.profileOpen) {
                    state = state.copy(identity = changed.identity, ownProfile = changed, notice = "Profile saved.")
                }
            } catch (failure: ApiFailure) {
                if (failure.code == "USERNAME_TAKEN") state = state.copy(notice = "That username is already taken.")
                else throw failure
            }
        }
    }

    fun setOwnPrivacy(change: PrivacyChange) {
        val previous = state.ownProfile ?: return
        val id = state.identity?.id ?: return
        if (state.busy || !state.profileOpen || previous.identity.id != id) return
        work { client ->
            val changed = withContext(Dispatchers.IO) { client.updateOwnPrivacy(id, change) }
            if (state.identity?.id == id && state.profileOpen) {
                state = state.copy(ownProfile = previous.copy(privacy = changed), notice = "Privacy preference saved.")
            }
        }
    }

    fun openCacheSettings() {
        val account = state.identity?.id ?: return
        if (state.busy || state.room != null || state.cacheSettingsOpen) return
        work {
            state = state.copy(cacheSettingsOpen = true, cacheEnabled = withContext(Dispatchers.IO) { historyCache.enabled(account) })
        }
    }

    fun closeCacheSettings() {
        if (state.busy) return
        state = state.copy(cacheSettingsOpen = false, notice = null)
        refresh()
    }

    fun setCacheEnabled(enabled: Boolean) {
        val account = state.identity?.id ?: return
        if (state.busy || !state.cacheSettingsOpen) return
        work {
            withContext(Dispatchers.IO) {
                if (enabled) historyCache.enable(account) else historyCache.clear(account)
            }
            state = state.copy(cacheEnabled = enabled,
                chats = if (!enabled && state.cachedInbox) emptyList() else state.chats,
                cachedInbox = enabled && state.cachedInbox,
                notice = if (enabled) "Offline text copies enabled. Open chats online to save recent history." else "Offline text copies removed.")
        }
    }

    fun openPushSettings() {
        val account = state.identity?.id ?: return
        if (state.busy || state.room != null || state.pushSettingsOpen) return
        state = state.copy(pushSettingsOpen = true, pushServerRegistered = null, groupPushMode = null, incomingCallPush = null)
        refreshPushSettings()
    }

    fun refreshPushSettings(refreshGroup: Boolean = true) {
        val account = state.identity?.id ?: return
        if (state.busy || !foreground || !state.pushSettingsOpen) return
        val app = getApplication<Application>()
        val local = NativePush.consent(app)?.takeIf { it.accountId == account }
        state = state.copy(pushConsent = local, groupPushMode = if (refreshGroup) null else state.groupPushMode,
            incomingCallPush = if (refreshGroup) null else state.incomingCallPush)
        work { client ->
            val registered = try { withContext(Dispatchers.IO) { client.androidInstallationRegistered(account) } }
                catch (failure: ApiFailure) { if (failure.status == 404) null else throw failure }
            if (state.identity?.id == account && state.pushSettingsOpen && foreground) {
                state = state.copy(pushServerRegistered = registered, pushConsent = NativePush.consent(app)?.takeIf { it.accountId == account })
            }
            if (refreshGroup) {
                val mode = withContext(Dispatchers.IO) { client.ownGroupPushMode(account) }
                if (state.identity?.id == account && state.pushSettingsOpen && foreground) state = state.copy(groupPushMode = mode)
                val callsEnabled = withContext(Dispatchers.IO) { client.ownIncomingCallPush(account) }
                if (state.identity?.id == account && state.pushSettingsOpen && foreground) state = state.copy(incomingCallPush = callsEnabled)
            }
        }
    }

    fun setGroupPushMode(mode: GroupPushMode) {
        val account = state.identity?.id ?: return
        if (state.busy || !foreground || !state.pushSettingsOpen || state.groupPushMode == null || mode == state.groupPushMode) return
        state = state.copy(groupPushMode = null)
        work { client ->
            val confirmed = withContext(Dispatchers.IO) { client.setOwnGroupPushMode(account, mode) }
            if (state.identity?.id == account && state.pushSettingsOpen && foreground) {
                state = state.copy(groupPushMode = confirmed, notice = "Group push preference saved for this account.")
            }
        }
    }

    fun setIncomingCallPush(enabled: Boolean) {
        val account = state.identity?.id ?: return
        if (state.busy || !foreground || !state.pushSettingsOpen ||
            state.incomingCallPush == null || state.incomingCallPush == enabled) return
        state = state.copy(incomingCallPush = null)
        work { client ->
            val confirmed = withContext(Dispatchers.IO) { client.setOwnIncomingCallPush(account, enabled) }
            if (state.identity?.id == account && state.pushSettingsOpen && foreground) {
                if (!confirmed) NativePush.clearCallDisplayed(getApplication<Application>())
                state = state.copy(incomingCallPush = confirmed, notice = "Incoming-call alert preference saved for this account.")
            }
        }
    }

    fun closePushSettings() {
        if (state.busy) return
        state = state.copy(pushSettingsOpen = false, pushConsent = null, pushServerRegistered = null, groupPushMode = null, incomingCallPush = null, notice = null)
        refresh()
    }

    fun enableNativePush() {
        val account = state.identity?.id ?: return
        val app = getApplication<Application>()
        if (state.busy || !state.pushSettingsOpen || state.pushServerRegistered == null ||
            !BuildConfig.FIREBASE_CONFIGURED || !NativePush.permit(app)) return
        work { client ->
            val queued = NativePush.enable(app, client, account)
            state = state.copy(pushConsent = NativePush.consent(app), notice =
                if (queued) "Waiting for Firebase and server registration confirmation." else "Registration could not start. Check configuration and try again.")
        }
    }

    fun disableNativePush() {
        val account = state.identity?.id ?: return
        if (state.busy || !state.pushSettingsOpen) return
        val app = getApplication<Application>()
        work { client ->
            val revoked = NativePush.disable(app, client, account)
            state = state.copy(pushConsent = null, pushServerRegistered = if (revoked) false else state.pushServerRegistered,
                notice = if (revoked) "Background notifications disabled." else "Notifications are disabled on this device; server removal was not confirmed. Retry disable or sign out.")
        }
    }

    fun openGoogleSettings() {
        val account = state.identity?.id ?: return
        if (state.busy || state.room != null || state.googleSettingsOpen) return
        state = state.copy(googleSettingsOpen = true, googleLinked = null)
        work { client ->
            val (linked, enabled) = withContext(Dispatchers.IO) { client.googleLinked(account) to client.authMethods().googleAndroid }
            if (state.identity?.id == account && state.googleSettingsOpen) state = state.copy(googleLinked = linked, googleAvailable = enabled)
        }
    }

    fun refreshGoogleSettings() {
        if (state.busy || !state.googleSettingsOpen) return
        state = state.copy(googleSettingsOpen = false)
        openGoogleSettings()
    }

    fun closeGoogleSettings() {
        if (state.busy || state.googleAttempt != null) return
        googleLinkPassword = null
        state = state.copy(googleSettingsOpen = false, googleLinked = null, notice = null)
        refresh()
    }

    fun startGoogleLink(password: String) {
        val account = state.identity?.id ?: return
        if (state.busy || !state.googleSettingsOpen || !state.googleAvailable || state.googleLinked != false ||
            state.googleAttempt != null || password.isBlank()) return
        work { client ->
            val challenge = withContext(Dispatchers.IO) { client.beginGoogleAndroid(account) }
            googleLinkPassword = password
            state = state.copy(googleAttempt = challenge)
        }
    }

    fun unlinkGoogle(password: String) {
        val account = state.identity?.id ?: return
        if (state.busy || !state.googleSettingsOpen || state.googleLinked != true || password.isBlank()) return
        work { client ->
            try {
                withContext(Dispatchers.IO) { client.unlinkGoogle(account, password) }
                state = state.copy(googleLinked = false, notice = "Google account disconnected.")
            } catch (failure: ApiFailure) {
                if (withContext(Dispatchers.IO) { client.resumeSessionForAccount(account)?.id } != account) throw failure
                state = state.copy(googleLinked = withContext(Dispatchers.IO) { client.googleLinked(account) },
                    notice = "Google disconnect was not confirmed. A working password is required.")
            }
        }
    }

    fun openAccountAccess(mode: AccountAccessMode) {
        if (state.identity != null || state.busy || state.restoreLocked || state.emailCodeMode ||
            state.googleAttempt != null || state.accountAccessMode != null) return
        state = state.copy(accountAccessMode = mode, notice = null)
    }

    fun closeAccountAccess() {
        if (!state.busy) state = state.copy(accountAccessMode = null, notice = null)
    }

    fun signUp(username: String, email: String, password: String) {
        if (state.identity != null || state.accountAccessMode != AccountAccessMode.SIGN_UP ||
            state.restoreLocked || state.busy || !AccountAccessInput.validPassword(password)) return
        val name = AccountAccessInput.username(username) ?: return
        val address = AccountAccessInput.email(email) ?: return
        work { client ->
            try {
                val identity = withContext(Dispatchers.IO) { client.signUp(name, address, password) }
                signedIn(client, identity)
                if (state.identity?.id == identity.id) state = state.copy(
                    notice = "Account created. Check your email for verification before using email-code sign-in.")
            } catch (failure: ApiFailure) {
                when (failure.code) {
                    "EMAIL_TAKEN" -> state = state.copy(notice = "This email already has an account. Sign in or recover it.")
                    "USERNAME_TAKEN" -> state = state.copy(notice = "That username is already taken.")
                    else -> throw failure
                }
            }
        }
    }

    fun requestPasswordReset(email: String) {
        if (state.identity != null || state.accountAccessMode != AccountAccessMode.RECOVER || state.busy || state.restoreLocked) return
        val address = AccountAccessInput.email(email) ?: return
        work { client ->
            withContext(Dispatchers.IO) { client.requestPasswordReset(address) }
            state = state.copy(notice = "If the account is eligible, check your email for a reset link.")
        }
    }

    fun resetPassword(link: String, password: String) {
        if (state.identity != null || state.accountAccessMode != AccountAccessMode.RECOVER ||
            state.busy || state.restoreLocked || !AccountAccessInput.validPassword(password)) return
        val token = AccountAccessInput.resetToken(link) ?: return
        work { client ->
            try {
                withContext(Dispatchers.IO) { client.resetPassword(token, password) }
                state = state.copy(accountAccessMode = null, notice = "Password reset. Sign in with your new password.")
            } catch (failure: ApiFailure) {
                if (failure.code == "INVALID_RESET_TOKEN") state = state.copy(notice = "Reset link invalid or expired. Request another link.")
                else throw failure
            }
        }
    }

    fun login(identifier: String, password: String) {
        if (state.identity != null || state.emailCodeMode || state.restoreLocked || state.googleAttempt != null || state.accountAccessMode != null) return
        work { api ->
            val identity = withContext(Dispatchers.IO) { api.login(identifier, password) }
            signedIn(api, identity)
        }
    }

    fun openEmailCode() {
        if (state.identity != null || state.emailCodeMode || state.restoreLocked || state.googleAttempt != null || state.accountAccessMode != null) return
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
        calls.reset()
        state = ChatUi(identity = identity, busy = true,
            cacheEnabled = withContext(Dispatchers.IO) { historyCache.enabled(identity.id) })
        val app = getApplication<Application>()
        val consent = NativePush.consent(app)
        if (consent != null) {
            if (consent.accountId != identity.id) NativePush.clearLocal(app)
            else try {
                val login = withContext(Dispatchers.IO) { api.loginSessions(identity.id).single { it.current }.id }
                NativePush.refreshRegistration(app, identity.id, login)
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (_: Exception) { /* Do not register until the same login can be verified. */ }
        }
        schedulePending(identity.id)
        calls.refresh()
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
            openCreatedRoom(api, Chat(created.id, created.name, created.announcementOnly, isGroup = true))
        }
    }

    private suspend fun openCreatedRoom(api: VirexoApi, room: Chat) {
        state = state.copy(directoryMode = null, directoryResults = null, directoryQuery = "",
            selectedPeople = emptyList(), groupName = "", groupDescription = "",
            chats = listOf(room) + state.chats.filterNot { it.id == room.id },
            room = room, forwardText = null, reportDraft = null, syncedDraft = null, draftSyncNotice = null, cachedHistory = false, cachedAt = null, groupState = null, threadState = null, pollState = null, searchState = null, galleryState = null, muteState = null, directContactState = null, mediaDraft = null, mediaRetryUnavailable = false, rawRetry = null, rawRetryUnavailable = false, imagePreview = null, reactionUncertain = emptySet(), messages = emptyList(), composer = "", replyTarget = null, olderCursor = null, unreadCount = null)
        loadRoom(api, room)
    }

    private fun currentThread() = state.threadState?.takeIf {
        state.room?.isCommunityChannel == true && it.scoped(state.identity?.id, state.room?.id)
    }

    private fun currentPolls() = state.pollState?.takeIf {
        state.room?.isCommunityChannel == true && it.scoped(state.identity?.id, state.room?.id)
    }

    fun openThread(rootId: String) {
        if (state.cachedHistory) return
        val room = state.room ?: return
        val account = state.identity?.id ?: return
        if (state.busy || !room.isCommunityChannel || state.mediaDraft != null || state.imagePreview != null ||
            state.messages.none { it.id == rootId && !it.deleted }) return
        stopTyping()
        state = state.copy(threadState = ThreadWindow(account, room.id, rootId))
        refreshThread()
    }

    fun closeThread() {
        if (state.busy) return
        state = state.copy(threadState = null)
        refresh()
    }

    fun replyInThread() {
        val current = currentThread() ?: return
        if (state.busy || state.room?.canPost != true || current.root?.deleted != false) return
        val message = state.messages.firstOrNull { it.id == current.rootId && !it.deleted } ?: run {
            state = state.copy(notice = "The parent is no longer loaded in chat. Reopen it before replying.")
            return
        }
        state = state.copy(threadState = null, replyTarget = message, notice = null)
    }

    fun refreshThread(visibleOnly: Boolean = false) {
        val current = currentThread() ?: return
        if (state.busy || visibleOnly && !foreground) return
        work { client ->
            val next = withContext(Dispatchers.IO) {
                var window = current.replace(client.channelThread(current.accountId, current.roomId, current.rootId))
                while (window.pages < current.pages.coerceAtLeast(1) && window.next != null) {
                    val boundary = requireNotNull(window.next)
                    window = window.append(client.channelThread(current.accountId, current.roomId, current.rootId, boundary), boundary)
                }
                window
            }
            if (foreground && currentThread() == current) state = state.copy(threadState = next)
        }
    }

    fun moreThread() {
        val current = currentThread() ?: return
        val boundary = current.next ?: return
        if (state.busy || current.pages >= MAX_CHANNEL_TOOL_PAGES) return
        work { client ->
            val next = withContext(Dispatchers.IO) { client.channelThread(current.accountId, current.roomId, current.rootId, boundary) }
            if (foreground && currentThread() == current) state = state.copy(threadState = current.append(next, boundary))
        }
    }

    fun openPolls() {
        if (state.cachedHistory) return
        val room = state.room ?: return
        val account = state.identity?.id ?: return
        if (state.busy || !room.isCommunityChannel || state.mediaDraft != null || state.imagePreview != null) return
        stopTyping()
        state = state.copy(pollState = PollWindow(account, room.id))
        refreshPolls()
    }

    fun closePolls() {
        if (!state.busy) {
            state = state.copy(pollState = null)
            refresh()
        }
    }

    private suspend fun readPollWindow(client: VirexoApi, current: PollWindow): PollWindow = withContext(Dispatchers.IO) {
        var result = current.replace(client.channelPolls(current.accountId, current.roomId))
        while (result.pages < current.pages.coerceAtLeast(1) && result.next != null) {
            val boundary = requireNotNull(result.next)
            result = result.append(client.channelPolls(current.accountId, current.roomId, boundary), boundary)
        }
        result
    }

    fun refreshPolls(visibleOnly: Boolean = false) {
        val current = currentPolls() ?: return
        if (state.busy || visibleOnly && (!foreground || current.creationUncertain)) return
        work { client ->
            val next = readPollWindow(client, current).copy(creationUncertain = false)
            if (foreground && currentPolls() == current) state = state.copy(pollState = next)
        }
    }

    fun morePolls() {
        val current = currentPolls() ?: return
        val boundary = current.next ?: return
        if (state.busy || current.pages >= MAX_CHANNEL_TOOL_PAGES || current.creationUncertain) return
        work { client ->
            val next = withContext(Dispatchers.IO) { client.channelPolls(current.accountId, current.roomId, boundary) }
            if (foreground && currentPolls() == current) state = state.copy(pollState = current.append(next, boundary))
        }
    }

    fun createPoll(question: String, options: List<String>) {
        val current = currentPolls() ?: return
        if (state.busy || state.room?.canPost != true || current.creationUncertain || current.polls == null ||
            !PollWindow.valid(question, options)) return
        work { client ->
            val pending = current.copy(creationUncertain = true)
            state = state.copy(pollState = pending)
            withContext(Dispatchers.IO) { client.createChannelPoll(current.accountId, current.roomId, question, options) }
            val next = readPollWindow(client, pending).copy(creationUncertain = false)
            if (foreground && currentPolls() == pending) state = state.copy(pollState = next)
        }
    }

    fun votePoll(pollId: String, optionId: String) {
        val current = currentPolls() ?: return
        if (state.busy || current.creationUncertain || !current.canVote(pollId, optionId)) return
        work { client ->
            withContext(Dispatchers.IO) { client.voteChannelPoll(current.accountId, current.roomId, pollId, optionId) }
            val next = readPollWindow(client, current)
            if (foreground && currentPolls() == current) state = state.copy(pollState = next)
        }
    }

    fun closePoll(pollId: String) {
        val current = currentPolls() ?: return
        if (state.busy || current.creationUncertain || !current.canClose(pollId, state.room?.canManagePins == true)) return
        work { client ->
            withContext(Dispatchers.IO) { client.closeChannelPoll(current.accountId, current.roomId, pollId) }
            val next = readPollWindow(client, current)
            if (foreground && currentPolls() == current) state = state.copy(pollState = next)
        }
    }

    fun openGroupManagement() {
        if (state.cachedHistory) return
        val account = state.identity?.id ?: return
        val room = state.room ?: return
        if (state.busy || !room.isGroup || state.mediaDraft != null || state.imagePreview != null) return
        stopTyping()
        state = state.copy(groupState = GroupManagementState(account, room.id))
        refreshGroupManagement()
    }

    private fun currentGroup(): GroupManagementState? = state.groupState?.takeIf {
        it.scoped(state.identity?.id, state.room?.id)
    }

    private fun setGroup(previous: GroupManagementState, next: GroupManagementState) {
        if (currentGroup() == previous) state = state.copy(groupState = next)
    }

    fun closeGroupManagement() {
        if (state.busy) return
        state = state.copy(groupState = null)
        refresh()
    }

    fun refreshGroupManagement() {
        val current = currentGroup() ?: return
        if (state.busy) return
        work { client -> loadGroupManagement(client, current) }
    }

    private suspend fun loadGroupManagement(client: VirexoApi, current: GroupManagementState) {
        val cleared = current.clear()
        setGroup(current, cleared)
        val snapshot = withContext(Dispatchers.IO) { client.groupDetails(current.accountId, current.roomId) }
        setGroup(cleared, cleared.load(snapshot))
    }

    fun refreshVisibleGroupManagement() {
        if (foreground && currentGroup()?.query.isNullOrBlank()) refreshGroupManagement()
    }

    fun editGroupMemberQuery(query: String) {
        val current = currentGroup()?.takeIf { it.canAdd() } ?: return
        if (state.busy) return
        setGroup(current, current.copy(query = query.take(100), candidates = null))
    }

    fun findGroupMembers() {
        val current = currentGroup()?.takeIf { it.canAdd() } ?: return
        val query = current.query.trim().takeIf { it.isNotBlank() } ?: return
        if (state.busy) return
        work { client ->
            val candidates = withContext(Dispatchers.IO) { client.searchUsers(current.accountId, query) }
            setGroup(current, current.copy(candidates = candidates.filterNot { candidate ->
                candidate.id == current.accountId || current.group?.members?.any { it.user.id == candidate.id } == true
            }))
        }
    }

    fun addGroupMember(userId: String) {
        val current = currentGroup()?.takeIf { it.addCandidate(userId) } ?: return
        if (state.busy) return
        work { client ->
            val cleared = current.clear()
            setGroup(current, cleared)
            val result = withContext(Dispatchers.IO) { client.addGroupMembers(current.accountId, current.roomId, listOf(userId)) }
            setGroup(cleared, cleared.load(result))
        }
    }

    fun changeGroupRole(userId: String, role: String) {
        val current = currentGroup()?.takeIf { it.canAssign(userId, role) } ?: return
        if (state.busy) return
        work { client ->
            val cleared = current.clear()
            setGroup(current, cleared)
            val result = withContext(Dispatchers.IO) { client.assignGroupRole(current.accountId, current.roomId, userId, role) }
            setGroup(cleared, cleared.load(result))
        }
    }

    fun transferGroup(userId: String) {
        val current = currentGroup()?.takeIf { it.canTransfer(userId) } ?: return
        if (state.busy) return
        work { client ->
            val cleared = current.clear()
            setGroup(current, cleared)
            val result = withContext(Dispatchers.IO) { client.transferGroupOwnership(current.accountId, current.roomId, userId) }
            setGroup(cleared, cleared.load(result))
        }
    }

    fun removeGroupMember(userId: String) {
        val current = currentGroup()?.takeIf { it.canRemove(userId) } ?: return
        if (state.busy) return
        work { client ->
            val cleared = current.clear()
            setGroup(current, cleared)
            withContext(Dispatchers.IO) { client.removeGroupMember(current.accountId, current.roomId, userId) }
            loadGroupManagement(client, cleared)
        }
    }

    fun leaveCurrentGroup() {
        val current = currentGroup()?.takeIf { it.canLeave() } ?: return
        if (state.busy) return
        work { client ->
            val cleared = current.clear()
            setGroup(current, cleared)
            withContext(Dispatchers.IO) { client.leaveGroup(current.accountId, current.roomId) }
            if (currentGroup() == cleared) {
                connection?.leave(current.roomId)
                state = state.copy(room = null, forwardText = null, reportDraft = null, syncedDraft = null, draftSyncNotice = null, cachedHistory = false, cachedAt = null, groupState = null, threadState = null, pollState = null, searchState = null, galleryState = null, muteState = null, directContactState = null, messages = emptyList(),
                    composer = "", replyTarget = null, olderCursor = null, unreadCount = null, joinedRoomId = null,
                    typingUsers = emptySet(), reactionUncertain = emptySet(), imagePreview = null, mediaDraft = null)
                loadInbox(client)
            }
        }
    }

    fun openDirectContact() {
        val account = state.identity?.id ?: return
        val room = state.room ?: return
        val peer = room.directPeerId ?: return
        if (!foreground || state.busy || state.cachedHistory || state.mediaDraft != null || voiceDraft != null ||
            state.imagePreview != null || state.forwardText != null || state.reportDraft != null) return
        state = state.copy(directContactState = DirectContactState(account, room.id, peer))
        refreshDirectContact()
    }

    fun closeDirectContact() {
        if (!state.busy) state = state.copy(directContactState = null, notice = null)
    }

    fun refreshDirectContact() = loadDirectContact(null)
    fun changeDirectContact(blocked: Boolean) = loadDirectContact(blocked)

    private fun loadDirectContact(requested: Boolean?) {
        val old = state.directContactState ?: return
        if (!foreground || state.busy || state.cachedHistory ||
            !old.scoped(state.identity?.id, state.room?.id, state.room?.directPeerId)) return
        if (requested != null && (old.blocked == null || old.blocked == requested)) return
        val pending = old.copy(blocked = null, requestId = java.util.UUID.randomUUID())
        state = state.copy(directContactState = pending)
        work { client ->
            val result = withContext(Dispatchers.IO) {
                if (requested == null) client.ownContactBlocked(pending.accountId, pending.peerId)
                else client.setOwnContactBlocked(pending.accountId, pending.peerId, requested)
            }
            if (foreground && state.directContactState === pending &&
                pending.scoped(state.identity?.id, state.room?.id, state.room?.directPeerId)) {
                state = state.copy(directContactState = pending.copy(blocked = result))
            }
        }
    }

    fun loadBlockedContacts(older: Boolean = false, unblock: String? = null) {
        val account = state.identity?.id ?: return
        if (!foreground || !state.profileOpen || state.busy) return
        val current = state.blockedContactWindow?.takeIf { it.accountId == account }
        if (unblock != null && current?.contacts?.none { it.id == unblock } != false) return
        val previous = if (older) current?.contacts ?: return else emptyList()
        val cursor = if (older) current?.next ?: return else null
        if (previous.size >= 100 || (older && unblock != null)) return
        val pending = BlockedContactWindow(account)
        state = state.copy(blockedContactWindow = pending)
        work { client ->
            val page = withContext(Dispatchers.IO) {
                if (unblock != null) client.setOwnContactBlocked(account, unblock, false)
                client.ownBlockedContacts(account, cursor)
            }
            if (foreground && state.profileOpen && state.identity?.id == account && state.blockedContactWindow === pending) {
                val combined = (previous + page.contacts).distinctBy { it.id }.take(100)
                state = state.copy(blockedContactWindow = pending.copy(contacts = combined, next = page.next.takeIf { combined.size < 100 }))
            }
        }
    }

    fun openConversationMute() {
        val account = state.identity?.id ?: return
        val roomId = state.room?.id ?: return
        if (!foreground || state.busy || state.cachedHistory || state.mediaDraft != null || voiceDraft != null ||
            state.imagePreview != null || state.forwardText != null || state.reportDraft != null || calls.state.call != null) return
        state = state.copy(muteState = ConversationMuteState(account, roomId))
        refreshConversationMute()
    }

    fun closeConversationMute() {
        if (state.busy) return
        state = state.copy(muteState = null, notice = null)
    }

    fun refreshConversationMute() = loadConversationMute(null)

    fun changeConversationMute(muted: Boolean) = loadConversationMute(muted)

    private fun loadConversationMute(requested: Boolean?) {
        val old = state.muteState ?: return
        if (!foreground || state.busy || state.cachedHistory || !old.scoped(state.identity?.id, state.room?.id)) return
        if (requested != null && (old.muted == null || requested == old.muted)) return
        val loading = old.copy(muted = null, requestId = java.util.UUID.randomUUID())
        state = state.copy(muteState = loading)
        work { client ->
            val confirmed = withContext(Dispatchers.IO) {
                if (requested == null) client.conversationMuted(loading.accountId, loading.roomId)
                else client.setConversationMuted(loading.accountId, loading.roomId, requested)
            }
            if (foreground && state.muteState === loading && loading.scoped(state.identity?.id, state.room?.id)) {
                state = state.copy(muteState = loading.copy(muted = confirmed))
            }
        }
    }

    fun openGallery() {
        val account = state.identity?.id ?: return
        val roomId = state.room?.id ?: return
        if (!foreground || state.busy || state.cachedHistory || state.mediaDraft != null || voiceDraft != null ||
            state.imagePreview != null || state.forwardText != null || state.reportDraft != null || calls.state.call != null) return
        state = state.copy(galleryState = SharedMediaWindow(account, roomId))
        refreshGallery()
    }

    fun closeGallery() {
        if (state.busy) return
        pendingGalleryExport = null
        state = state.copy(galleryState = null, notice = null)
    }

    fun filterGallery(type: String?) {
        if (state.busy) return
        val gallery = state.galleryState ?: return
        pendingGalleryExport = null
        state = state.copy(galleryState = gallery.clear(type))
        refreshGallery()
    }

    fun refreshGallery() = loadGallery(false)
    fun moreGallery() = loadGallery(true)

    private fun loadGallery(older: Boolean) {
        val gallery = state.galleryState ?: return
        if (!foreground || state.busy || !gallery.scoped(state.identity?.id, state.room?.id)) return
        val boundary = if (older) gallery.next ?: return else null
        work { client ->
            val page = withContext(Dispatchers.IO) { client.sharedMedia(gallery.accountId, gallery.roomId, gallery.type, boundary) }
            if (foreground && state.galleryState == gallery && gallery.scoped(state.identity?.id, state.room?.id)) {
                state = state.copy(galleryState = if (older) gallery.append(page) else gallery.replace(page))
            }
        }
    }

    fun beginGalleryExport(attachmentId: String): String? {
        val gallery = state.galleryState ?: return null
        if (!foreground || state.busy || state.cachedHistory || pendingGalleryExport != null ||
            pendingExport != null || pendingPicker != null || !gallery.scoped(state.identity?.id, state.room?.id)) return null
        val entry = gallery.entries?.singleOrNull { it.attachment.id == attachmentId } ?: return null
        val target = AttachmentTarget(gallery.accountId, gallery.roomId, entry.messageId, entry.attachment)
        pendingGalleryExport = target
        return target.suggestedFilename()
    }

    fun exportGalleryAttachment(uri: Uri?) {
        val target = pendingGalleryExport
        pendingGalleryExport = null
        if (target == null || uri == null || uri.scheme != "content" || state.busy) return
        fun stillScoped() = state.identity?.id == target.accountId && state.room?.id == target.roomId &&
            state.galleryState?.scoped(target.accountId, target.roomId) == true && !state.cachedHistory
        if (!stillScoped()) return
        work { client ->
            val content = withContext(Dispatchers.IO) { client.readPrivateAttachment(target.accountId, target.attachment) }
            try {
                if (!stillScoped()) return@work
                withContext(Dispatchers.IO) {
                    getApplication<Application>().contentResolver.openOutputStream(uri, "w")?.use { it.write(content.bytes) }
                        ?: throw java.io.IOException("Unable to open destination.")
                }
                if (stillScoped()) state = state.copy(notice = "File copy saved to your selected location.")
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                if (stillScoped()) state = state.copy(notice = "Could not save the file. The selected location may contain a partial copy.")
            } finally {
                content.bytes.fill(0)
            }
        }
    }

    fun openConversationSearch() {
        if (state.cachedHistory) return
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

    fun openCommunities() {
        val account = state.identity?.id ?: return
        if (state.busy || state.room != null || state.savedOpen || state.queueOpen || state.devicesOpen || state.directoryMode != null) return
        state = state.copy(communityState = CommunityDirectoryState(account))
        refreshCommunities()
    }

    fun closeCommunities() {
        if (state.busy) return
        if (state.communityState?.management != null) {
            state = state.copy(communityState = state.communityState?.copy(management = null))
            refreshCommunities()
        } else if (state.communityState?.selected != null) {
            state = state.copy(communityState = state.communityState?.copy(selected = null, channels = null))
            refreshCommunities()
        } else {
            state = state.copy(communityState = null, notice = null)
            refresh()
        }
    }

    fun refreshCommunities() {
        val current = state.communityState ?: return
        if (current.accountId != state.identity?.id) return
        work { client ->
            val selected = current.selected
            if (selected == null) {
                val page = withContext(Dispatchers.IO) { client.communities(current.accountId) }
                if (state.communityState == current && state.identity?.id == current.accountId) {
                    state = state.copy(communityState = current.replace(page))
                }
            } else if (current.management != null) loadCommunityManagement(client, current.management)
            else loadCommunityDetails(client, current.accountId, selected.id)
        }
    }

    fun moreCommunities() {
        val current = state.communityState ?: return
        val cursor = current.next ?: return
        if (current.selected != null || current.accountId != state.identity?.id) return
        work { client ->
            val page = withContext(Dispatchers.IO) { client.communities(current.accountId, cursor) }
            if (state.communityState == current && state.identity?.id == current.accountId) {
                state = state.copy(communityState = current.append(page, cursor))
            }
        }
    }

    fun selectCommunity(id: String) {
        val current = state.communityState ?: return
        if (current.accountId != state.identity?.id || current.communities?.none { it.id == id } != false) return
        work { client -> loadCommunityDetails(client, current.accountId, id) }
    }

    private suspend fun loadCommunityDetails(client: VirexoApi, account: String, id: String) {
        val (details, channels) = withContext(Dispatchers.IO) {
            val details = client.communityDetails(account, id)
            details to if (details.viewerRole in setOf("owner", "member")) client.communityChannels(account, id) else emptyList()
        }
        val current = state.communityState ?: return
        if (current.accountId == account && state.identity?.id == account) {
            state = state.copy(communityState = current.copy(selected = details, channels = channels, creationUncertain = false, management = null))
        }
    }

    fun createCommunity(name: String, description: String, isPublic: Boolean) {
        val current = state.communityState ?: return
        if (state.busy || current.accountId != state.identity?.id || current.creationUncertain ||
            current.selected != null || !CommunityDirectoryState.validName(name, description)) return
        work { client ->
            state = state.copy(communityState = current.copy(creationUncertain = true))
            val created = withContext(Dispatchers.IO) {
                client.createCommunity(current.accountId, name.trim(), description.trim(), if (isPublic) "public" else "private")
            }
            if (state.communityState?.accountId == current.accountId && state.identity?.id == current.accountId) {
                loadCommunityDetails(client, current.accountId, created.id)
            }
        }
    }

    fun joinPublicCommunity() {
        val current = state.communityState ?: return
        val selected = current.selected ?: return
        if (state.busy || current.accountId != state.identity?.id || !current.canJoin(selected)) return
        work { client ->
            withContext(Dispatchers.IO) { client.joinPublicCommunity(current.accountId, selected.id) }
            loadCommunityDetails(client, current.accountId, selected.id)
        }
    }

    fun acceptCommunityInvite(rawCode: String) {
        val current = state.communityState ?: return
        val code = rawCode.trim()
        if (state.busy || current.accountId != state.identity?.id || !CommunityDirectoryState.validInvite(code)) return
        work { client ->
            val accepted = withContext(Dispatchers.IO) { client.acceptCommunityInvite(current.accountId, code) }
            loadCommunityDetails(client, current.accountId, accepted.id)
        }
    }

    fun createCommunityChannel(name: String, description: String, announcement: Boolean) {
        val current = state.communityState ?: return
        val selected = current.selected ?: return
        if (state.busy || current.accountId != state.identity?.id || !current.canCreateChannel() ||
            !CommunityDirectoryState.validName(name, description)) return
        work { client ->
            state = state.copy(communityState = current.copy(creationUncertain = true))
            withContext(Dispatchers.IO) {
                client.createCommunityChannel(current.accountId, selected.id, name.trim(), description.trim(), announcement)
            }
            loadCommunityDetails(client, current.accountId, selected.id)
        }
    }

    fun openCommunityChannel(channelId: String) {
        val current = state.communityState ?: return
        val selected = current.selected ?: return
        val channel = current.channels?.firstOrNull { it.id == channelId } ?: return
        if (state.busy || current.accountId != state.identity?.id || selected.viewerRole !in setOf("owner", "member")) return
        work { client ->
            val room = withContext(Dispatchers.IO) {
                if (!channel.joined) client.joinCommunityChannel(current.accountId, selected.id, channel.id)
                client.conversationDetails(current.accountId, channel.id)
            }
            if (state.communityState == current && state.identity?.id == current.accountId) {
                state = state.copy(communityState = null)
                openCreatedRoom(client, room)
            }
        }
    }

    fun openCommunityManagement(page: CommunityManagementPage) {
        val current = state.communityState ?: return
        val selected = current.selected ?: return
        val management = CommunityManagementState(current.accountId, selected.id, page)
        if (state.busy || !management.authorized(state.identity?.id, selected)) return
        state = state.copy(communityState = current.copy(management = management))
        refreshCommunities()
    }

    private fun currentManagement(): CommunityManagementState? {
        val directory = state.communityState ?: return null
        return directory.management?.takeIf { it.authorized(state.identity?.id, directory.selected) }
    }

    private fun setManagement(previous: CommunityManagementState, next: CommunityManagementState) {
        val directory = state.communityState ?: return
        if (currentManagement() == previous) state = state.copy(communityState = directory.copy(management = next))
    }

    private suspend fun loadCommunityManagement(client: VirexoApi, previous: CommunityManagementState) {
        val cleared = previous.clear()
        setManagement(previous, cleared)
        val next = withContext(Dispatchers.IO) {
            val details = client.communityDetails(previous.accountId, previous.communityId)
            if (!previous.authorized(previous.accountId, details)) throw ApiFailure(403, "COMMUNITY_ACCESS_REVOKED")
            when (previous.page) {
                CommunityManagementPage.INVITES -> cleared.copy(invites = client.communityInvites(previous.accountId, previous.communityId))
                else -> cleared.replace(client.communityMembers(previous.accountId, previous.communityId,
                    banned = previous.page == CommunityManagementPage.BANNED))
            }
        }
        setManagement(cleared, next)
    }

    fun refreshVisibleCommunityManagement() {
        if (foreground && !state.busy && currentManagement()?.issued == null && currentManagement() != null) refreshCommunities()
    }

    fun moreCommunityMembers() {
        val current = currentManagement() ?: return
        val cursor = current.next ?: return
        if (state.busy) return
        work { client ->
            val page = withContext(Dispatchers.IO) { client.communityMembers(current.accountId, current.communityId,
                banned = current.page == CommunityManagementPage.BANNED, cursor = cursor) }
            setManagement(current, current.append(page, cursor))
        }
    }

    fun moderateCommunityMember(userId: String) {
        val current = currentManagement() ?: return
        val target = current.target(userId) ?: return
        if (state.busy) return
        work { client ->
            val cleared = current.clear()
            setManagement(current, cleared)
            withContext(Dispatchers.IO) {
                if (target.role == "banned") client.unbanCommunityMember(current.accountId, current.communityId, userId)
                else client.banCommunityMember(current.accountId, current.communityId, userId)
            }
            loadCommunityManagement(client, cleared)
        }
    }

    fun issueCommunityInvite(username: String) {
        val current = currentManagement() ?: return
        val recipient = username.trim()
        if (state.busy || current.page != CommunityManagementPage.INVITES || current.invites == null ||
            current.issued != null || !recipient.matches(Regex("[a-zA-Z0-9_]{3,30}"))) return
        work { client ->
            val cleared = current.clear()
            setManagement(current, cleared)
            val (invite, summaries) = withContext(Dispatchers.IO) {
                val invite = client.issueCommunityInvite(current.accountId, current.communityId, recipient)
                invite to client.communityInvites(current.accountId, current.communityId)
            }
            if (summaries.none { it.id == invite.summary.id }) throw ApiFailure(0, "INVALID_RESPONSE")
            setManagement(cleared, cleared.copy(invites = summaries, issued = invite.takeIf { foreground }))
        }
    }

    fun dismissIssuedInvite() {
        val current = currentManagement() ?: return
        setManagement(current, current.copy(issued = null))
    }

    fun revokeCommunityInvite(inviteId: String) {
        val current = currentManagement() ?: return
        if (state.busy || current.page != CommunityManagementPage.INVITES ||
            current.invites?.none { it.id == inviteId } != false || current.issued != null) return
        work { client ->
            val cleared = current.clear()
            setManagement(current, cleared)
            withContext(Dispatchers.IO) { client.revokeCommunityInvite(current.accountId, current.communityId, inviteId) }
            loadCommunityManagement(client, cleared)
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
                    room = room, forwardText = null, reportDraft = null, syncedDraft = null, draftSyncNotice = null, messages = emptyList(), composer = "", replyTarget = null,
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
                if (accountId != null) {
                    NativePush.clearLocal(getApplication<Application>())
                    OutboxWork.cancel(getApplication<Application>(), accountId)
                    withContext(Dispatchers.IO) { try { historyCache.clear(accountId) } finally { try { clearMediaRecovery(accountId) } finally { store.discardAccount(accountId) } } }
                }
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
            NativePush.clearLocal(getApplication<Application>())
            OutboxWork.cancel(getApplication<Application>(), accountId)
            state = ChatUi(busy = true, notice = "All sessions signed out.")
            withContext(Dispatchers.IO) { try { historyCache.clear(accountId) } finally { try { clearMediaRecovery(accountId) } finally { store.discardAccount(accountId) } } }
        }
    }

    fun refresh() = work { api ->
        syncQueue(api)
        if (state.queueOpen) return@work
        val room = state.room
        if (room == null) loadInbox(api) else loadRoom(api, room)
    }

    fun open(room: Chat) = work { api ->
        state = state.copy(room = room, forwardText = null, reportDraft = null, syncedDraft = null, draftSyncNotice = null, cachedHistory = false, cachedAt = null, groupState = null, threadState = null, pollState = null, searchState = null, galleryState = null, muteState = null, directContactState = null, mediaDraft = null, mediaRetryUnavailable = false, rawRetry = null, rawRetryUnavailable = false, imagePreview = null, reactionUncertain = emptySet(), messages = emptyList(), composer = "", replyTarget = null, olderCursor = null, unreadCount = null)
        loadRoom(api, room)
    }

    fun backToInbox() {
        if (state.busy) return
        if (state.mediaDraft != null) {
            state = state.copy(notice = "Send or remove the selected attachment before leaving this chat.")
            return
        }
        discardVoice()
        closePlayback()
        discardCameraCapture()
        pendingPicker = null
        pendingExport = null
        pendingGalleryExport = null
        stopTyping()
        state.room?.id?.let { connection?.leave(it) }
        dirtyRoom = null
        lastDeliveredRoom = null
        lastDeliveredId = null
        state = state.copy(joinedRoomId = null, typingUsers = emptySet(), room = null, forwardText = null, reportDraft = null, syncedDraft = null, draftSyncNotice = null, cachedHistory = false, cachedAt = null, groupState = null, threadState = null, pollState = null, searchState = null, galleryState = null, muteState = null, directContactState = null, mediaDraft = null, mediaRetryUnavailable = false, rawRetry = null, rawRetryUnavailable = false, imagePreview = null, reactionUncertain = emptySet(), messages = emptyList(), composer = "", replyTarget = null, olderCursor = null, unreadCount = null, notice = null)
        refresh()
    }

    fun editComposer(text: String) {
        if (!state.busy && state.mediaDraft?.attempt == null) {
            state = state.copy(composer = text.take(2000))
            emitTyping(state.composer)
        }
    }

    private fun draftTarget(): Pair<String, String>? {
        val account = state.identity?.id ?: return null
        val room = state.room?.takeIf { it.canPost } ?: return null
        if (state.cachedHistory || state.mediaDraft != null || state.replyTarget != null) return null
        return account to room.id
    }

    fun refreshSyncedDraft() {
        val target = draftTarget() ?: return
        work { api ->
            try {
                val draft = withContext(Dispatchers.IO) { api.syncedDraft(target.first, target.second) }
                if (draftTarget() == target) state = state.copy(syncedDraft = draft,
                    draftSyncNotice = if (draft.body == null) "No saved draft." else "Saved draft available.")
            } catch (failure: ApiFailure) {
                if (failure.code != "DRAFT_SYNC_UNAVAILABLE") throw failure
                state = state.copy(syncedDraft = null, draftSyncNotice = "Draft sync is not enabled on this server.")
            }
        }
    }

    fun saveSyncedDraft(clear: Boolean = false) {
        val target = draftTarget() ?: return
        val draft = state.syncedDraft?.takeIf { it.accountId == target.first && it.chatId == target.second } ?: return
        val text = if (clear) null else state.composer.takeIf(String::isNotBlank) ?: return
        work { api ->
            try {
                val updated = withContext(Dispatchers.IO) { api.saveSyncedDraft(draft, text) }
                if (draftTarget() == target) state = state.copy(syncedDraft = updated,
                    draftSyncNotice = if (clear) "Saved draft cleared." else "Draft saved for your other devices.")
            } catch (failure: ApiFailure) {
                when (failure.code) {
                    "DRAFT_CONFLICT" -> state = state.copy(syncedDraft = null,
                        draftSyncNotice = "Another device changed the draft. Refresh to review it; your text is unchanged.")
                    "DRAFT_SYNC_UNAVAILABLE" -> state = state.copy(syncedDraft = null,
                        draftSyncNotice = "Draft sync is not enabled on this server.")
                    else -> throw failure
                }
            }
        }
    }

    fun useSyncedDraft() {
        if (state.busy || state.composer.isNotEmpty()) return
        val target = draftTarget() ?: return
        val draft = state.syncedDraft?.takeIf { it.accountId == target.first && it.chatId == target.second } ?: return
        val text = draft.body ?: return
        state = state.copy(composer = text, draftSyncNotice = "Draft loaded. Clear the saved copy explicitly when finished.")
    }

    fun openReport(target: ReportTarget, targetId: String) {
        val account = state.identity?.id ?: return
        val room = state.room ?: return
        if (state.busy || state.cachedHistory || state.forwardText != null ||
            state.reportDraft?.matches(account, room.id, state.messages) == true) return
        val draft = ReportDraft(account, room.id, target, targetId)
        if (draft.matches(account, room.id, state.messages)) state = state.copy(reportDraft = draft, notice = null)
    }

    fun closeReport() {
        if (!state.busy) state = state.copy(reportDraft = null)
    }

    fun submitReport(reason: ReportReason, description: String) {
        val draft = state.reportDraft ?: return
        if (state.busy || state.cachedHistory || description.length > 2000 ||
            !draft.matches(state.identity?.id, state.room?.id, state.messages)) return
        work { client ->
            try {
                withContext(Dispatchers.IO) { client.submitReport(draft.accountId, draft.target, draft.targetId, reason, description) }
                if (state.reportDraft == draft && state.identity?.id == draft.accountId)
                    state = state.copy(reportDraft = null, notice = "Report submitted.")
            } catch (failure: ApiFailure) {
                if (failure.status == 401) throw failure
                if (state.reportDraft == draft) state = if (failure.status in setOf(403, 404))
                    state.copy(reportDraft = null, notice = "Report target is unavailable.")
                else state.copy(notice = "Report not confirmed. Retry to check the same target.")
            }
        }
    }

    fun loadOwnReports(older: Boolean = false) {
        val account = state.identity?.id ?: return
        if (!state.profileOpen || state.busy) return
        val previous = if (older) state.ownReports ?: return else emptyList()
        val cursor = if (older) state.ownReportsNext ?: return else null
        if (previous.size >= 100) return
        if (!older) state = state.copy(ownReports = null, ownReportsNext = null)
        work { client ->
            try {
                val page = withContext(Dispatchers.IO) { client.ownReports(account, cursor) }
                if (state.identity?.id == account && state.profileOpen) {
                    val combined = (previous + page.entries).distinctBy { it.id }.take(100)
                    state = state.copy(ownReports = combined, ownReportsNext = page.next.takeIf { combined.size < 100 })
                }
            } catch (failure: ApiFailure) {
                if (failure.status == 401) throw failure
                if (state.identity?.id == account && state.profileOpen) {
                    state = state.copy(ownReports = if (failure.status in setOf(403, 404)) null else previous,
                        ownReportsNext = null, notice = "Report history unavailable. Refresh to try again.")
                }
            }
        }
    }

    fun openForward(messageId: String) {
        val account = state.identity?.id ?: return
        val room = state.room ?: return
        if (state.busy || state.cachedHistory || state.mediaDraft != null || voiceDraft != null || state.forwardText != null) return
        val source = state.messages.firstOrNull { it.id == messageId && !it.deleted && !it.hasAnyAttachments && it.content.isNotBlank() } ?: return
        val selection = ForwardTextState(account, room.id, source.id, source.content)
        work { client ->
            val targets = withContext(Dispatchers.IO) { client.conversations(account) }.filter { it.id != room.id && it.canPost }
            if (selection.matches(state.identity?.id, state.room?.id, state.messages)) {
                state = state.copy(forwardText = selection.copy(targets = targets))
            }
        }
    }

    fun chooseForwardTarget(id: String) {
        if (state.busy) return
        state = state.copy(forwardText = state.forwardText?.choose(id))
    }

    fun submitForward() {
        val selected = state.forwardText ?: return
        val target = selected.target ?: return
        val key = selected.key ?: return
        if (state.busy || !selected.uncertain && !selected.matches(state.identity?.id, state.room?.id, state.messages) ||
            selected.accountId != state.identity?.id || selected.sourceRoom != state.room?.id) return
        val attempt = selected.copy(attempted = true)
        work { client ->
            state = state.copy(forwardText = attempt)
            try {
                withContext(Dispatchers.IO) { client.forwardText(attempt.accountId, attempt.sourceId, target.id, attempt.text, key) }
                if (state.identity?.id == attempt.accountId && state.forwardText == attempt)
                    state = state.copy(forwardText = null, notice = "Message forwarded.")
            } catch (failure: ApiFailure) {
                when {
                    failure.status == 401 -> throw failure
                    failure.code == "FORWARD_SOURCE_CHANGED" || failure.code == "FORWARD_KEY_CONFLICT" ||
                        failure.status == 403 || failure.status == 404 -> state = state.copy(forwardText = null,
                            notice = "Forward not confirmed. Refresh the destination before trying again.")
                    else -> if (state.forwardText == attempt) state = state.copy(forwardText = attempt.copy(uncertain = true),
                        notice = "Forward not confirmed. Retry uses the original key.")
                }
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (_: Exception) {
                if (state.forwardText == attempt) state = state.copy(forwardText = attempt.copy(uncertain = true),
                    notice = "Forward not confirmed. Retry uses the original key.")
            }
        }
    }

    fun closeForward() {
        if (state.busy) return
        val selection = state.forwardText ?: return
        state = state.copy(forwardText = null,
            notice = if (selection.attempted) "Local retry forgotten. Check the destination; a server copy may exist." else null)
    }

    fun chooseReply(messageId: String) {
        if (state.busy || state.cachedHistory || state.mediaDraft != null || hasRawRetry() || state.room == null || state.room?.canPost != true) return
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
            if (changed) {
                schedulePending(accountId)
                syncQueue(api)
            } else {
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

    fun previewAudioVideo(messageId: String, attachmentId: String) {
        val account = state.identity?.id ?: return
        val roomId = state.room?.id ?: return
        if (state.busy || state.cachedHistory || !foreground || calls.state.call != null || playback != null) return
        val message = state.messages.firstOrNull { it.id == messageId && !it.deleted } ?: return
        val attachment = message.privateAttachments.singleOrNull {
            it.id == attachmentId && it.type in setOf("audio", "video")
        } ?: return
        val target = AttachmentTarget(account, roomId, messageId, attachment)
        work { client ->
            val bytes = withContext(Dispatchers.IO) { client.readPrivateAttachment(account, attachment).bytes }
            if (target.matches(state.identity?.id, state.room?.id, state.messages)
                && foreground && !state.cachedHistory && calls.state.call == null) {
                playback = AttachmentPlayback(target, bytes)
            } else bytes.fill(0)
        }
    }

    fun closePlayback() {
        val old = playback
        playback = null
        old?.source?.close()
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

    fun beginVoiceRecording(expectedAccount: String, expectedRoom: String) {
        val app = getApplication<Application>()
        if (state.identity?.id != expectedAccount || state.room?.id != expectedRoom || state.room?.canPost != true ||
            state.busy || state.cachedHistory || !foreground || state.mediaDraft != null || state.mediaRetryUnavailable || hasRawRetry() || state.replyTarget != null ||
            pendingPicker != null || pendingExport != null || voiceDraft != null || calls.state.call != null ||
            androidx.core.content.ContextCompat.checkSelfPermission(app, android.Manifest.permission.RECORD_AUDIO) !=
                android.content.pm.PackageManager.PERMISSION_GRANTED) return
        val control = VoiceRecordingControl()
        voiceControl = control
        state = state.copy(voiceRecording = true, voiceRecordingSeconds = 0)
        work {
            try {
                val recording = withContext(Dispatchers.IO) {
                    recordVoice(control) { elapsed -> viewModelScope.launch {
                        if (voiceControl === control) state = state.copy(voiceRecordingSeconds = elapsed)
                    } }
                }
                if (recording != null) {
                    if (control.mode != VoiceRecordingControl.Mode.CANCEL && state.identity?.id == expectedAccount &&
                        state.room?.id == expectedRoom && foreground && calls.state.call == null) {
                        voiceDraft = VoiceDraft(expectedAccount, expectedRoom, recording.first, recording.second)
                        state = state.copy(notice = "Recording ready on this device. Attach it or discard it.")
                    } else recording.first.fill(0)
                } else if (control.mode != VoiceRecordingControl.Mode.CANCEL)
                    state = state.copy(notice = "Recording was too short. Try again.")
            } catch (cancelled: CancellationException) { throw cancelled }
            catch (_: Exception) { state = state.copy(notice = "Could not record audio. Check microphone access.") }
            finally {
                if (voiceControl === control) {
                    voiceControl = null
                    state = state.copy(voiceRecording = false, voiceRecordingSeconds = 0)
                }
            }
        }
    }

    fun stopVoiceRecording() { voiceControl?.stop() }

    fun voicePermissionDenied(expectedAccount: String, expectedRoom: String) {
        if (state.identity?.id == expectedAccount && state.room?.id == expectedRoom)
            state = state.copy(notice = "Microphone permission denied.")
    }

    fun discardVoice() {
        voiceControl?.cancel()
        voiceDraft?.clear()
        voiceDraft = null
    }

    private fun clearMediaRecovery(account: String) {
        try { mediaReceipts.clear(account) } finally { rawUploads.clear(account) }
    }

    private fun clearAllMediaRecovery() {
        try { mediaReceipts.clearAll() } finally { rawUploads.clearAll() }
    }

    private fun hasRawRetry() = state.rawRetry != null || state.rawRetryUnavailable

    private suspend fun saveRawSource(raw: RawUpload, generation: Long): Boolean {
        try {
            withContext(Dispatchers.IO) { rawUploads.save(raw, generation) }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            if (raw.info.matches(state.identity?.id, state.room?.id)) state = state.copy(rawRetryUnavailable = true,
                notice = "Could not safely save the encrypted upload source. Refresh or discard the local retry before choosing another file.")
            return false
        }
        if (raw.info.matches(state.identity?.id, state.room?.id) && rawUploads.generation(raw.info.accountId) == generation) {
            state = state.copy(rawRetry = raw.info, rawRetryUnavailable = false)
            return true
        }
        return false
    }

    private suspend fun clearCancelledRaw(account: String, room: String, generation: Long) {
        val cleared = withContext(Dispatchers.IO) {
            runCatching { rawUploads.removeIfCurrent(account, room, generation) }.getOrDefault(false)
        }
        if (state.identity?.id == account && state.room?.id == room) state = state.copy(rawRetry = null,
            rawRetryUnavailable = !cleared, notice = if (cleared) "Upload cancelled. No attachment was sent."
            else "Upload cancelled without sending. Local copy cleanup was not confirmed; discard the retry.")
    }

    fun attachVoiceRecording() {
        val draft = voiceDraft ?: return
        if (state.busy || !foreground || state.cachedHistory || state.room?.canPost != true ||
            state.mediaDraft != null || state.mediaRetryUnavailable || hasRawRetry() || state.replyTarget != null || calls.state.call != null ||
            !draft.matches(state.identity?.id, state.room?.id)) return
        lateinit var control: MediaUploadControl
        control = MediaUploadControl { progress -> viewModelScope.launch {
            if (activeUpload === control && !control.cancelled) state = state.copy(mediaUploadProgress = progress)
        } }
        activeUpload = control
        state = state.copy(mediaUploading = true, mediaUploadProgress = null, mediaUploadCancelling = false)
        // Copy before I/O so revocation/background can wipe the visible draft independently.
        val bytes = draft.bytes.copyOf()
        val generation = mediaReceipts.generation(draft.accountId)
        val rawGeneration = rawUploads.generation(draft.accountId)
        work { client ->
            try {
                val raw = RawUpload(RawUploadInfo(draft.accountId, draft.roomId, "voice-message.wav", "audio/wav", bytes.size), bytes)
                if (!saveRawSource(raw, rawGeneration)) return@work
                control.checkActive()
                val uploaded = withContext(Dispatchers.IO) {
                    client.uploadPrivateDraft(draft.accountId, draft.roomId, raw.info.filename, raw.info.mime, bytes, control)
                }
                if (!control.cancelled && voiceDraft === draft && draft.matches(state.identity?.id, state.room?.id)
                    && foreground && state.room?.canPost == true) {
                    val saved = retainUploadedDraft(client, uploaded, generation, rawGeneration, control)
                    if (saved) discardVoice()
                } else {
                    withContext(Dispatchers.IO) { runCatching { client.discardPrivateDraft(uploaded) } }
                    if (control.cancelled) clearCancelledRaw(draft.accountId, draft.roomId, rawGeneration)
                }
            } catch (_: UploadCancelled) {
                clearCancelledRaw(draft.accountId, draft.roomId, rawGeneration)
            } finally {
                bytes.fill(0)
                if (activeUpload === control) {
                    activeUpload = null
                    state = state.copy(mediaUploading = false, mediaUploadProgress = null, mediaUploadCancelling = false)
                }
            }
        }
    }

    fun beginMediaPicker(): Boolean {
        if (state.cachedHistory) return false
        val account = state.identity?.id ?: return false
        val room = state.room?.takeIf { it.canPost } ?: return false
        if (state.busy || state.mediaDraft != null || state.mediaRetryUnavailable || hasRawRetry() || voiceDraft != null || state.replyTarget != null || pendingPicker != null || pendingExport != null) return false
        pendingPicker = account to room.id
        return true
    }

    fun beginCameraCapture(expectedAccount: String, expectedRoom: String): Uri? {
        if (state.identity?.id != expectedAccount || state.room?.id != expectedRoom || pendingCamera != null ||
            !beginMediaPicker()) return null
        return try {
            cameraStore.create(expectedAccount, expectedRoom).also { pendingCamera = it }.uri
        } catch (_: Exception) {
            pendingPicker = null
            state = state.copy(notice = "Could not prepare a private camera file.")
            null
        }
    }

    fun cameraPermissionDenied(expectedAccount: String, expectedRoom: String) {
        if (state.identity?.id == expectedAccount && state.room?.id == expectedRoom)
            state = state.copy(notice = "Camera permission denied. You can still attach an existing file.")
    }

    private fun discardCameraCapture() {
        pendingCamera?.let(cameraStore::remove)
        pendingCamera = null
    }

    fun finishCameraCapture(taken: Boolean) {
        val capture = pendingCamera ?: return
        pendingCamera = null
        if (!taken || !capture.matches(state.identity?.id, state.room?.id)) {
            pendingPicker = null
            cameraStore.remove(capture)
            return
        }
        selectMediaInternal(capture.uri) { cameraStore.remove(capture) }
    }

    // The encrypted upload ticket replaces the protected raw source after
    // upload confirmation, before the user chooses Send.
    private suspend fun retainUploadedDraft(client: VirexoApi, draft: PrivateDraft, generation: Long,
        rawGeneration: Long, control: MediaUploadControl): Boolean {
        val selected = MediaDraftState(draft)
        fun current() = selected.matches(state.identity?.id, state.room?.id) && state.room?.canPost == true &&
            mediaReceipts.generation(draft.accountId) == generation
        if (!current() || control.cancelled) {
            withContext(Dispatchers.IO) { runCatching { client.discardPrivateDraft(draft) } }
            if (control.cancelled) clearCancelledRaw(draft.accountId, draft.conversationId, rawGeneration)
            return false
        }
        try {
            withContext(Dispatchers.IO) { mediaReceipts.save(selected, generation) }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            withContext(Dispatchers.IO) { runCatching { client.discardPrivateDraft(draft) } }
            if (current()) state = state.copy(mediaRetryUnavailable = true,
                notice = "Could not safely retain the uploaded attachment. Refresh before choosing another file.")
            return false
        }
        if (control.cancelled) {
            val removed = if (mediaReceipts.generation(draft.accountId) == generation) withContext(Dispatchers.IO) {
                val cleared = runCatching { mediaReceipts.remove(draft.accountId, draft.conversationId) }.isSuccess
                val rawCleared = runCatching { rawUploads.removeIfCurrent(draft.accountId, draft.conversationId, rawGeneration) }.getOrDefault(false)
                runCatching { client.discardPrivateDraft(draft) }
                cleared && rawCleared
            } else true
            if (current()) state = state.copy(mediaRetryUnavailable = !removed, rawRetry = null, rawRetryUnavailable = !removed, notice =
                if (removed) "Upload cancelled. No attachment was sent."
                else "Upload cancelled without sending; local retry cleanup was not confirmed. Forget the saved retry.")
            return false
        }
        val rawCleared = withContext(Dispatchers.IO) {
            runCatching { rawUploads.removeIfCurrent(draft.accountId, draft.conversationId, rawGeneration) }.getOrDefault(false)
        }
        // Keep the encrypted ticket on a normal activity background or navigation.
        // Authoritative account or room revocation clears it via the existing store.
        if (current()) state = state.copy(mediaDraft = selected, rawRetry = null, rawRetryUnavailable = false,
            notice = if (rawCleared) "Attachment ready. Its encrypted upload ticket is saved until you send or remove it."
            else "Attachment ready; local source cleanup is pending. Sending or removing will retry cleanup.")
        return true
    }

    fun selectMedia(uri: Uri?) = selectMediaInternal(uri)

    private fun selectMediaInternal(uri: Uri?, cleanup: () -> Unit = {}) {
        val scope = pendingPicker
        pendingPicker = null
        if (uri == null || scope == null) { cleanup(); return }
        val (account, roomId) = scope
        val generation = mediaReceipts.generation(account)
        val rawGeneration = rawUploads.generation(account)
        if (state.identity?.id != account || state.room?.id != roomId || state.room?.canPost != true) { cleanup(); return }
        if (state.busy || state.mediaDraft != null || hasRawRetry() || state.replyTarget != null) {
            state = state.copy(notice = "The chat changed while choosing a file. Choose it again.")
            cleanup()
            return
        }
        if (uri.scheme != "content") {
            state = state.copy(notice = "Choose a file from the Android document picker.")
            cleanup()
            return
        }
        val control = newUploadControl(account, roomId)
        work { client ->
            var source: RawUpload? = null
            try {
                val raw = withContext(Dispatchers.IO) {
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
                        ?: throw IllegalArgumentException("Could not read the selected file."), size, control::checkActive)
                    RawUpload(RawUploadInfo(account, roomId, filename, mime, bytes.size), bytes)
                }
                source = raw
                if (!saveRawSource(raw, rawGeneration)) return@work
                uploadSavedRaw(client, raw, generation, rawGeneration, control)
            } catch (_: UploadCancelled) {
                clearCancelledRaw(account, roomId, rawGeneration)
            } catch (failure: IllegalArgumentException) {
                if (state.identity?.id == account && state.room?.id == roomId)
                    state = state.copy(notice = failure.message ?: "Cannot attach this file.")
            } finally {
                source?.clear()
                cleanup()
                finishUpload(control)
            }
        }
    }

    private fun newUploadControl(account: String, room: String): MediaUploadControl {
        lateinit var control: MediaUploadControl
        control = MediaUploadControl { progress ->
            viewModelScope.launch {
                if (activeUpload === control && !control.cancelled && state.identity?.id == account && state.room?.id == room)
                    state = state.copy(mediaUploadProgress = progress)
            }
        }
        activeUpload = control
        state = state.copy(mediaUploading = true, mediaUploadProgress = null, mediaUploadCancelling = false)
        return control
    }

    private fun finishUpload(control: MediaUploadControl) {
        if (activeUpload === control) {
            activeUpload = null
            state = state.copy(mediaUploading = false, mediaUploadProgress = null, mediaUploadCancelling = false)
        }
    }

    private suspend fun uploadSavedRaw(client: VirexoApi, raw: RawUpload, generation: Long, rawGeneration: Long,
        control: MediaUploadControl) {
        val info = raw.info
        control.checkActive()
        if (!info.matches(state.identity?.id, state.room?.id) || state.room?.canPost != true ||
            mediaReceipts.generation(info.accountId) != generation || rawUploads.generation(info.accountId) != rawGeneration) return
        val uploaded = withContext(Dispatchers.IO) {
            client.uploadPrivateDraft(info.accountId, info.roomId, info.filename, info.mime, raw.bytes, control)
        }
        if (control.cancelled) {
            withContext(Dispatchers.IO) { runCatching { client.discardPrivateDraft(uploaded) } }
            throw UploadCancelled()
        }
        retainUploadedDraft(client, uploaded, generation, rawGeneration, control)
    }

    fun retryRawUpload() {
        val info = state.rawRetry ?: return
        if (state.busy || state.cachedHistory || !foreground || state.mediaDraft != null || state.mediaRetryUnavailable ||
            state.rawRetryUnavailable || state.replyTarget != null || state.room?.canPost != true || !info.matches(state.identity?.id, state.room?.id)) return
        val generation = mediaReceipts.generation(info.accountId)
        val rawGeneration = rawUploads.generation(info.accountId)
        val control = newUploadControl(info.accountId, info.roomId)
        work { client ->
            var source: RawUpload? = null
            try {
                // Confirm current access before retrieving local bytes, then the actual upload
                // endpoint independently checks authorization again.
                val details = try { withContext(Dispatchers.IO) { client.conversationDetails(info.accountId, info.roomId) } }
                catch (failure: ApiFailure) {
                    if (failure.status in setOf(403, 404)) {
                        rawUploads.markRevoked(info.accountId, info.roomId)
                        withContext(Dispatchers.IO) { runCatching { rawUploads.removeRevoked(info.accountId, info.roomId) } }
                    }
                    throw failure
                }
                if (!details.canPost || !info.matches(state.identity?.id, state.room?.id)) {
                    state = state.copy(rawRetry = null, notice = "Posting access is unavailable. Refresh the conversation.")
                    return@work
                }
                val raw = try {
                    withContext(Dispatchers.IO) {
                        check(rawUploads.generation(info.accountId) == rawGeneration)
                        checkNotNull(rawUploads.read(info.accountId, info.roomId))
                    }
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    state = state.copy(rawRetry = null, rawRetryUnavailable = true,
                        notice = "Could not open the encrypted upload source. Refresh or discard the local copy.")
                    return@work
                }
                source = raw
                if (raw.info != info) {
                    state = state.copy(rawRetry = null, rawRetryUnavailable = true, notice = "Upload source changed; refresh before retrying.")
                    return@work
                }
                uploadSavedRaw(client, raw, generation, rawGeneration, control)
                if (state.mediaDraft != null && voiceDraft != null) discardVoice()
            } catch (_: UploadCancelled) {
                clearCancelledRaw(info.accountId, info.roomId, rawGeneration)
            } finally {
                source?.clear()
                finishUpload(control)
            }
        }
    }

    fun discardRawUpload() {
        val account = state.identity?.id ?: return
        val room = state.room?.id ?: return
        if (state.busy || state.cachedHistory || !hasRawRetry() || state.mediaDraft != null) return
        work {
            withContext(Dispatchers.IO) { rawUploads.remove(account, room) }
            if (state.identity?.id == account && state.room?.id == room) {
                if (voiceDraft?.matches(account, room) == true) discardVoice()
                state = state.copy(rawRetry = null, rawRetryUnavailable = false, notice = "Local upload copy discarded. No new attachment was sent.")
            }
        }
    }

    fun cancelMediaUpload() {
        val active = activeUpload ?: return
        if (!state.mediaUploading || active.cancelled) return
        state = state.copy(mediaUploadCancelling = true)
        active.cancel()
    }

    fun removeMedia() {
        val selected = state.mediaDraft ?: return
        if (!selected.matches(state.identity?.id, state.room?.id) || state.busy) return
        if (selected.attempt != null) {
            // An ambiguous send may already be committed. Never claim this removes a sent message.
            work {
                withContext(Dispatchers.IO) {
                    rawUploads.remove(selected.draft.accountId, selected.draft.conversationId)
                    mediaReceipts.remove(selected.draft.accountId, selected.draft.conversationId)
                }
                if (state.mediaDraft == selected) state = state.copy(mediaDraft = null, mediaRetryUnavailable = false, rawRetry = null, rawRetryUnavailable = false, composer = "",
                    notice = "Local retry discarded. Refresh messages to check whether it was sent.")
            }
            return
        }
        work { client ->
            withContext(Dispatchers.IO) {
                try { client.discardPrivateDraft(selected.draft) }
                catch (failure: ApiFailure) { if (failure.status !in setOf(404, 410)) throw failure }
                rawUploads.remove(selected.draft.accountId, selected.draft.conversationId)
                mediaReceipts.remove(selected.draft.accountId, selected.draft.conversationId)
            }
            if (state.mediaDraft == selected) state = state.copy(mediaDraft = null, mediaRetryUnavailable = false)
        }
    }

    fun forgetUnavailableMediaRetry() {
        val account = state.identity?.id ?: return
        val room = state.room?.id ?: return
        if (state.busy || !state.mediaRetryUnavailable || state.cachedHistory) return
        work {
            withContext(Dispatchers.IO) { rawUploads.remove(account, room); mediaReceipts.remove(account, room) }
            if (state.identity?.id == account && state.room?.id == room) {
                state = state.copy(mediaRetryUnavailable = false, rawRetry = null, rawRetryUnavailable = false,
                    notice = "Local retry discarded. Refresh messages to check whether it was sent.")
            }
        }
    }

    private fun sendMedia(room: Chat, account: Identity, selected: MediaDraftState) {
        if (!selected.matches(account.id, room.id) || state.busy || state.replyTarget != null) return
        if (selected.attempt == null && !selected.draft.expiresAt.isAfter(java.time.Instant.now())) {
            state = state.copy(notice = "This unsent upload expired. Remove it and choose the file again.")
            return
        }
        val prepared = selected.prepare(state.composer)
        val attempt = checkNotNull(prepared.attempt)
        work { client ->
            if (!selected.matches(state.identity?.id, state.room?.id) || state.mediaDraft != selected || state.room?.canPost != true) return@work
            // Preserve the exact claim ticket, caption and idempotency key before any network write.
            val generation = mediaReceipts.generation(account.id)
            try {
                withContext(Dispatchers.IO) {
                    mediaReceipts.save(prepared, generation)
                    rawUploads.remove(account.id, room.id)
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                if (selected.matches(state.identity?.id, state.room?.id) && state.mediaDraft == selected) {
                    state = state.copy(mediaDraft = null, mediaRetryUnavailable = true,
                        notice = "Could not safely confirm the stored attachment retry. No send was attempted. Refresh to recover it.")
                }
                return@work
            }
            if (!selected.matches(state.identity?.id, state.room?.id) || state.mediaDraft != selected || state.room?.canPost != true ||
                mediaReceipts.generation(account.id) != generation) return@work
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
                    state = state.copy(room = null, forwardText = null, reportDraft = null, syncedDraft = null, draftSyncNotice = null, cachedHistory = false, cachedAt = null, groupState = null, threadState = null, pollState = null, searchState = null, galleryState = null, muteState = null, directContactState = null, mediaDraft = null, mediaRetryUnavailable = false, rawRetry = null, rawRetryUnavailable = false, imagePreview = null, reactionUncertain = emptySet(), messages = emptyList(),
                        olderCursor = null, unreadCount = null, replyTarget = null, composer = "")
                    throw check
                }
                if (state.mediaDraft == prepared) state = state.copy(
                    notice = "Attachment send was not confirmed. Check the conversation before retrying or forgetting it.")
                return@work
            }
            // The server confirmed the exact message. Do not send a new key if cleanup fails.
            val removed = withContext(Dispatchers.IO) { runCatching { mediaReceipts.remove(account.id, room.id) }.isSuccess }
            if (state.identity?.id == account.id && state.room?.id == room.id && state.mediaDraft == prepared) {
                stopTyping()
                state = state.copy(mediaDraft = null, mediaRetryUnavailable = !removed, composer = "",
                    notice = if (removed) null else "Attachment sent. The saved retry could not be removed; forget the local retry.")
                if (removed) loadRoom(client, room)
            }
        }
    }

    fun send() {
        if (hasRawRetry() || state.mediaRetryUnavailable) return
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
            schedulePending(account.id)
            stopTyping()
            state = state.copy(composer = "", replyTarget = null)
            syncQueue(api)
            loadRoom(api, room)
        }
    }

    fun logout() = work { api ->
        discardVoice()
        closePlayback()
        discardCameraCapture()
        pendingPicker = null
        pendingExport = null
        pendingGalleryExport = null
        calls.hangup()
        calls.reset()
        val accountId = state.identity?.id
        NativePush.clearLocal(getApplication<Application>())
        accountId?.let { OutboxWork.cancel(getApplication<Application>(), it) }
        try {
            withContext(Dispatchers.IO) {
                try {
                    if (accountId != null) {
                        try { historyCache.clear(accountId) } finally { try { clearMediaRecovery(accountId) } finally { store.discardAccount(accountId) } }
                    }
                } finally {
                    api.logout()
                }
            }
        } finally { state = ChatUi() }
    }

    private suspend fun schedulePending(accountId: String) {
        if (withContext(Dispatchers.IO) { store.pendingCount(accountId) } > 0 && state.identity?.id == accountId) {
            OutboxWork.enqueue(getApplication<Application>(), accountId)
        }
    }

    private suspend fun syncQueue(api: VirexoApi) {
        val accountId = state.identity?.id ?: return
        val result = withContext(Dispatchers.IO) { store.drain(accountId, api::sendQueuedText) }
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

    private fun cacheEligible(failure: Exception) =
        failure is java.io.IOException || failure is ApiFailure && (failure.status in 500..599 || failure.status == 408 || failure.status == 429)

    private suspend fun loadInbox(api: VirexoApi) {
        val accountId = state.identity?.id ?: return
        val generation = historyCache.generation(accountId)
        val chats = try { withContext(Dispatchers.IO) { api.conversations(accountId) } }
        catch (failure: Exception) {
            if (!cacheEligible(failure)) throw failure
            val cached = withContext(Dispatchers.IO) { historyCache.inbox(accountId) } ?: throw failure
            if (state.identity?.id == accountId) state = state.copy(chats = cached, cachedInbox = true,
                notice = "Offline chat list saved on this device. Access will be rechecked online.")
            return
        }
        if (state.identity?.id == accountId) {
            state = state.copy(chats = chats, cachedInbox = false, groupCreateUncertain = false)
            withContext(Dispatchers.IO) { runCatching { historyCache.saveInbox(accountId, chats, generation) } }
        }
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
        if (state.cachedHistory) return
        val account = state.identity?.id ?: return
        val room = state.room ?: return
        val message = state.messages.firstOrNull { it.id == messageId } ?: return
        if (!MessageActionPolicy.canSetPin(account, room, message)) return
        mutateMessage(room, account) { client -> client.setPinned(account, messageId, !message.pinned) }
    }

    fun reactToMessage(messageId: String, emoji: String) {
        if (state.cachedHistory) return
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
        if (state.cachedHistory) return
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
        if (state.cachedHistory) return
        val accountId = state.identity?.id ?: return
        val room = state.room ?: return
        val original = state.messages.firstOrNull { it.id == messageId && it.senderId == accountId && !it.deleted } ?: return
        val content = text.trim().takeIf { it.isNotEmpty() && it.length <= 2000 && it != original.content } ?: return
        mutateMessage(room, accountId) { api -> api.editText(accountId, messageId, content) }
    }

    fun deleteMessage(messageId: String) {
        if (state.cachedHistory) return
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
                    state = state.copy(room = null, forwardText = null, reportDraft = null, syncedDraft = null, draftSyncNotice = null, cachedHistory = false, cachedAt = null, groupState = null, threadState = null, pollState = null, searchState = null, galleryState = null, muteState = null, directContactState = null, mediaDraft = null, mediaRetryUnavailable = false, rawRetry = null, rawRetryUnavailable = false, imagePreview = null, reactionUncertain = emptySet(), messages = emptyList(), olderCursor = null,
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
        val generation = historyCache.generation(accountId)
        val retryGeneration = mediaReceipts.generation(accountId)
        val rawGeneration = rawUploads.generation(accountId)
        val (details, page) = try {
            withContext(Dispatchers.IO) {
                api.conversationDetails(accountId, room.id) to api.messagePage(room.id, expectedAccountId = accountId)
            }
        } catch (failure: Exception) {
            if (failure is ApiFailure && failure.status in setOf(403, 404)) {
                mediaReceipts.markRevoked(accountId, room.id)
                rawUploads.markRevoked(accountId, room.id)
                withContext(Dispatchers.IO) {
                    runCatching { mediaReceipts.removeRevoked(accountId, room.id) }
                    runCatching { rawUploads.removeRevoked(accountId, room.id) }
                }
            }
            if (!cacheEligible(failure) || state.mediaDraft != null) throw failure
            val cached = withContext(Dispatchers.IO) { historyCache.history(accountId, room.id) } ?: throw failure
            if (state.identity?.id == accountId && state.room?.id == room.id) {
                stopTyping()
                state = state.copy(room = cached.room, messages = cached.messages, cachedHistory = true,
                    cachedAt = cached.savedAt, replyTarget = null, imagePreview = null, mediaRetryUnavailable = false, rawRetry = null, rawRetryUnavailable = false, reactionUncertain = emptySet(),
                    olderCursor = null, unreadCount = null, typingUsers = emptySet(), groupState = null,
                    threadState = null, pollState = null, searchState = null, galleryState = null, muteState = null,
                    notice = "Offline text copy. Access and updates will be checked when you reconnect.")
            }
            return
        }
        if (state.identity?.id != accountId || state.room?.id != room.id) return
        val recovery = if (details.canPost && state.mediaDraft == null) withContext(Dispatchers.IO) {
            runCatching {
                check(mediaReceipts.revalidateRoom(accountId, room.id, retryGeneration))
                mediaReceipts.read(accountId, room.id)
            }
        } else Result.success(null)
        if (state.identity?.id != accountId || state.room?.id != room.id ||
            mediaReceipts.generation(accountId) != retryGeneration) return
        val restoredMedia = recovery.getOrNull()
        val rawRecovery = if (details.canPost && state.mediaDraft == null && recovery.isSuccess && restoredMedia == null) {
            withContext(Dispatchers.IO) {
                runCatching {
                    check(rawUploads.revalidate(accountId, room.id, rawGeneration))
                    rawUploads.info(accountId, room.id)
                }
            }
        } else Result.success(null)
        if (state.identity?.id != accountId || state.room?.id != room.id ||
            rawUploads.generation(accountId) != rawGeneration || mediaReceipts.generation(accountId) != retryGeneration) return
        val target = state.replyTarget
        val updatedTarget = target?.let { selected -> page.messages.firstOrNull { it.id == selected.id } }
        // Drop earlier cached pages (including old reply previews) on fresh authorization.
        state = state.copy(room = details, messages = page.messages, replyTarget = if (restoredMedia != null || rawRecovery.getOrNull() != null) null else updatedTarget,
            cachedHistory = false, cachedAt = null,
            reactionUncertain = emptySet(),
            mediaDraft = state.mediaDraft?.takeIf { details.canPost && it.matches(accountId, room.id) } ?: restoredMedia,
            mediaRetryUnavailable = recovery.isFailure,
            rawRetry = rawRecovery.getOrNull(), rawRetryUnavailable = rawRecovery.isFailure,
            composer = restoredMedia?.attempt?.caption ?: state.composer,
            imagePreview = state.imagePreview?.takeIf { it.target.matches(accountId, room.id, page.messages) },
            olderCursor = page.next, unreadCount = page.unreadCount,
            latestRevision = state.latestRevision + if (scrollToLatest) 1 else 0,
            notice = when {
                recovery.isFailure -> "Could not open the saved attachment retry. Refresh or forget the local retry."
                restoredMedia?.attempt != null -> "Recovered an unconfirmed attachment send. Retry with the same key or forget it."
                restoredMedia != null && !restoredMedia.draft.expiresAt.isAfter(java.time.Instant.now()) ->
                    "Recovered an expired unsent attachment. Remove it and choose the file again."
                restoredMedia != null -> "Recovered an uploaded attachment. Send or remove it; no message was sent."
                rawRecovery.isFailure -> "Could not open the encrypted upload source. Refresh or discard it."
                rawRecovery.getOrNull() != null -> "Recovered an unfinished upload. Retry explicitly or discard the local copy."
                target != null && updatedTarget == null -> "Reply target is no longer loaded. Your text is retained; select the target again."
                else -> state.notice
            })
        withContext(Dispatchers.IO) { runCatching { historyCache.saveRoom(accountId, details, page.messages, generation) } }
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
                if (failure.status in setOf(401, 403) || failure.status == 404 && state.room != null) {
                    state.identity?.id?.let { account -> withContext(Dispatchers.IO) { runCatching { historyCache.clear(account) } } }
                    state = state.copy(cacheEnabled = false, cachedHistory = false, cachedAt = null,
                        chats = if (state.cachedInbox) emptyList() else state.chats, cachedInbox = false)
                }
                if (failure.status == 401 && failure.code != "SESSION_STORAGE_FAILED") {
                    state.identity?.id?.let { account -> withContext(Dispatchers.IO) { runCatching { clearMediaRecovery(account) } } }
                }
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
                        communityState = null, savedRows = null, savedCursor = null,
                        room = null, forwardText = null, reportDraft = null, syncedDraft = null, draftSyncNotice = null, cachedHistory = false, cachedAt = null, groupState = null, threadState = null, pollState = null, searchState = null, galleryState = null, muteState = null, directContactState = null, mediaDraft = null, mediaRetryUnavailable = false, rawRetry = null, rawRetryUnavailable = false, imagePreview = null, reactionUncertain = emptySet(), messages = emptyList(), composer = "", replyTarget = null, olderCursor = null, unreadCount = null,
                        notice = "This action or conversation is not available. Refresh the inbox.",
                    )
                    429 -> state.copy(notice = "Too many attempts. Wait before trying again.")
                    503 -> state.copy(notice = if (state.emailCodeMode) "Email-code sign-in is unavailable. Use your password or retry later."
                        else "The service is temporarily unavailable. Try again.")
                    else -> state.copy(notice = "The server rejected the request. Try again.")
                    }
                }
                state = copy.copy(groupPushMode = null, incomingCallPush = null, galleryState = copy.galleryState?.clear(), muteState = null, directContactState = null, blockedContactWindow = null, groupState = copy.groupState?.clear(), threadState = copy.threadState?.clear(),
                    pollState = copy.pollState?.clear(), communityState = copy.communityState?.let { it.copy(management = it.management?.clear()) })
            } catch (_: Exception) {
                state = state.copy(groupPushMode = null, incomingCallPush = null, notice = "Could not contact the server. Check your connection and retry.",
                    searchState = state.searchState?.invalidate(), galleryState = state.galleryState?.clear(), muteState = null, directContactState = null, blockedContactWindow = null, groupState = state.groupState?.clear(),
                    threadState = state.threadState?.clear(), pollState = state.pollState?.clear(),
                    communityState = state.communityState?.let { it.copy(channels = null, management = it.management?.clear()) },
                    savedRows = if (state.savedOpen) null else state.savedRows,
                    savedCursor = if (state.savedOpen) null else state.savedCursor)
            } finally {
                state = state.copy(busy = false)
                if (state.identity == null) { discardVoice(); closePlayback(); discardCameraCapture(); pendingPicker = null; pendingExport = null; pendingGalleryExport = null; googleLinkPassword = null; calls.reset(); stopRealtime() }
                else if (foreground) {
                    beginRealtime()
                    scheduleLiveRefresh()
                }
            }
        }
    }
}
