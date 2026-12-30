package com.virexo.app

import android.os.Bundle
import android.os.SystemClock
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.Image
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.ContextCompat
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewmodel.compose.viewModel
import com.virexo.transport.LoginSession
import com.virexo.transport.ReportTarget
import kotlinx.coroutines.delay
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

class MainActivity : ComponentActivity() {
    private val chatModel: ChatViewModel by viewModels()

    override fun onStart() {
        super.onStart()
        chatModel.setForeground(true)
    }

    override fun onStop() {
        chatModel.setForeground(false)
        super.onStop()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            val color = if (isSystemInDarkTheme()) darkColorScheme() else lightColorScheme()
            MaterialTheme(colorScheme = color) { VirexoScreen(chatModel) }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun VirexoScreen(model: ChatViewModel = viewModel()) {
    val ui = model.state
    val playback = model.playback
    val recording = model.voiceDraft
    LaunchedEffect(recording, ui.identity?.id, ui.room?.id, model.calls.state.call) {
        if (model.calls.state.call != null || recording != null && !recording.matches(ui.identity?.id, ui.room?.id))
            model.discardVoice()
    }
    val playbackAllowed = playback?.target?.matches(ui.identity?.id, ui.room?.id, ui.messages) == true &&
        !ui.cachedHistory && model.calls.state.call == null
    LaunchedEffect(playback, playbackAllowed) {
        if (playback != null && !playbackAllowed) model.closePlayback()
    }
    if (playback != null && playbackAllowed) PrivatePlaybackDialog(playback, model::closePlayback)
    GoogleCredentialFlow(ui, model)
    LaunchedEffect(ui.identity, ui.restoreLocked, ui.busy, ui.googleCapabilitiesChecked, ui.accountAccessMode) {
        if (ui.identity == null && !ui.restoreLocked && !ui.busy && !ui.googleCapabilitiesChecked && ui.accountAccessMode == null) model.refreshGoogleAvailability()
    }
    BackHandler(enabled = !ui.busy && (ui.room != null || ui.callHistoryOpen || ui.profileOpen || ui.cacheSettingsOpen || ui.pushSettingsOpen || ui.googleSettingsOpen || ui.devicesOpen || ui.emailCodeMode || ui.accountAccessMode != null || ui.queueOpen || ui.savedOpen || ui.communityState != null || ui.directoryMode != null)) {
        when {
            ui.callHistoryOpen -> model.closeCallHistory()
            ui.profileOpen -> model.closeProfileSettings()
            ui.cacheSettingsOpen -> model.closeCacheSettings()
            ui.pushSettingsOpen -> model.closePushSettings()
            ui.googleSettingsOpen -> model.closeGoogleSettings()
            ui.communityState != null -> model.closeCommunities()
            ui.threadState != null -> model.closeThread()
            ui.pollState != null -> model.closePolls()
            ui.groupState != null -> model.closeGroupManagement()
            ui.directContactState != null -> model.closeDirectContact()
            ui.muteState != null -> model.closeConversationMute()
            ui.galleryState != null -> model.closeGallery()
            ui.searchState != null -> model.closeConversationSearch()
            ui.savedOpen -> model.closeSaved()
            ui.directoryMode != null -> model.closeDirectory()
            ui.queueOpen -> model.closeQueue()
            ui.devicesOpen -> model.closeDevices()
            ui.emailCodeMode -> model.cancelEmailCode()
            ui.accountAccessMode != null -> model.closeAccountAccess()
            else -> model.backToInbox()
        }
    }
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(when {
                    ui.directoryMode == NewConversationMode.DIRECT -> "New chat"
                    ui.directoryMode == NewConversationMode.GROUP -> "New group"
                    ui.callHistoryOpen -> "Call history"
                    ui.profileOpen -> "Profile and privacy"
                    ui.cacheSettingsOpen -> "Offline history"
                    ui.pushSettingsOpen -> "Notifications"
                    ui.googleSettingsOpen -> "Sign-in methods"
                    ui.communityState != null -> ui.communityState.selected?.name ?: "Communities"
                    ui.threadState != null -> "Thread"
                    ui.pollState != null -> "Channel polls"
                    ui.groupState != null -> "Group details"
                    ui.directContactState != null -> "Direct contact"
                    ui.muteState != null -> "Chat notifications"
                    ui.galleryState != null -> "Shared media"
                    ui.searchState != null -> "Search messages"
                    ui.savedOpen -> "Saved messages"
                    ui.queueOpen -> "Pending messages"
                    ui.devicesOpen -> "Linked devices"
                    else -> ui.room?.name ?: "Virexo"
                }) },
                navigationIcon = {
                    if (ui.callHistoryOpen) TextButton(onClick = model::closeCallHistory, enabled = !ui.busy) { Text("Back") }
                    else if (ui.profileOpen) TextButton(onClick = model::closeProfileSettings, enabled = !ui.busy) { Text("Back") }
                    else if (ui.cacheSettingsOpen) TextButton(onClick = model::closeCacheSettings, enabled = !ui.busy) { Text("Back") }
                    else if (ui.pushSettingsOpen) TextButton(onClick = model::closePushSettings, enabled = !ui.busy) { Text("Back") }
                    else if (ui.googleSettingsOpen) TextButton(onClick = model::closeGoogleSettings, enabled = !ui.busy && ui.googleAttempt == null) { Text("Back") }
                    else if (ui.communityState != null) TextButton(onClick = model::closeCommunities, enabled = !ui.busy) { Text("Back") }
                    else if (ui.threadState != null) TextButton(onClick = model::closeThread, enabled = !ui.busy) { Text("Back") }
                    else if (ui.pollState != null) TextButton(onClick = model::closePolls, enabled = !ui.busy) { Text("Back") }
                    else if (ui.groupState != null) TextButton(onClick = model::closeGroupManagement, enabled = !ui.busy) { Text("Back") }
                    else if (ui.directContactState != null) TextButton(onClick = model::closeDirectContact, enabled = !ui.busy) { Text("Back") }
                    else if (ui.muteState != null) TextButton(onClick = model::closeConversationMute, enabled = !ui.busy) { Text("Back") }
                    else if (ui.galleryState != null) TextButton(onClick = model::closeGallery, enabled = !ui.busy) { Text("Back") }
                    else if (ui.searchState != null) TextButton(onClick = model::closeConversationSearch, enabled = !ui.busy) { Text("Back") }
                    else if (ui.savedOpen) TextButton(onClick = model::closeSaved, enabled = !ui.busy) { Text("Chats") }
                    else if (ui.directoryMode != null) TextButton(onClick = model::closeDirectory, enabled = !ui.busy) { Text("Chats") }
                    else if (ui.queueOpen) TextButton(onClick = model::closeQueue, enabled = !ui.busy) { Text("Back") }
                    else if (ui.devicesOpen) TextButton(onClick = model::closeDevices, enabled = !ui.busy) { Text("Chats") }
                    else if (ui.room != null) TextButton(onClick = model::backToInbox, enabled = !ui.busy) { Text("Chats") }
                },
                actions = {
                    if (ui.identity != null && ui.room == null && !ui.callHistoryOpen && !ui.profileOpen && !ui.cacheSettingsOpen && !ui.pushSettingsOpen && !ui.googleSettingsOpen && !ui.devicesOpen && !ui.queueOpen && !ui.savedOpen && ui.communityState == null && ui.directoryMode == null) {
                        TextButton(onClick = model::logout, enabled = !ui.busy) { Text("Sign out") }
                    }
                },
            )
        }
    ) { padding ->
        Column(Modifier.padding(padding).imePadding().padding(horizontal = 16.dp).fillMaxSize()) {
            if (ui.mediaUploading) {
                val percent = ui.mediaUploadProgress
                if (percent == null) LinearProgressIndicator(Modifier.fillMaxWidth())
                else LinearProgressIndicator(progress = { percent / 100f }, modifier = Modifier.fillMaxWidth())
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(when {
                        ui.mediaUploadCancelling -> "Cancelling upload…"
                        percent == null -> "Reading selected file…"
                        percent == 100 -> "Waiting for server confirmation…"
                        else -> "Uploading attachment: $percent%"
                    }, style = MaterialTheme.typography.bodySmall, modifier = Modifier.weight(1f))
                    TextButton(onClick = model::cancelMediaUpload, enabled = !ui.mediaUploadCancelling) { Text("Cancel") }
                }
            } else if (ui.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            if (ui.identity != null) Text(
                when (ui.realtimeStatus) {
                    RealtimeStatus.OFFLINE -> "Offline"
                    RealtimeStatus.CONNECTING -> "Connecting"
                    RealtimeStatus.RECONNECTING -> "Reconnecting"
                    RealtimeStatus.CONNECTED -> if (ui.room != null && ui.joinedRoomId != ui.room.id) "Connecting chat" else "Connected"
                }, style = MaterialTheme.typography.labelSmall, modifier = Modifier.padding(top = 4.dp),
            )
            if (ui.identity != null) NativeCallControls(ui, model)
            ui.notice?.let { Text(it, color = MaterialTheme.colorScheme.onSurface, modifier = Modifier.padding(vertical = 10.dp)) }
            when {
                ui.restoreLocked -> LockedSignInScreen(ui.busy, model::restoreSavedSession, model::forgetSavedSession)
                ui.identity == null && ui.accountAccessMode != null -> NativeAccountAccess(ui.accountAccessMode, ui.busy, model)
                ui.identity == null -> if (ui.emailCodeMode) {
                    EmailCodeScreen(ui, model::requestCode, model::verifyCode, model::cancelEmailCode)
                } else LoginScreen(ui.busy || ui.googleAttempt != null, model::login, model::openEmailCode, ui.googleAvailable, model::startGoogleLogin,
                    { model.openAccountAccess(AccountAccessMode.SIGN_UP) }, { model.openAccountAccess(AccountAccessMode.RECOVER) })
                ui.callHistoryOpen -> NativeCallHistoryScreen(ui, model)
                ui.profileOpen -> OwnProfileScreen(ui, model)
                ui.cacheSettingsOpen -> OfflineHistorySettings(ui, model)
                ui.pushSettingsOpen -> NativePushScreen(ui, model)
                ui.googleSettingsOpen -> GoogleAccountScreen(ui, model)
                ui.communityState != null -> CommunityDirectoryScreen(ui, model)
                ui.threadState != null -> ChannelThreadScreen(ui, model)
                ui.pollState != null -> ChannelPollScreen(ui, model)
                ui.groupState != null -> GroupManagementScreen(ui, model)
                ui.directContactState != null -> DirectContactScreen(ui, model)
                ui.muteState != null -> ConversationMuteScreen(ui, model)
                ui.galleryState != null -> SharedMediaScreen(ui, model)
                ui.searchState != null -> ConversationSearchScreen(ui, model)
                ui.savedOpen -> SavedMessagesScreen(ui, model)
                ui.directoryMode != null -> PeopleDirectoryScreen(ui, model)
                ui.queueOpen -> PendingMessagesScreen(ui, model::refresh, model::retryQueued, model::discardQueued)
                ui.devicesOpen -> DevicesScreen(ui, model::openDevices, model::revokeDevice, model::logoutAll)
                ui.room == null -> {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text("Chats", style = MaterialTheme.typography.titleLarge)
                        TextButton(onClick = model::refresh, enabled = !ui.busy) { Text("Refresh") }
                    }
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        TextButton(onClick = model::openDevices, enabled = !ui.busy) { Text("Linked devices") }
                        TextButton(onClick = model::openQueue, enabled = !ui.busy) { Text("Queue (${ui.queuedCount})") }
                    }
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Button(onClick = { model.openDirectory(NewConversationMode.DIRECT) }, enabled = !ui.busy,
                            modifier = Modifier.weight(1f)) { Text("New chat") }
                        OutlinedButton(onClick = { model.openDirectory(NewConversationMode.GROUP) },
                            enabled = !ui.busy && !ui.groupCreateUncertain, modifier = Modifier.weight(1f)) { Text("New group") }
                    }
                    Row {
                        TextButton(onClick = model::openGoogleSettings, enabled = !ui.busy) { Text("Sign-in methods") }
                        TextButton(onClick = model::openPushSettings, enabled = !ui.busy) { Text("Notifications") }
                    }
                    Row {
                        TextButton(onClick = model::openSaved, enabled = !ui.busy) { Text("Saved messages") }
                        TextButton(onClick = model::openCommunities, enabled = !ui.busy) { Text("Communities") }
                    }
                    TextButton(onClick = model::openCallHistory, enabled = !ui.busy) { Text("Call history") }
                    TextButton(onClick = model::openProfileSettings, enabled = !ui.busy) { Text("Profile and privacy") }
                    TextButton(onClick = model::openCacheSettings, enabled = !ui.busy) { Text("Offline history") }
                    if (ui.cachedInbox) Text("Saved chat list", style = MaterialTheme.typography.labelMedium)
                    if (ui.chats.isEmpty() && !ui.busy) Text("No conversations yet.")
                    LazyColumn {
                        items(ui.chats, key = { it.id }) { chat ->
                            OutlinedButton(
                                onClick = { model.open(chat) },
                                enabled = !ui.busy,
                                modifier = Modifier.fillMaxWidth().padding(vertical = 3.dp),
                            ) { Text(chat.name) }
                        }
                    }
                }
                else -> key(ui.room.id) { ConversationPane(ui, model) }
            }
        }
    }
}

