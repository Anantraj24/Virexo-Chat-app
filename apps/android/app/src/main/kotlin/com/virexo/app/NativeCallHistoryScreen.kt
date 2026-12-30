package com.virexo.app

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

@Composable
internal fun NativeCallHistoryScreen(ui: ChatUi, model: ChatViewModel) {
    val entries = ui.callHistoryRows
    val dateFormat = DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM).withZone(ZoneId.systemDefault())
    TextButton(onClick = { model.loadCallHistory() }, enabled = !ui.busy) { Text("Refresh call history") }
    if (entries == null) {
        if (!ui.busy) Text("Call history could not be loaded. Refresh to retry.")
        return
    }
    if (entries.isEmpty()) Text("No completed calls yet.")
    LazyColumn(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        items(entries, key = { it.id }) { entry ->
            Column(Modifier.fillMaxWidth().padding(vertical = 8.dp)) {
                Text(entry.peer.displayName.ifBlank { entry.peer.username }, style = MaterialTheme.typography.titleMedium)
                val direction = if (entry.direction == "incoming") "Incoming" else "Outgoing"
                val type = if (entry.kind == "video") "video" else "voice"
                val result = when {
                    entry.missed -> "Missed"
                    entry.reason == "hangup" -> "Ended"
                    entry.reason == "timeout" -> "Timed out"
                    entry.reason == "declined" -> "Declined"
                    entry.reason == "busy" -> "Busy"
                    else -> "Cancelled"
                }
                Text("$direction $type call · $result", style = MaterialTheme.typography.bodyMedium)
                Text(dateFormat.format(Instant.ofEpochMilli(entry.createdAt)), style = MaterialTheme.typography.bodySmall)
                entry.acceptedAt?.let { started ->
                    val seconds = (entry.endedAt - started) / 1000
                    Text("Duration: ${seconds / 60}m ${seconds % 60}s", style = MaterialTheme.typography.bodySmall)
                }
                TextButton(onClick = { model.openCallConversation(entry.roomId) }, enabled = !ui.busy) { Text("Open chat") }
            }
            HorizontalDivider()
        }
        if (ui.callHistoryNext != null) item {
            TextButton(onClick = { model.loadCallHistory(older = true) }, enabled = !ui.busy) { Text("Load older calls") }
        }
        if (entries.size >= 100) item { Text("Showing the latest 100 calls.", style = MaterialTheme.typography.bodySmall) }
    }
}
