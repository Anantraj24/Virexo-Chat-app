package com.virexo.app

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.virexo.transport.Identity
import java.util.UUID

internal data class DirectContactState(val accountId: String, val roomId: String, val peerId: String,
    val blocked: Boolean? = null, val requestId: UUID = UUID.randomUUID()) {
    fun scoped(account: String?, room: String?, peer: String?) = accountId == account && roomId == room && peerId == peer
}

internal data class BlockedContactWindow(val accountId: String, val contacts: List<Identity>? = null,
    val next: String? = null, val requestId: UUID = UUID.randomUUID())

@Composable
internal fun DirectContactScreen(ui: ChatUi, model: ChatViewModel) {
    val state = ui.directContactState ?: return
    if (!state.scoped(ui.identity?.id, ui.room?.id, ui.room?.directPeerId) || ui.cachedHistory) return
    var confirm by remember(state.requestId) { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Direct contact", style = MaterialTheme.typography.titleLarge)
        Text("Blocking stops new direct messages and calls between you. Existing history and shared groups stay available.")
        val blocked = state.blocked
        Text(when (blocked) {
            true -> "You blocked this contact."
            false -> "You have not blocked this contact."
            null -> if (ui.busy) "Checking contact preference…" else "Preference not confirmed. Refresh to check."
        })
        if (blocked == false) Button(onClick = { confirm = true }, enabled = !ui.busy,
            modifier = Modifier.fillMaxWidth()) { Text("Block direct contact") }
        if (blocked == true) Button(onClick = { model.changeDirectContact(false) }, enabled = !ui.busy,
            modifier = Modifier.fillMaxWidth()) { Text("Unblock direct contact") }
        OutlinedButton(onClick = model::refreshDirectContact, enabled = !ui.busy,
            modifier = Modifier.fillMaxWidth()) { Text("Refresh contact preference") }
    }
    if (confirm && state.blocked == false) AlertDialog(
        onDismissRequest = { confirm = false }, title = { Text("Block direct contact?") },
        text = { Text("This stops new direct messages and calls, and ends any current direct call.") },
        confirmButton = { TextButton(onClick = { confirm = false; model.changeDirectContact(true) }) { Text("Block") } },
        dismissButton = { TextButton(onClick = { confirm = false }) { Text("Cancel") } },
    )
}

@Composable
internal fun BlockedContactsSection(ui: ChatUi, model: ChatViewModel) {
    val page = ui.blockedContactWindow?.takeIf { it.accountId == ui.identity?.id }
    Text("Blocked contacts", style = MaterialTheme.typography.titleLarge)
    Text("Manage your direct message and call restrictions.", style = MaterialTheme.typography.bodySmall)
    TextButton(onClick = { model.loadBlockedContacts() }, enabled = !ui.busy) {
        Text(if (page?.contacts == null) "View blocked contacts" else "Refresh blocked contacts")
    }
    page?.contacts?.let { contacts ->
        if (contacts.isEmpty()) Text("No blocked contacts.")
        contacts.forEach { person ->
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = androidx.compose.ui.Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(person.displayName.ifBlank { person.username })
                    Text("@${person.username}", style = MaterialTheme.typography.bodySmall)
                }
                TextButton(onClick = { model.loadBlockedContacts(unblock = person.id) }, enabled = !ui.busy) { Text("Unblock") }
            }
        }
        if (contacts.size >= 100) Text("Showing up to 100 contacts. Refresh after unblocking.", style = MaterialTheme.typography.bodySmall)
        if (page?.next != null) TextButton(onClick = { model.loadBlockedContacts(older = true) }, enabled = !ui.busy) { Text("Load more contacts") }
    }
}
