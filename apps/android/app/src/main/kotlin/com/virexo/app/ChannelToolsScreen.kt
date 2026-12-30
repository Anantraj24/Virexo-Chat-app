package com.virexo.app

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.virexo.transport.ThreadEntry
import kotlinx.coroutines.delay

@Composable
private fun ThreadItem(entry: ThreadEntry) {
    Column(Modifier.fillMaxWidth().padding(vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(entry.sender.displayName.ifBlank { entry.sender.username }, style = MaterialTheme.typography.labelMedium)
        Text(if (entry.deleted) "Message deleted" else entry.content)
        if (!entry.deleted && entry.attachmentCount > 0) Text("${entry.attachmentCount} attachment(s) in chat")
        if (entry.edited && !entry.deleted) Text("Edited", style = MaterialTheme.typography.labelSmall)
    }
}

@Composable
internal fun ChannelThreadScreen(ui: ChatUi, model: ChatViewModel) {
    val thread = ui.threadState ?: return
    if (!thread.scoped(ui.identity?.id, ui.room?.id)) return
    LaunchedEffect(thread.accountId, thread.roomId, thread.rootId) {
        while (true) {
            delay(4_000)
            model.refreshThread(visibleOnly = true)
        }
    }
    Column(Modifier.fillMaxSize()) {
        TextButton(onClick = { model.refreshThread() }, enabled = !ui.busy) { Text("Refresh thread") }
        if (thread.root == null && !ui.busy) Text("Thread unavailable. Refresh to verify access.")
        thread.root?.let { root ->
            Card(Modifier.fillMaxWidth()) { Column(Modifier.padding(12.dp)) { ThreadItem(root) } }
            if (thread.replies.isEmpty()) Text("No replies yet.", modifier = Modifier.padding(8.dp))
            LazyColumn(Modifier.weight(1f)) {
                items(thread.replies, key = { it.id }) { reply ->
                    ThreadItem(reply)
                    HorizontalDivider()
                }
                if (thread.next != null) item(key = "more-thread") {
                    if (thread.pages < MAX_CHANNEL_TOOL_PAGES) TextButton(onClick = model::moreThread, enabled = !ui.busy) {
                        Text("More replies")
                    } else Text("Showing the first 125 replies. Use chat history for additional messages.")
                }
            }
            if (!root.deleted && ui.room?.canPost == true) Button(onClick = model::replyInThread, enabled = !ui.busy &&
                ui.messages.any { it.id == root.id && !it.deleted }, modifier = Modifier.fillMaxWidth()) {
                Text("Reply in chat")
            }
        }
    }
}

@Composable
internal fun ChannelPollScreen(ui: ChatUi, model: ChatViewModel) {
    val window = ui.pollState ?: return
    if (!window.scoped(ui.identity?.id, ui.room?.id)) return
    var creating by remember(window.accountId, window.roomId) { mutableStateOf(false) }
    var closing by remember(window.accountId, window.roomId) { mutableStateOf<String?>(null) }
    LaunchedEffect(window.accountId, window.roomId, creating, closing) {
        if (!creating && closing == null) while (true) {
            delay(4_000)
            model.refreshPolls(visibleOnly = true)
        }
    }
    LaunchedEffect(window.polls) {
        if (closing?.let { !window.canClose(it, ui.room?.canManagePins == true) } == true) closing = null
    }
    Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(horizontalArrangement = Arrangement.SpaceBetween, modifier = Modifier.fillMaxWidth()) {
            TextButton(onClick = { model.refreshPolls() }, enabled = !ui.busy) { Text("Refresh polls") }
            if (ui.room?.canPost == true) Button(onClick = { creating = true },
                enabled = !ui.busy && !window.creationUncertain && window.polls != null) { Text("Create poll") }
        }
        if (window.creationUncertain) Text("Creation was not confirmed. Refresh and check the list before creating another.")
        if (window.polls == null && !ui.busy) Text("Polls unavailable. Refresh to verify access.")
        else if (window.polls?.isEmpty() == true) Text("No polls yet.")
        LazyColumn(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(window.polls.orEmpty(), key = { it.id }) { poll ->
                Card(Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text(poll.question, style = MaterialTheme.typography.titleMedium)
                        Text(if (poll.closedAt != null) "Voting closed" else "Choose one option", style = MaterialTheme.typography.labelMedium)
                        poll.options.forEach { option ->
                            val selected = poll.selectedOptionId == option.id
                            OutlinedButton(onClick = { model.votePoll(poll.id, option.id) },
                                enabled = !ui.busy && !window.creationUncertain && window.canVote(poll.id, option.id),
                                modifier = Modifier.fillMaxWidth()) {
                                Text(option.text + " · ${option.votes} vote(s)" + if (selected) " · Your vote" else "")
                            }
                        }
                        if (window.canClose(poll.id, ui.room?.canManagePins == true)) TextButton(onClick = { closing = poll.id },
                            enabled = !ui.busy && !window.creationUncertain) { Text("Close voting") }
                    }
                }
            }
            if (window.next != null) item(key = "more-polls") {
                if (window.pages < MAX_CHANNEL_TOOL_PAGES) TextButton(onClick = model::morePolls, enabled = !ui.busy && !window.creationUncertain) { Text("More polls") }
                else Text("Showing the latest 100 polls.")
            }
        }
    }
    closing?.takeIf { window.canClose(it, ui.room?.canManagePins == true) }?.let { pollId ->
        AlertDialog(onDismissRequest = { closing = null }, title = { Text("Close voting?") },
            text = { Text("Members will no longer be able to change votes.") },
            confirmButton = { TextButton(onClick = { closing = null; model.closePoll(pollId) }, enabled = !ui.busy) { Text("Close poll") } },
            dismissButton = { TextButton(onClick = { closing = null }) { Text("Cancel") } })
    }
    if (creating && !window.creationUncertain) {
        var question by remember { mutableStateOf("") }
        var options by remember { mutableStateOf(listOf("", "")) }
        AlertDialog(onDismissRequest = { creating = false }, title = { Text("Create a poll") },
            text = {
                Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(question, { question = it.take(180) }, label = { Text("Question") })
                    options.forEachIndexed { index, value ->
                        key(index) { OutlinedTextField(value, { updated -> options = options.mapIndexed { i, old -> if (i == index) updated.take(80) else old } },
                            label = { Text("Option ${index + 1}") }) }
                    }
                    Row {
                        TextButton(onClick = { options = options + "" }, enabled = options.size < 8) { Text("Add option") }
                        TextButton(onClick = { options = options.dropLast(1) }, enabled = options.size > 2) { Text("Remove last") }
                    }
                }
            },
            confirmButton = { TextButton(onClick = { creating = false; model.createPoll(question, options) },
                enabled = !ui.busy && PollWindow.valid(question, options)) { Text("Publish poll") } },
            dismissButton = { TextButton(onClick = { creating = false }) { Text("Cancel") } })
    }
}
