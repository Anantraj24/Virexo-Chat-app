package com.virexo.app

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.PasswordVisualTransformation
import com.virexo.transport.PrivacyChange

@Composable
internal fun OwnProfileScreen(ui: ChatUi, model: ChatViewModel) {
    val profile = ui.ownProfile
    if (profile == null) {
        Text("Load your account profile to change its settings.")
        TextButton(onClick = model::refreshOwnProfile, enabled = !ui.busy) { Text("Retry") }
        return
    }
    var username by remember(profile.identity) { mutableStateOf(profile.identity.username) }
    var name by remember(profile.identity) { mutableStateOf(profile.identity.displayName) }
    var bio by remember(profile.identity.id, profile.bio) { mutableStateOf(profile.bio) }
    val changed = username.trim() != profile.identity.username || name.trim() != profile.identity.displayName || bio.trim() != profile.bio
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Your profile", style = MaterialTheme.typography.titleLarge)
        OutlinedTextField(username, { username = it.take(30) }, Modifier.fillMaxWidth(), label = { Text("Username") },
            enabled = !ui.busy, singleLine = true, isError = username.trim().length < 3)
        OutlinedTextField(name, { name = it.take(50) }, Modifier.fillMaxWidth(), label = { Text("Display name") },
            enabled = !ui.busy, singleLine = true)
        OutlinedTextField(bio, { bio = it.take(200) }, Modifier.fillMaxWidth(), label = { Text("Bio") },
            enabled = !ui.busy, maxLines = 4)
        Button(onClick = { model.saveOwnProfile(username, name, bio) }, enabled = !ui.busy && changed &&
            username.trim().matches(Regex("[a-zA-Z0-9_]{3,30}")), modifier = Modifier.fillMaxWidth()) { Text("Save profile") }
        TextButton(onClick = model::refreshOwnProfile, enabled = !ui.busy && !changed) { Text("Refresh account settings") }
        HorizontalDivider()
        Text("Privacy", style = MaterialTheme.typography.titleLarge)
        PrivacyToggle("Show online status", profile.privacy.showOnlineStatus, !ui.busy) {
            model.setOwnPrivacy(PrivacyChange.Online(it))
        }
        PrivacyToggle("Show last seen", profile.privacy.showLastSeen, !ui.busy) {
            model.setOwnPrivacy(PrivacyChange.LastSeen(it))
        }
        PrivacyToggle("Share read receipts", profile.privacy.readReceipts == "everyone", !ui.busy) {
            model.setOwnPrivacy(PrivacyChange.Receipts(it))
        }
        Text("Who can start new direct chats", style = MaterialTheme.typography.titleMedium)
        Text("Existing direct conversations remain accessible.", style = MaterialTheme.typography.bodySmall)
        listOf("everyone" to "Everyone", "friends" to "Shared community channels", "none" to "No one").forEach { (value, label) ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                Text(label, modifier = Modifier.weight(1f))
                RadioButton(selected = profile.privacy.allowDirectMessages == value,
                    onClick = { model.setOwnPrivacy(PrivacyChange.DirectChats(value)) }, enabled = !ui.busy,
                    modifier = Modifier.semantics { contentDescription = label })
            }
        }
        HorizontalDivider()
        BlockedContactsSection(ui, model)
        HorizontalDivider()
        Text("My reports", style = MaterialTheme.typography.titleLarge)
        Text("Review the status of reports you submitted.", style = MaterialTheme.typography.bodySmall)
        TextButton(onClick = { model.loadOwnReports() }, enabled = !ui.busy) {
            Text(if (ui.ownReports == null) "View my reports" else "Refresh reports")
        }
        ui.ownReports?.let { reports ->
            if (reports.isEmpty()) Text("No reports submitted yet.")
            val format = java.time.format.DateTimeFormatter.ofLocalizedDateTime(java.time.format.FormatStyle.SHORT)
                .withZone(java.time.ZoneId.systemDefault())
            reports.forEach { row ->
                Text("${row.type.replaceFirstChar { it.uppercase() }} · ${row.reason.replaceFirstChar { it.uppercase() }} · ${if (row.status == "unknown") "Status unavailable" else row.status.replaceFirstChar { it.uppercase() }}")
                Text(format.format(row.createdAt), style = MaterialTheme.typography.bodySmall)
            }
            if (ui.ownReportsNext != null) TextButton(onClick = { model.loadOwnReports(older = true) }, enabled = !ui.busy) { Text("Load older reports") }
        }
        if (ui.accountClosureAvailable || ui.accountClosureUncertain) CloseAccountSection(ui, model)
    }
}

@Composable
private fun CloseAccountSection(ui: ChatUi, model: ChatViewModel) {
    var open by remember(ui.identity?.id) { mutableStateOf(false) }
    HorizontalDivider()
    Text("Close account", style = MaterialTheme.typography.titleLarge, color = MaterialTheme.colorScheme.error)
    Text("Closing is permanent. Your sign-in methods are removed, sessions revoked and profile anonymized. Shared messages and files, moderation records, backups and external copies may remain. Transfer group or community ownership first.",
        style = MaterialTheme.typography.bodySmall)
    if (ui.accountClosureUncertain) {
        Text("Closure is not confirmed. Refresh account settings before any new attempt.")
        TextButton(onClick = model::refreshOwnProfile, enabled = !ui.busy) { Text("Check account status") }
    } else {
        OutlinedButton(onClick = { open = true }, enabled = !ui.busy && ui.accountClosureAvailable) {
            Text("Close my account", color = MaterialTheme.colorScheme.error)
        }
    }
    if (open && ui.accountClosureAvailable && !ui.accountClosureUncertain) {
        var password by remember { mutableStateOf("") }
        var confirmation by remember { mutableStateOf("") }
        fun close() { password = ""; confirmation = ""; open = false }
        AlertDialog(onDismissRequest = { close() },
            title = { Text("Permanently close account?") },
            text = {
                Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text("This cannot be undone. Unsent items on this device will be discarded only after the server confirms closure. Shared history remains.")
                    OutlinedTextField(password, { password = it.take(128) }, label = { Text("Current password") },
                        singleLine = true, visualTransformation = PasswordVisualTransformation())
                    OutlinedTextField(confirmation, { confirmation = it.take(32) }, label = { Text("Type CLOSE ACCOUNT") }, singleLine = true)
                }
            },
            confirmButton = { TextButton(onClick = {
                val submittedPassword = password
                val submittedConfirmation = confirmation
                close()
                model.closeAccount(submittedConfirmation, submittedPassword)
            }, enabled = !ui.busy && password.isNotEmpty() && confirmation == "CLOSE ACCOUNT") {
                Text("Permanently close", color = MaterialTheme.colorScheme.error)
            } },
            dismissButton = { TextButton(onClick = { close() }) { Text("Cancel") } })
    }
}

@Composable
private fun PrivacyToggle(label: String, checked: Boolean, enabled: Boolean, onChanged: (Boolean) -> Unit) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
        Text(label, modifier = Modifier.weight(1f))
        Switch(checked = checked, onCheckedChange = onChanged, enabled = enabled,
            modifier = Modifier.semantics { contentDescription = label })
    }
}
