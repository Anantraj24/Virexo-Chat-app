package com.virexo.app

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay

private data class GroupAction(val userId: String, val action: String, val role: String? = null)

@Composable
internal fun GroupManagementScreen(ui: ChatUi, model: ChatViewModel) {
    val current = ui.groupState ?: return
    if (!current.scoped(ui.identity?.id, ui.room?.id)) return
    val snapshot = current.group
    var pending by remember(current.accountId, current.roomId) { mutableStateOf<GroupAction?>(null) }
    fun allowed(action: GroupAction): Boolean = when (action.action) {
        "add" -> current.addCandidate(action.userId)
        "remove" -> current.canRemove(action.userId)
        "role" -> action.role?.let { current.canAssign(action.userId, it) } == true
        "transfer" -> current.canTransfer(action.userId)
        "leave" -> current.canLeave()
        else -> false
    }
    LaunchedEffect(current.accountId, current.roomId, pending) {
        if (pending == null) while (true) {
            delay(10_000)
            model.refreshVisibleGroupManagement()
        }
    }
    LaunchedEffect(snapshot, current.candidates) {
        if (pending?.let { !allowed(it) } == true) pending = null
    }
    Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text(snapshot?.name ?: "Group details", style = MaterialTheme.typography.titleLarge)
            TextButton(onClick = model::refreshGroupManagement, enabled = !ui.busy) { Text("Refresh") }
        }
        if (snapshot == null && !ui.busy) Text("Group details unavailable. Refresh to verify access.")
        if (snapshot != null) LazyColumn(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            item(key = "summary") {
                Text(if (snapshot.communityId == null) "Group · ${snapshot.members.size} members" else "Community channel · ${snapshot.members.size} members")
                if (snapshot.description.isNotBlank()) Text(snapshot.description)
                Text("Your role: ${current.role ?: "unknown"}", style = MaterialTheme.typography.labelMedium)
            }
            if (current.canAdd()) item(key = "member-search") {
                OutlinedTextField(current.query, model::editGroupMemberQuery, label = { Text("Find people to add") },
                    singleLine = true, enabled = !ui.busy, modifier = Modifier.fillMaxWidth())
                TextButton(onClick = model::findGroupMembers, enabled = !ui.busy && current.query.isNotBlank()) { Text("Search") }
                if (current.candidates?.isEmpty() == true) Text("No matching non-members.")
            }
            items(current.candidates.orEmpty(), key = { "candidate:${it.id}" }) { user ->
                ListItem(headlineContent = { Text(user.displayName.ifBlank { user.username }) },
                    supportingContent = { Text("@${user.username}") },
                    trailingContent = { TextButton(onClick = { pending = GroupAction(user.id, "add") },
                        enabled = !ui.busy && current.addCandidate(user.id)) { Text("Add") } })
            }
            item(key = "members-title") { Text("Members", style = MaterialTheme.typography.titleMedium) }
            items(snapshot.members, key = { "member:${it.user.id}" }) { member ->
                var menu by remember(member.user.id) { mutableStateOf(false) }
                ListItem(headlineContent = { Text(member.user.displayName.ifBlank { member.user.username }) },
                    supportingContent = { Text("@${member.user.username} · ${member.role}") },
                    trailingContent = {
                        val id = member.user.id
                        val assignable = listOf("admin", "moderator", "member").filter { current.canAssign(id, it) }
                        if (assignable.isNotEmpty() || current.canRemove(id) || current.canTransfer(id)) {
                            Box {
                                TextButton(onClick = { menu = true }, enabled = !ui.busy) { Text("Manage") }
                                DropdownMenu(expanded = menu, onDismissRequest = { menu = false }) {
                                    assignable.forEach { role ->
                                        DropdownMenuItem(text = { Text("Make $role") }, onClick = {
                                            menu = false; pending = GroupAction(id, "role", role)
                                        })
                                    }
                                    if (current.canTransfer(id)) DropdownMenuItem(text = { Text("Transfer ownership") },
                                        onClick = { menu = false; pending = GroupAction(id, "transfer") })
                                    if (current.canRemove(id)) DropdownMenuItem(text = { Text("Remove member") },
                                        onClick = { menu = false; pending = GroupAction(id, "remove") })
                                }
                            }
                        }
                    })
            }
            item(key = "leave") {
                if (current.canLeave()) OutlinedButton(onClick = { pending = GroupAction(current.accountId, "leave") }, enabled = !ui.busy) {
                    Text(if (snapshot.communityId == null) "Leave group" else "Leave channel")
                } else if (current.role == "owner") Text("Transfer ownership to another member before leaving.", style = MaterialTheme.typography.bodySmall)
            }
        }
    }
    pending?.takeIf(::allowed)?.let { action ->
        val username = snapshot?.members?.firstOrNull { it.user.id == action.userId }?.user?.username
            ?: current.candidates?.firstOrNull { it.id == action.userId }?.username.orEmpty()
        val (title, description) = when (action.action) {
            "add" -> "Add @$username?" to "This gives the account access to the group."
            "remove" -> "Remove @$username?" to "The member will lose access to this conversation."
            "role" -> "Make @$username ${action.role}?" to "This changes the member's permissions."
            "transfer" -> "Transfer ownership to @$username?" to "They become the owner and your role changes to admin."
            else -> "Leave this conversation?" to "You will no longer receive messages or have access to the conversation."
        }
        AlertDialog(onDismissRequest = { pending = null }, title = { Text(title) }, text = { Text(description) },
            confirmButton = { TextButton(onClick = {
                pending = null
                when (action.action) {
                    "add" -> model.addGroupMember(action.userId)
                    "remove" -> model.removeGroupMember(action.userId)
                    "role" -> action.role?.let { model.changeGroupRole(action.userId, it) }
                    "transfer" -> model.transferGroup(action.userId)
                    "leave" -> model.leaveCurrentGroup()
                }
            }, enabled = !ui.busy) { Text("Confirm") } },
            dismissButton = { TextButton(onClick = { pending = null }) { Text("Cancel") } })
    }
}
