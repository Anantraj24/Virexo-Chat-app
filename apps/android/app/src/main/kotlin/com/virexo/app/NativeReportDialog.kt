package com.virexo.app

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.virexo.transport.ReportReason

@Composable
internal fun NativeReportDialog(draft: ReportDraft, busy: Boolean, notice: String?, model: ChatViewModel) {
    var reason by remember(draft) { mutableStateOf(ReportReason.SPAM) }
    var description by remember(draft) { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = { if (!busy) model.closeReport() },
        title = { Text("Report ${draft.target.label.lowercase()}") },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Moderators will review your report.")
                ReportReason.entries.forEach { item ->
                    Row(Modifier.fillMaxWidth(), verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                        RadioButton(selected = reason == item, onClick = { reason = item }, enabled = !busy)
                        Text(item.label)
                    }
                }
                OutlinedTextField(description, { description = it.take(2000) }, modifier = Modifier.fillMaxWidth(),
                    enabled = !busy, label = { Text("Description (optional)") }, maxLines = 4)
                Text("${description.length}/2000", style = MaterialTheme.typography.labelSmall)
                notice?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            }
        },
        confirmButton = { Button(onClick = { model.submitReport(reason, description) }, enabled = !busy) { Text(if (busy) "Submitting…" else "Submit report") } },
        dismissButton = { TextButton(onClick = model::closeReport, enabled = !busy) { Text("Cancel") } },
    )
}