@Composable
private fun CommunityDirectoryScreen(ui: ChatUi, model: ChatViewModel) {
    val directory = ui.communityState ?: return
    val community = directory.selected
    if (directory.management != null) {
        CommunityManagementScreen(ui, model)
        return
    }
    var creating by remember(directory.accountId, community?.id) { mutableStateOf(false) }
    var accepting by remember(directory.accountId) { mutableStateOf(false) }
    var confirmJoin by remember(directory.accountId, community?.id) { mutableStateOf(false) }
    Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        TextButton(onClick = model::refreshCommunities, enabled = !ui.busy) { Text("Refresh") }
        if (directory.creationUncertain) Text("Creation was not confirmed. Refresh and review before creating again.",
            style = MaterialTheme.typography.bodySmall)
        if (community == null) {
            Row {
                Button(onClick = { creating = true }, enabled = !ui.busy && !directory.creationUncertain) { Text("New community") }
                TextButton(onClick = { accepting = true }, enabled = !ui.busy) { Text("Use invite") }
            }
            val communities = directory.communities
            if (communities == null && !ui.busy) Text("Community list unavailable. Refresh to try again.")
            else if (communities?.isEmpty() == true) Text("No communities available.")
            LazyColumn(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                items(communities.orEmpty(), key = { it.id }) { item ->
                    Card(Modifier.fillMaxWidth()) {
                        Column(Modifier.padding(12.dp)) {
                            Text(item.name, style = MaterialTheme.typography.titleMedium)
                            Text(item.visibility.replaceFirstChar { it.uppercase() } + (item.viewerRole?.let { " · $it" } ?: ""))
                            if (item.description.isNotBlank()) Text(item.description)
                            TextButton(onClick = { model.selectCommunity(item.id) }, enabled = !ui.busy) { Text("View community") }
                        }
                    }
                }
                if (directory.next != null) item(key = "community-more") {
                    TextButton(onClick = model::moreCommunities, enabled = !ui.busy) { Text("More communities") }
                }
            }
        } else {
            Text(community.name, style = MaterialTheme.typography.headlineSmall)
            if (community.description.isNotBlank()) Text(community.description)
            if (directory.canJoin(community)) {
                Button(onClick = { confirmJoin = true }, enabled = !ui.busy) { Text("Join community") }
            } else if (community.viewerRole in setOf("owner", "member")) {
                if (directory.canCreateChannel()) TextButton(onClick = { creating = true }, enabled = !ui.busy) { Text("New channel") }
                if (community.viewerRole == "owner") {
                    Row {
                        TextButton(onClick = { model.openCommunityManagement(CommunityManagementPage.MEMBERS) }, enabled = !ui.busy) { Text("Members") }
                        TextButton(onClick = { model.openCommunityManagement(CommunityManagementPage.BANNED) }, enabled = !ui.busy) { Text("Banned") }
                        if (community.visibility == "private") TextButton(onClick = { model.openCommunityManagement(CommunityManagementPage.INVITES) }, enabled = !ui.busy) { Text("Invites") }
                    }
                }
                if (directory.channels == null && !ui.busy) Text("Channels unavailable. Refresh to verify access.")
                else if (directory.channels?.isEmpty() == true) Text("No channels yet.")
                LazyColumn(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    items(directory.channels.orEmpty(), key = { it.id }) { channel ->
                        Card(Modifier.fillMaxWidth()) {
                            Column(Modifier.padding(12.dp)) {
                                Text(channel.name, style = MaterialTheme.typography.titleMedium)
                                Text(if (channel.announcementOnly) "Announcements" else "Discussion", style = MaterialTheme.typography.labelMedium)
                                if (channel.description.isNotBlank()) Text(channel.description)
                                TextButton(onClick = { model.openCommunityChannel(channel.id) }, enabled = !ui.busy) {
                                    Text(if (channel.joined) "Open channel" else "Join and open")
                                }
                            }
                        }
                    }
                }
            } else Text("This community requires an invitation.")
        }
    }
    if (creating) {
        var name by remember { mutableStateOf("") }
        var description by remember { mutableStateOf("") }
        var option by remember { mutableStateOf(false) }
        AlertDialog(
            onDismissRequest = { creating = false },
            title = { Text(if (community == null) "Create community" else "Create channel") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(name, { name = it.take(100) }, label = { Text("Name") })
                    OutlinedTextField(description, { description = it.take(500) }, label = { Text("Description (optional)") })
                    Row(verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                        Checkbox(checked = option, onCheckedChange = { option = it })
                        Text(if (community == null) "Public (anyone can discover and join)" else "Announcement-only")
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = {
                    creating = false
                    if (community == null) model.createCommunity(name, description, option)
                    else model.createCommunityChannel(name, description, option)
                }, enabled = !ui.busy && CommunityDirectoryState.validName(name, description)) { Text("Create") }
            },
            dismissButton = { TextButton(onClick = { creating = false }) { Text("Cancel") } },
        )
    }
    if (accepting) {
        var code by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { accepting = false },
            title = { Text("Join using an invite") },
            text = { OutlinedTextField(code, { code = it.take(80) }, label = { Text("Invitation code") },
                singleLine = true, visualTransformation = PasswordVisualTransformation()) },
            confirmButton = { TextButton(onClick = { accepting = false; model.acceptCommunityInvite(code) },
                enabled = !ui.busy && CommunityDirectoryState.validInvite(code.trim())) { Text("Join") } },
            dismissButton = { TextButton(onClick = { accepting = false }) { Text("Cancel") } },
        )
    }
    if (confirmJoin && community != null) {
        AlertDialog(onDismissRequest = { confirmJoin = false }, title = { Text("Join ${community.name}?") },
            text = { Text("Joining adds you to the community membership.") },
            confirmButton = { TextButton(onClick = { confirmJoin = false; model.joinPublicCommunity() }, enabled = !ui.busy) { Text("Join") } },
            dismissButton = { TextButton(onClick = { confirmJoin = false }) { Text("Cancel") } })
    }
}

