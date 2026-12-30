package com.virexo.app

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

@Composable
internal fun OfflineHistorySettings(ui: ChatUi, model: ChatViewModel) {
    var confirm by remember(ui.identity?.id) { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Offline text history", style = MaterialTheme.typography.titleLarge)
        Text("Optional encrypted copies of the most recent 40 messages in up to 30 visited chats, plus the recent chat list. No attachments or saved action controls.")
        Text("Offline copies are available only after this login has been verified online. Access can change while offline. Turn this off or sign out to remove saved copies.")
        Text(if (ui.cacheEnabled) "Enabled for this account" else "Disabled", style = MaterialTheme.typography.labelMedium)
        Button(onClick = { confirm = true }, enabled = !ui.busy) {
            Text(if (ui.cacheEnabled) "Remove offline copies" else "Enable offline text copies")
        }
    }
    if (confirm) AlertDialog(onDismissRequest = { confirm = false },
        title = { Text(if (ui.cacheEnabled) "Remove saved offline copies?" else "Save recent text on this device?") },
        text = { Text(if (ui.cacheEnabled) "This clears local history and its encryption key, not server messages."
            else "Virexo will keep a limited encrypted copy. Server access will be checked again on reconnect.") },
        confirmButton = { TextButton(onClick = { confirm = false; model.setCacheEnabled(!ui.cacheEnabled) },
            enabled = !ui.busy) { Text("Confirm") } },
        dismissButton = { TextButton(onClick = { confirm = false }) { Text("Cancel") } })
}
