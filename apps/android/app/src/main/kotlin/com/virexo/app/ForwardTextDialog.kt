package com.virexo.app

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

@Composable
internal fun ForwardTextDialog(selection: ForwardTextState, busy: Boolean, model: ChatViewModel) {
    AlertDialog(
        onDismissRequest = { if (!selection.attempted) model.closeForward() },
        title = { Text("Forward message") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(selection.text.take(160), style = MaterialTheme.typography.bodyMedium)
                if (selection.uncertain) Text("The server may have received the forward. Retry only to the same chat, or forget the local retry.")
                if (selection.targets.isEmpty()) Text("No other chats available for posting.")
                LazyColumn(Modifier.heightIn(max = 280.dp)) {
                    items(selection.targets, key = { it.id }) { target ->
                        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                            TextButton(onClick = { model.chooseForwardTarget(target.id) },
                                enabled = !busy && !selection.attempted, modifier = Modifier.weight(1f)) { Text(target.name) }
                            RadioButton(selected = selection.target?.id == target.id,
                                onClick = { model.chooseForwardTarget(target.id) }, enabled = !busy && !selection.attempted)
                        }
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = model::submitForward, enabled = !busy && selection.target != null &&
                (!selection.attempted || selection.uncertain)) { Text(if (selection.uncertain) "Retry same forward" else "Forward") }
        },
        dismissButton = { TextButton(onClick = model::closeForward, enabled = !busy) {
            Text(if (selection.attempted) "Forget local retry" else "Cancel")
        } },
    )
}