@Composable
private fun ConversationSearchScreen(ui: ChatUi, model: ChatViewModel) {
    val search = ui.searchState ?: return
    LaunchedEffect(search.accountId, search.roomId, search.submittedQuery) {
        if (search.submittedQuery != null) while (true) {
            delay(10_000)
            model.refreshConversationSearch()
        }
    }
    val format = remember { DateTimeFormatter.ofLocalizedDateTime(FormatStyle.SHORT).withZone(ZoneId.systemDefault()) }
    Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        OutlinedTextField(search.query, model::editConversationSearch, Modifier.fillMaxWidth(),
            label = { Text("Search this conversation") }, enabled = !ui.busy, singleLine = true)
        Row {
            Button(onClick = model::submitConversationSearch, enabled = !ui.busy && search.query.isNotBlank()) { Text("Search") }
            if (search.submittedQuery != null) TextButton(onClick = model::refreshConversationSearch, enabled = !ui.busy) { Text("Refresh") }
        }
        if (search.results == null && search.submittedQuery != null && !ui.busy) Text("Results need refresh.")
        else if (search.results?.isEmpty() == true) Text("No matching messages.")
        LazyColumn(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            items(search.results.orEmpty(), key = { it.id }) { result ->
                Card(Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(12.dp)) {
                        Text(result.content)
                        Text(format.format(result.createdAt), style = MaterialTheme.typography.labelSmall)
                    }
                }
            }
            if (search.next != null) item(key = "search-older") {
                TextButton(onClick = model::loadOlderSearchResults, enabled = !ui.busy) { Text("More results") }
            }
        }
    }
}

@Composable
private fun SavedMessagesScreen(ui: ChatUi, model: ChatViewModel) {
    LaunchedEffect(ui.identity?.id) {
        while (true) {
            delay(6_000)
            model.refreshSaved()
        }
    }
    val format = remember { DateTimeFormatter.ofLocalizedDateTime(FormatStyle.SHORT).withZone(ZoneId.systemDefault()) }
    Column(Modifier.fillMaxSize()) {
        TextButton(onClick = model::refreshSaved, enabled = !ui.busy) { Text("Refresh saved messages") }
        val rows = ui.savedRows
        if (rows == null && !ui.busy) Text("Could not load saved messages. Try refresh.")
        else if (rows?.isEmpty() == true) Text("No saved messages.")
        LazyColumn(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            items(rows.orEmpty(), key = { it.id }) { saved ->
                Card(Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text(saved.sender.displayName.ifBlank { saved.sender.username }, style = MaterialTheme.typography.labelMedium)
                        Text(saved.content.ifBlank { "Message with attachment" })
                        Text("Saved ${format.format(saved.savedAt)}", style = MaterialTheme.typography.labelSmall)
                        Row {
                            TextButton(onClick = { model.openSavedConversation(saved.id) }, enabled = !ui.busy) { Text("Open chat") }
                            TextButton(onClick = { model.removeBookmark(saved.id) }, enabled = !ui.busy) { Text("Remove bookmark") }
                        }
                    }
                }
            }
            if (ui.savedCursor != null) item(key = "saved-load-more") {
                TextButton(onClick = model::loadOlderSaved, enabled = !ui.busy) { Text("Load earlier saved messages") }
            }
        }
    }
}

@Composable
private fun PeopleDirectoryScreen(ui: ChatUi, model: ChatViewModel) {
    val groupMode = ui.directoryMode == NewConversationMode.GROUP
    val selected = ui.selectedPeople.mapTo(HashSet()) { it.id }
    val results = ui.directoryResults
    val enabled = !ui.busy && !ui.groupCreateUncertain
    var confirmGroup by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        LazyColumn(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (groupMode) item(key = "group-fields") {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(ui.groupName, model::editGroupName, Modifier.fillMaxWidth(),
                        label = { Text("Group name") }, singleLine = true, enabled = enabled)
                    OutlinedTextField(ui.groupDescription, model::editGroupDescription, Modifier.fillMaxWidth(),
                        label = { Text("Description (optional)") }, maxLines = 3, enabled = enabled)
                    Text("Selected members (${ui.selectedPeople.size}/${PeopleSelection.maxMembers})",
                        style = MaterialTheme.typography.titleMedium)
                    if (ui.selectedPeople.isEmpty()) Text("Search for people to add.")
                    ui.selectedPeople.forEach { person ->
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text(person.displayName.ifBlank { person.username }, modifier = Modifier.weight(1f))
                            TextButton(onClick = { model.toggleGroupMember(person.id) }, enabled = enabled) { Text("Remove") }
                        }
                    }
                }
            }
            item(key = "people-search") {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text(if (groupMode) "Find members" else "Find someone to message", style = MaterialTheme.typography.titleLarge)
                    OutlinedTextField(ui.directoryQuery, model::editDirectoryQuery, Modifier.fillMaxWidth(),
                        label = { Text("Name or username") }, singleLine = true, enabled = enabled)
                    Button(onClick = model::searchPeople, enabled = enabled && ui.directoryQuery.trim().length >= 2) {
                        Text("Search people")
                    }
                    if (results != null && results.isEmpty() && !ui.busy) Text("No matching people.")
                }
            }
            items(results.orEmpty(), key = { "person:${it.id}" }) { person ->
                val chosen = person.id in selected
                OutlinedCard(Modifier.fillMaxWidth()) {
                    Row(Modifier.fillMaxWidth().padding(12.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                        Column(Modifier.weight(1f).padding(end = 6.dp)) {
                            Text(person.displayName.ifBlank { person.username }, style = MaterialTheme.typography.titleMedium)
                            Text("@${person.username}", style = MaterialTheme.typography.bodySmall)
                        }
                        TextButton(
                            onClick = { if (groupMode) model.toggleGroupMember(person.id) else model.startDirect(person.id) },
                            enabled = enabled && (!groupMode || chosen || selected.size < PeopleSelection.maxMembers),
                        ) { Text(if (!groupMode) "Message" else if (chosen) "Remove" else "Add") }
                    }
                }
            }
        }
        if (groupMode) {
            Button(onClick = { confirmGroup = true }, modifier = Modifier.fillMaxWidth(),
                enabled = enabled && PeopleSelection.validGroup(ui.groupName, ui.groupDescription, ui.selectedPeople)) {
                Text("Create group")
            }
        }
    }
    if (confirmGroup) {
        AlertDialog(
            onDismissRequest = { confirmGroup = false },
            title = { Text("Create this group?") },
            text = { Text("This creates a group named ${ui.groupName.trim()} with ${ui.selectedPeople.size} selected members.") },
            confirmButton = { TextButton(onClick = { confirmGroup = false; model.createGroup() }, enabled = enabled) { Text("Create") } },
            dismissButton = { TextButton(onClick = { confirmGroup = false }) { Text("Cancel") } },
        )
    }
}

@Composable
private fun ConversationPane(ui: ChatUi, model: ChatViewModel) {
    val room = ui.room ?: return
    val account = ui.identity ?: return
    val list = rememberLazyListState()
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { model.selectMedia(it) }
    val export = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/octet-stream")) { model.exportAttachment(it) }
    val context = LocalContext.current
    val camera = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { model.finishCameraCapture(it) }
    fun requestCapture() {
        model.beginCameraCapture(account.id, room.id)?.let { uri ->
            try { camera.launch(uri) }
            catch (_: android.content.ActivityNotFoundException) { model.finishCameraCapture(false) }
            catch (_: SecurityException) { model.finishCameraCapture(false) }
        }
    }
    val cameraPermission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) requestCapture() else model.cameraPermissionDenied(account.id, room.id)
    }
    val microphonePermission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) model.beginVoiceRecording(account.id, room.id) else model.voicePermissionDenied(account.id, room.id)
    }

    var confirmRemoveMedia by remember(room.id, account.id) { mutableStateOf(false) }
    var editing by remember { mutableStateOf<com.virexo.transport.ChatMessage?>(null) }
    var deleting by remember { mutableStateOf<com.virexo.transport.ChatMessage?>(null) }
    val format = remember { DateTimeFormatter.ofLocalizedDateTime(FormatStyle.SHORT).withZone(ZoneId.systemDefault()) }
    LaunchedEffect(room.id, ui.latestRevision) {
        if (ui.messages.isNotEmpty()) list.scrollToItem(ui.messages.lastIndex + if (ui.olderCursor != null) 1 else 0)
    }
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            TextButton(onClick = model::refresh, enabled = !ui.busy) { Text("Refresh") }
            TextButton(onClick = model::openConversationSearch, enabled = !ui.busy && !ui.cachedHistory && ui.mediaDraft == null) { Text("Search") }
            if (room.isGroup && !ui.cachedHistory) {
                TextButton(onClick = model::openGroupManagement, enabled = !ui.busy && ui.mediaDraft == null) { Text("Details") }
            }
            if ((ui.unreadCount ?: 0) > 0) {
                TextButton(onClick = model::markRoomRead, enabled = !ui.busy) { Text("Mark read (${ui.unreadCount})") }
            }
        }
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            TextButton(onClick = model::openConversationMute, enabled = !ui.busy && !ui.cachedHistory && ui.mediaDraft == null) { Text("Chat notifications") }
            TextButton(onClick = model::openGallery, enabled = !ui.busy && !ui.cachedHistory && ui.mediaDraft == null) { Text("Shared media") }
        }
        if (room.directPeerId != null && !ui.cachedHistory) TextButton(onClick = model::openDirectContact,
            enabled = !ui.busy && ui.mediaDraft == null) { Text("Direct contact") }
        NativeCallControls(ui, model, room)
        if (!ui.cachedHistory) TextButton(onClick = { model.openReport(ReportTarget.CONVERSATION, room.id) },
            enabled = !ui.busy) { Text("Report chat") }

        if (room.isCommunityChannel && !ui.cachedHistory) {
            TextButton(onClick = model::openPolls, enabled = !ui.busy && ui.mediaDraft == null) { Text("Channel polls") }
        }
        if (ui.cachedHistory) {
            Text("Read-only saved text copy · ${ui.cachedAt?.let { format.format(java.time.Instant.ofEpochMilli(it)) } ?: "Offline"}",
                style = MaterialTheme.typography.labelMedium)
        }
        LazyColumn(state = list, modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            if (ui.olderCursor != null) {
                item(key = "history-load") {
                    TextButton(onClick = model::loadOlder, enabled = !ui.busy, modifier = Modifier.fillMaxWidth()) {
                        Text("Load earlier messages")
                    }
                }
            }
            items(ui.messages, key = { "message:${it.id}" }) { message ->
                val own = message.senderId == account.id
                val replyAllowed = room.canPost && !message.deleted
                val editAllowed = own && !message.deleted && message.content.isNotBlank()
                val deleteAllowed = own && !message.deleted
                val pinAllowed = MessageActionPolicy.canSetPin(account.id, room, message)
                val reactAllowed = !message.deleted && message.id !in ui.reactionUncertain
                var menuOpen by remember { mutableStateOf(false) }
                Row(Modifier.fillMaxWidth(), horizontalArrangement = if (own) Arrangement.End else Arrangement.Start) {
                    Card(
                        modifier = Modifier.fillMaxWidth(0.9f),
                        colors = CardDefaults.cardColors(containerColor =
                            if (own) MaterialTheme.colorScheme.primaryContainer else MaterialTheme.colorScheme.surfaceVariant),
                    ) {
                        Column(Modifier.padding(horizontal = 12.dp, vertical = 9.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Text(if (own) "You" else message.senderName ?: "Member", style = MaterialTheme.typography.labelMedium)
                            if (!message.deleted && message.replyToId != null) {
                                val parent = ui.messages.firstOrNull { it.id == message.replyToId }
                                Text(if (parent?.deleted == true) "Reply to deleted message" else
                                    "Reply to: ${parent?.content?.take(80)?.takeIf(String::isNotBlank) ?: "earlier message"}",
                                    style = MaterialTheme.typography.labelMedium)
                            }
                            if (message.deleted || message.content.isNotBlank()) Text(if (message.deleted) "Message deleted" else message.content)
                            else if (ui.cachedHistory) Text("Content available online", style = MaterialTheme.typography.bodySmall)
                            if (!message.deleted && message.forwardedFromId != null) Text("Forwarded", style = MaterialTheme.typography.labelSmall)
                            if (!message.deleted) message.privateAttachments.forEach { attachment ->
                                Text("${attachment.filename} · ${(attachment.size + 1023) / 1024} KiB",
                                    style = MaterialTheme.typography.bodyMedium)
                                if (attachment.type == "image") {
                                    TextButton(onClick = { model.previewAttachment(message.id, attachment.id) }, enabled = !ui.busy) {
                                        Text("Preview image")
                                    }
                                } else if (attachment.type in setOf("audio", "video")) {
                                    TextButton(onClick = { model.previewAudioVideo(message.id, attachment.id) },
                                        enabled = !ui.busy && model.calls.state.call == null) { Text(if (attachment.type == "video") "Preview video" else "Play audio") }
                                }
                                TextButton(onClick = {
                                    model.beginAttachmentExport(message.id, attachment.id)?.let { filename ->
                                        try { export.launch(filename) }
                                        catch (_: android.content.ActivityNotFoundException) { model.exportAttachment(null) }
                                    }
                                }, enabled = !ui.busy) { Text("Save a copy") }
                            }
                            val metadata = listOfNotNull(
                                message.createdAt?.let { format.format(it) },
                                "Edited".takeIf { !message.deleted && message.edited },
                                message.status?.replaceFirstChar { it.uppercase() }.takeIf { own && !message.deleted },
                            ).joinToString(" · ")
                            if (metadata.isNotBlank()) Text(metadata, style = MaterialTheme.typography.labelSmall)
                            if (!message.deleted && message.pinned) Text("Pinned", style = MaterialTheme.typography.labelSmall)
                            if (!message.deleted && message.reactions.isNotEmpty()) {
                                Text(message.reactions.groupingBy { it.emoji }.eachCount().entries.joinToString("  ") { (emoji, count) -> "$emoji $count" },
                                    style = MaterialTheme.typography.labelMedium)
                            }
                            if (message.id in ui.reactionUncertain) Text("Reaction unconfirmed. Refresh to check.",
                                style = MaterialTheme.typography.labelSmall)
                            if (!message.deleted && !ui.cachedHistory) {
                                Box {
                                    TextButton(onClick = { menuOpen = true }, enabled = !ui.busy) { Text("Actions") }
                                    DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                                        if (room.isCommunityChannel) DropdownMenuItem(text = { Text("View thread") }, onClick = {
                                            menuOpen = false; model.openThread(message.id)
                                        })
                                        if (replyAllowed) DropdownMenuItem(text = { Text("Reply") }, onClick = {
                                            menuOpen = false; model.chooseReply(message.id)
                                        })
                                        if (!message.deleted && !message.hasAnyAttachments && message.content.isNotBlank())
                                            DropdownMenuItem(text = { Text("Forward") }, onClick = { menuOpen = false; model.openForward(message.id) })

                                        if (editAllowed) DropdownMenuItem(text = { Text("Edit message") }, onClick = {
                                            menuOpen = false; editing = message
                                        })
                                        if (deleteAllowed) DropdownMenuItem(text = { Text("Delete for everyone") }, onClick = {
                                            menuOpen = false; deleting = message
                                        })
                                        if (pinAllowed) DropdownMenuItem(text = { Text(if (message.pinned) "Unpin" else "Pin") }, onClick = {
                                            menuOpen = false; model.setMessagePin(message.id)
                                        })
                                        if (!own) {
                                            DropdownMenuItem(text = { Text("Report message") }, onClick = {
                                                menuOpen = false; model.openReport(ReportTarget.MESSAGE, message.id)
                                            })
                                            DropdownMenuItem(text = { Text("Report sender") }, onClick = {
                                                menuOpen = false; model.openReport(ReportTarget.USER, message.senderId)
                                            })
                                        }
                                        DropdownMenuItem(text = { Text("Save message") }, onClick = {
                                            menuOpen = false; model.saveMessage(message.id)
                                        })
                                        if (reactAllowed) MessageActionPolicy.reactions.forEach { (emoji, label) ->
                                            val selected = message.reactions.any { it.emoji == emoji && it.userId == account.id }
                                            DropdownMenuItem(text = { Text(if (selected) "Remove $label $emoji" else "$label $emoji") }, onClick = {
                                                menuOpen = false; model.reactToMessage(message.id, emoji)
                                            })
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        if (!ui.busy && ui.messages.isEmpty()) Text("No messages loaded.")
        if (ui.typingUsers.isNotEmpty()) Text(
            if (ui.typingUsers.size == 1) "Someone is typing…" else "${ui.typingUsers.size} people are typing…",
            style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(vertical = 4.dp),
        )
        if (ui.queuedCount > 0) {
            TextButton(onClick = model::openQueue, enabled = !ui.busy) {
                Text("${ui.queuedCount} pending or needs review")
            }
        }
        ui.replyTarget?.let { target ->
            Row(Modifier.fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                Text(if (target.deleted) "Original message deleted. Cancel reply." else "Replying to: ${target.content.take(80)}",
                    modifier = Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium)
                TextButton(onClick = model::cancelReply, enabled = !ui.busy) { Text("Cancel") }
            }
        }
        if (!room.canPost) {
            Text("Only authorized members can post here.", modifier = Modifier.padding(vertical = 12.dp))
        } else {
            val selected = ui.mediaDraft
            val expiredUnsent = selected != null && selected.attempt == null && !selected.draft.expiresAt.isAfter(java.time.Instant.now())
            if (selected != null) {
                Text("${selected.draft.filename} · ${(selected.draft.size + 1023) / 1024} KiB",
                    style = MaterialTheme.typography.bodyMedium)
                if (selected.attempt != null) Text("Send not confirmed. Retry the same attachment or forget this local attempt.",
                    style = MaterialTheme.typography.bodySmall)
                else Text(if (expiredUnsent) "This upload expired. Remove it and select the file again."
                    else "Encrypted upload ticket retained on this device until sent or removed.",
                    style = MaterialTheme.typography.bodySmall)
                TextButton(onClick = { confirmRemoveMedia = true }, enabled = !ui.busy) {
                    Text(if (selected.attempt != null) "Forget retry" else "Remove attachment")
                }
            } else if (ui.mediaRetryUnavailable && !ui.cachedHistory) {
                var forget by remember(room.id) { mutableStateOf(false) }
                Text("Saved attachment retry unavailable. Refresh before choosing another attachment.", style = MaterialTheme.typography.bodySmall)
                TextButton(onClick = { forget = true }, enabled = !ui.busy) { Text("Forget unavailable retry") }
                if (forget) AlertDialog(onDismissRequest = { forget = false }, title = { Text("Forget local retry?") },
                    text = { Text("This only removes the retry record. A message may already have been sent.") },
                    confirmButton = { TextButton(onClick = { forget = false; model.forgetUnavailableMediaRetry() }) { Text("Forget") } },
                    dismissButton = { TextButton(onClick = { forget = false }) { Text("Cancel") } })
            } else if ((ui.rawRetry != null || ui.rawRetryUnavailable) && !ui.cachedHistory) {
                var confirmDiscard by remember(room.id) { mutableStateOf(false) }
                val source = ui.rawRetry
                Text(if (source != null) "${source.filename} · ${(source.size + 1023) / 1024} KiB"
                    else "Saved local upload unavailable", style = MaterialTheme.typography.bodyMedium)
                Text("Encrypted local copy. Retry is explicit; no attachment message is sent until you choose Send.",
                    style = MaterialTheme.typography.bodySmall)
                Row {
                    if (source != null && !ui.rawRetryUnavailable) TextButton(onClick = model::retryRawUpload, enabled = !ui.busy) { Text("Retry upload") }
                    TextButton(onClick = { confirmDiscard = true }, enabled = !ui.busy) { Text("Discard local file") }
                }
                if (confirmDiscard) AlertDialog(onDismissRequest = { confirmDiscard = false },
                    title = { Text("Discard the unfinished upload?") },
                    text = { Text("This removes Virexo's encrypted local copy; the original file is unchanged.") },
                    confirmButton = { TextButton(onClick = { confirmDiscard = false; model.discardRawUpload() }) { Text("Discard") } },
                    dismissButton = { TextButton(onClick = { confirmDiscard = false }) { Text("Keep") } })
            } else if (ui.replyTarget == null && !ui.cachedHistory) {
                Text("Selected files are kept encrypted on this device until upload completes or you discard them. Up to three unfinished uploads per account.",
                    style = MaterialTheme.typography.bodySmall)
                TextButton(onClick = {
                    if (model.beginMediaPicker()) {
                        try { picker.launch(MediaSelection.pickerTypes) }
                        catch (_: android.content.ActivityNotFoundException) { model.selectMedia(null) }
                    }
                }, enabled = !ui.busy) { Text("Attach a file (10 MiB max)") }
                TextButton(onClick = {
                    if (ContextCompat.checkSelfPermission(context, android.Manifest.permission.CAMERA) == android.content.pm.PackageManager.PERMISSION_GRANTED)
                        requestCapture()
                    else cameraPermission.launch(android.Manifest.permission.CAMERA)
                }, enabled = !ui.busy) { Text("Take photo") }
                if (ui.voiceRecording) {
                    Text("Recording ${ui.voiceRecordingSeconds}s / 30s")
                    Row {
                        TextButton(onClick = model::stopVoiceRecording) { Text("Stop") }
                        TextButton(onClick = model::discardVoice) { Text("Cancel recording") }
                    }
                } else if (model.voiceDraft != null) {
                    Text("Voice recording · ${model.voiceDraft?.seconds ?: 0}s")
                    Row {
                        TextButton(onClick = model::attachVoiceRecording, enabled = !ui.busy) { Text("Attach recording") }
                        TextButton(onClick = model::discardVoice, enabled = !ui.busy) { Text("Discard") }
                    }
                } else {
                    TextButton(onClick = {
                        if (ContextCompat.checkSelfPermission(context, android.Manifest.permission.RECORD_AUDIO) == android.content.pm.PackageManager.PERMISSION_GRANTED)
                            model.beginVoiceRecording(account.id, room.id)
                        else microphonePermission.launch(android.Manifest.permission.RECORD_AUDIO)
                    }, enabled = !ui.busy && model.calls.state.call == null) { Text("Record voice") }
                }
            }
            if (selected == null && ui.rawRetry == null && !ui.rawRetryUnavailable && ui.replyTarget == null && !ui.cachedHistory) {
                var draftToolsOpen by remember(room.id) { mutableStateOf(false) }
                var confirmClearDraft by remember(room.id) { mutableStateOf(false) }
                TextButton(onClick = { draftToolsOpen = !draftToolsOpen }, enabled = !ui.busy) {
                    Text(if (draftToolsOpen) "Hide synced draft" else "Synced draft")
                }
                if (draftToolsOpen) {
                    val snapshot = ui.syncedDraft?.takeIf { it.accountId == account.id && it.chatId == room.id }
                    ui.draftSyncNotice?.let { Text(it, style = MaterialTheme.typography.bodySmall) }
                    TextButton(onClick = model::refreshSyncedDraft, enabled = !ui.busy) { Text("Refresh saved draft") }
                    if (snapshot != null) {
                        Row {
                            TextButton(onClick = { model.saveSyncedDraft() }, enabled = !ui.busy && ui.composer.isNotBlank()) {
                                Text("Save draft")
                            }
                            if (snapshot.body != null) {
                                TextButton(onClick = model::useSyncedDraft, enabled = !ui.busy && ui.composer.isEmpty()) { Text("Load") }
                                TextButton(onClick = { confirmClearDraft = true }, enabled = !ui.busy) { Text("Clear") }
                            }
                        }
                    }
                }
                if (confirmClearDraft) AlertDialog(
                    onDismissRequest = { confirmClearDraft = false },
                    title = { Text("Clear saved draft?") },
                    text = { Text("This removes the saved draft on your other devices, not the text in this composer.") },
                    confirmButton = { TextButton(onClick = { confirmClearDraft = false; model.saveSyncedDraft(clear = true) }) { Text("Clear saved draft") } },
                    dismissButton = { TextButton(onClick = { confirmClearDraft = false }) { Text("Cancel") } },
                )
            }
            Row(Modifier.fillMaxWidth().padding(vertical = 8.dp)) {
                OutlinedTextField(
                    selected?.attempt?.caption ?: ui.composer, model::editComposer, Modifier.weight(1f),
                    label = { Text(if (selected == null) "Message" else "Caption (optional)") },
                    enabled = !ui.busy && selected?.attempt == null,
                )
                TextButton(
                    onClick = model::send,
                    enabled = !ui.busy && !expiredUnsent && !ui.mediaRetryUnavailable && ui.rawRetry == null && !ui.rawRetryUnavailable && (ui.composer.isNotBlank() || selected != null) && ui.replyTarget?.deleted != true,
                ) { Text(if (selected?.attempt != null) "Retry" else if (ui.cachedHistory) "Queue" else "Send") }
            }
        }
    }
    ui.forwardText?.let { selection -> ForwardTextDialog(selection, ui.busy, model) }
    ui.reportDraft?.takeIf { !ui.cachedHistory && it.matches(ui.identity?.id, ui.room?.id, ui.messages) }?.let {
        NativeReportDialog(it, ui.busy, ui.notice, model)
    }

    ui.imagePreview?.let { preview ->
        AlertDialog(
            onDismissRequest = model::closeImagePreview,
            title = { Text(preview.target.attachment.filename) },
            text = { Image(preview.bitmap.asImageBitmap(), contentDescription = "Attachment image preview",
                modifier = Modifier.fillMaxWidth().heightIn(max = 400.dp), contentScale = ContentScale.Fit) },
            confirmButton = { TextButton(onClick = model::closeImagePreview) { Text("Close") } },
        )
    }
    if (confirmRemoveMedia && ui.mediaDraft != null) {
        val attempted = ui.mediaDraft.attempt != null
        AlertDialog(
            onDismissRequest = { confirmRemoveMedia = false },
            title = { Text(if (attempted) "Forget this retry?" else "Remove the attachment?") },
            text = { Text(if (attempted) "The message may already have reached the server. This only forgets the local retry; refresh messages to check."
                else "This removes the selected upload, not a sent message.") },
            confirmButton = { TextButton(onClick = { confirmRemoveMedia = false; model.removeMedia() }, enabled = !ui.busy) { Text("Remove") } },
            dismissButton = { TextButton(onClick = { confirmRemoveMedia = false }) { Text("Cancel") } },
        )
    }
    editing?.let { target ->
        var text by remember(target.id) { mutableStateOf(target.content) }
        AlertDialog(
            onDismissRequest = { editing = null },
            title = { Text("Edit message") },
            text = {
                OutlinedTextField(text, { text = it.take(2000) }, Modifier.fillMaxWidth(),
                    label = { Text("Message") }, enabled = !ui.busy)
            },
            confirmButton = { TextButton(onClick = {
                editing = null; model.editMessage(target.id, text)
            }, enabled = !ui.busy && text.trim().isNotEmpty() && text.trim() != target.content) { Text("Save") } },
            dismissButton = { TextButton(onClick = { editing = null }) { Text("Cancel") } },
        )
    }
    deleting?.let { target ->
        AlertDialog(
            onDismissRequest = { deleting = null },
            title = { Text("Delete for everyone?") },
            text = { Text("The server may reject deletion outside the allowed time window. A successful deletion removes the message content for everyone.") },
            confirmButton = { TextButton(onClick = { deleting = null; model.deleteMessage(target.id) },
                enabled = !ui.busy) { Text("Delete") } },
            dismissButton = { TextButton(onClick = { deleting = null }) { Text("Cancel") } },
        )
    }
}

@Composable
private fun LoginScreen(busy: Boolean, login: (String, String) -> Unit, openEmailCode: () -> Unit,
    googleAvailable: Boolean, openGoogle: () -> Unit, openSignUp: () -> Unit, openRecovery: () -> Unit) {
    var identifier by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(vertical = 16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text("Sign in", style = MaterialTheme.typography.headlineMedium)
        OutlinedTextField(identifier, { identifier = it }, Modifier.fillMaxWidth(),
            label = { Text("Username or email") }, singleLine = true, enabled = !busy)
        OutlinedTextField(password, { password = it }, Modifier.fillMaxWidth(),
            label = { Text("Password") }, singleLine = true, enabled = !busy,
            visualTransformation = PasswordVisualTransformation(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password))
        Button(onClick = { login(identifier.trim(), password); password = "" }, enabled = !busy && identifier.isNotBlank() && password.isNotEmpty()) {
            Text("Sign in")
        }
        TextButton(onClick = openEmailCode, enabled = !busy) { Text("Use an email code instead") }
        TextButton(onClick = openSignUp, enabled = !busy) { Text("Create account") }
        TextButton(onClick = openRecovery, enabled = !busy) { Text("Forgot password?") }
        if (googleAvailable) OutlinedButton(onClick = openGoogle, enabled = !busy) { Text("Sign in with Google") }
    }
}

@Composable
private fun EmailCodeScreen(
    ui: ChatUi,
    request: (String) -> Unit,
    verify: (String) -> Unit,
    cancel: () -> Unit,
) {
    var email by remember { mutableStateOf(ui.codeEmail.orEmpty()) }
    var code by remember(ui.codeEmail) { mutableStateOf("") }
    var remaining by remember(ui.resendDeadline) {
        mutableLongStateOf(EmailCodeInput.resendSeconds(ui.resendDeadline, SystemClock.elapsedRealtime()))
    }
    LaunchedEffect(ui.resendDeadline) {
        while (true) {
            remaining = EmailCodeInput.resendSeconds(ui.resendDeadline, SystemClock.elapsedRealtime())
            if (remaining == 0L) break
            delay(250)
        }
    }
    Column(
        Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text("Sign in with a code", style = MaterialTheme.typography.headlineMedium)
        Text("Use the verified email address on your Virexo account.")
        val requestedEmail = ui.codeEmail
        if (requestedEmail == null) {
            OutlinedTextField(email, { email = it.take(254) }, Modifier.fillMaxWidth(),
                label = { Text("Email address") }, singleLine = true, enabled = !ui.busy,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email))
            Button(onClick = { request(email) },
                enabled = !ui.busy && remaining == 0L && EmailCodeInput.normalizedEmail(email) != null) {
                Text(if (remaining == 0L) "Request code" else "Wait ${remaining}s")
            }
        } else {
            Text("Email: $requestedEmail", style = MaterialTheme.typography.bodyMedium)
            Text("Enter the six-digit code if you receive one. It expires in ten minutes.")
            OutlinedTextField(code, { code = EmailCodeInput.digits(it) }, Modifier.fillMaxWidth(),
                label = { Text("Sign-in code") }, singleLine = true, enabled = !ui.busy,
                visualTransformation = PasswordVisualTransformation(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword))
            Button(onClick = { verify(code); code = "" },
                enabled = !ui.busy && EmailCodeInput.validCode(code)) { Text("Verify and sign in") }
            TextButton(onClick = { code = ""; request(requestedEmail) },
                enabled = !ui.busy && remaining == 0L) {
                Text(if (remaining == 0L) "Request another code" else "Request again in ${remaining}s")
            }
        }
        TextButton(onClick = cancel, enabled = !ui.busy) { Text("Back to password sign-in") }
    }
}

@Composable
private fun DevicesScreen(
    ui: ChatUi,
    refresh: () -> Unit,
    revoke: (String) -> Unit,
    logoutAll: () -> Unit,
) {
    var selected by remember { mutableStateOf<LoginSession?>(null) }
    var all by remember { mutableStateOf(false) }
    val format = remember { DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM).withZone(ZoneId.systemDefault()) }
    Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("Manage active sign-ins", style = MaterialTheme.typography.titleLarge)
        Text("Sign out a session you no longer recognize. The server must confirm removal.")
        TextButton(onClick = refresh, enabled = !ui.busy) { Text("Refresh sessions") }
        if (ui.devices == null && !ui.busy) Text("Sessions not loaded. Try refreshing.")
        LazyColumn(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(ui.devices.orEmpty(), key = { it.id }) { session ->
                OutlinedCard(Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text(if (session.current) "This device" else "Other sign-in", style = MaterialTheme.typography.titleMedium)
                        Text("Session: …${session.id.takeLast(8)}", style = MaterialTheme.typography.labelMedium)
                        Text("Updated: ${format.format(session.rotatedAt)}")
                        Text("Expires: ${format.format(session.expiresAt)}")
                        if (!session.current) TextButton(onClick = { selected = session }, enabled = !ui.busy) {
                            Text("Sign out session")
                        }
                    }
                }
            }
        }
        OutlinedButton(onClick = { all = true }, enabled = !ui.busy, modifier = Modifier.fillMaxWidth()) {
            Text("Sign out all devices")
        }
    }
    val target = selected
    if (target != null || all) {
        AlertDialog(
            onDismissRequest = { selected = null; all = false },
            title = { Text(if (all) "Sign out everywhere?" else "Sign out this session?") },
            text = { Text(if (all) "This will end every active sign-in, including this device." else
                "The other session will lose access after the server confirms.") },
            confirmButton = {
                TextButton(onClick = {
                    if (all) logoutAll() else target?.let { revoke(it.id) }
                    selected = null
                    all = false
                }, enabled = !ui.busy) { Text("Sign out") }
            },
            dismissButton = { TextButton(onClick = { selected = null; all = false }) { Text("Cancel") } },
        )
    }
}

@Composable
private fun LockedSignInScreen(busy: Boolean, retry: () -> Unit, forget: () -> Unit) {
    var confirmForget by remember { mutableStateOf(false) }
    Column(
        Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(vertical = 20.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text("Saved sign-in locked", style = MaterialTheme.typography.headlineMedium)
        Text(if (busy) "Checking your saved sign-in…" else
            "Your account stays locked until Virexo verifies the saved session with the server.")
        Button(onClick = retry, enabled = !busy, modifier = Modifier.fillMaxWidth()) {
            Text("Retry saved sign-in")
        }
        TextButton(onClick = { confirmForget = true }, enabled = !busy) {
            Text("Forget saved sign-in")
        }
    }
    if (confirmForget) {
        AlertDialog(
            onDismissRequest = { confirmForget = false },
            title = { Text("Forget this saved sign-in?") },
            text = { Text("This removes saved credentials on this device only. Pending messages stay locked to their original account and may retry if you sign back in.") },
            confirmButton = { TextButton(onClick = { confirmForget = false; forget() }) { Text("Forget sign-in") } },
            dismissButton = { TextButton(onClick = { confirmForget = false }) { Text("Cancel") } },
        )
    }
}

@Composable
private fun PendingMessagesScreen(
    ui: ChatUi,
    refresh: () -> Unit,
    retry: (String) -> Unit,
    discard: (String) -> Unit,
) {
    var selected by remember { mutableStateOf<QueueItem?>(null) }
    Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("Messages on this device", style = MaterialTheme.typography.titleLarge)
        Text("Retry keeps the same send reference, including replies. Removing a queued item does not delete any server copy.")
        TextButton(onClick = refresh, enabled = !ui.busy) { Text("Retry due messages") }
        val entries = ui.queueItems
        if (!ui.busy && entries == null) Text("Queue not loaded. Try again.")
        else if (!ui.busy && entries.isNullOrEmpty()) Text("No pending messages.")
        if (entries != null && ui.queuedCount > entries.size) Text("Showing the oldest ${entries.size} of ${ui.queuedCount}.")
        LazyColumn(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(entries.orEmpty(), key = { it.pending.sendKey }) { entry ->
                val item = entry.pending
                OutlinedCard(Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text(ui.chats.firstOrNull { it.id == item.chatId }?.name ?: "Conversation",
                            style = MaterialTheme.typography.titleMedium)
                        Text(item.text)
                        if (item.replyToId != null) Text("Reply to an earlier message")
                        Text(if (entry.reviewCode != null) "Needs review: ${entry.reviewCode}"
                            else if (item.attempts > 0) "Waiting to retry" else "Queued")
                        Row {
                            TextButton(onClick = { retry(item.sendKey) }, enabled = !ui.busy) { Text("Retry") }
                            TextButton(onClick = { selected = entry }, enabled = !ui.busy) { Text("Remove locally") }
                        }
                    }
                }
            }
        }
    }
    val target = selected
    if (target != null) {
        AlertDialog(
            onDismissRequest = { selected = null },
            title = { Text("Remove queued message?") },
            text = { Text("The local queued copy will be removed. If the server already received it, that copy remains.") },
            confirmButton = { TextButton(onClick = { selected = null; discard(target.pending.sendKey) },
                enabled = !ui.busy) { Text("Remove locally") } },
            dismissButton = { TextButton(onClick = { selected = null }) { Text("Cancel") } },
        )
    }
}
