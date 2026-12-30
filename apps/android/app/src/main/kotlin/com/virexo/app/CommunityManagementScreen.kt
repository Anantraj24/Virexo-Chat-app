package com.virexo.app

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.virexo.transport.CommunityInviteSummary
import com.virexo.transport.CommunityMember
import kotlinx.coroutines.delay
import java.time.Instant

@Composable
internal fun CommunityManagementScreen(ui: ChatUi, model: ChatViewModel) {
    val directory = ui.communityState ?: return
    val current = directory.management ?: return
    if (!current.authorized(ui.identity?.id, directory.selected)) return
    var confirmMember by remember(current.accountId, current.communityId, current.page) { mutableStateOf<CommunityMember?>(null) }
    var confirmInvite by remember(current.accountId, current.communityId, current.page) { mutableStateOf<CommunityInviteSummary?>(null) }
    var creating by remember(current.accountId, current.communityId, current.page) { mutableStateOf(false) }
    val issued = current.issued
    LaunchedEffect(current.accountId, current.communityId, current.page, creating, confirmMember, confirmInvite, issued) {
        if (!creating && confirmMember == null && confirmInvite == null && issued == null) {
            while (true) {
                delay(10_000)
                model.refreshVisibleCommunityManagement()
            }
        }
    }
    LaunchedEffect(issued) {
        if (issued != null) {
            while (Instant.now().isBefore(issued.summary.expiresAt)) delay(1_000)
            model.dismissIssuedInvite()
        }
    }
    Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text(when (current.page) {
                CommunityManagementPage.MEMBERS -> "Members"
                CommunityManagementPage.BANNED -> "Banned members"
                CommunityManagementPage.INVITES -> "Active invitations"
            }, style = MaterialTheme.typography.titleLarge)
            TextButton(onClick = model::refreshCommunities, enabled = !ui.busy && issued == null) { Text("Refresh") }
        }
        if (current.page == CommunityManagementPage.INVITES) {
            Button(onClick = { creating = true }, enabled = !ui.busy && current.invites != null && issued == null) { Text("Issue invitation") }
            if (current.invites == null && !ui.busy) Text("Invitations unavailable. Refresh to verify access.")
            else if (current.invites?.isEmpty() == true) Text("No active invitations.")
            LazyColumn(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                items(current.invites.orEmpty(), key = { it.id }) { invite ->
                    ListItem(headlineContent = { Text("@${invite.recipientUsername}") },
                        supportingContent = { Text("Expires ${invite.expiresAt}") },
                        trailingContent = { TextButton(onClick = { confirmInvite = invite }, enabled = !ui.busy && issued == null) { Text("Revoke") } })
                }
            }
        } else {
            if (current.members == null && !ui.busy) Text("Membership unavailable. Refresh to verify access.")
            else if (current.members?.isEmpty() == true) Text("No members on this list.")
            LazyColumn(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                items(current.members.orEmpty(), key = { it.userId }) { member ->
                    ListItem(headlineContent = { Text("@${member.username}") },
                        supportingContent = { Text(member.role) },
                        trailingContent = {
                            if (current.target(member.userId) != null) {
                                TextButton(onClick = { confirmMember = member }, enabled = !ui.busy) {
                                    Text(if (member.role == "banned") "Unban" else "Ban")
                                }
                            }
                        })
                }
                if (current.next != null) item(key = "next-members") {
                    TextButton(onClick = model::moreCommunityMembers, enabled = !ui.busy) { Text("More members") }
                }
            }
        }
    }
    LaunchedEffect(current.members, current.invites) {
        if (confirmMember?.let { current.target(it.userId) == null } == true) confirmMember = null
        if (confirmInvite?.let { invite -> current.invites?.none { it.id == invite.id } != false } == true) confirmInvite = null
    }
    confirmMember?.let { member ->
        val target = current.target(member.userId)
        if (target != null) AlertDialog(
            onDismissRequest = { confirmMember = null },
            title = { Text(if (target.role == "banned") "Unban @${target.username}?" else "Ban @${target.username}?") },
            text = { Text(if (target.role == "banned") "This allows the account to join again when eligible; it does not automatically restore membership."
                else "This removes membership and revokes access to the community channels.") },
            confirmButton = { TextButton(onClick = { confirmMember = null; model.moderateCommunityMember(target.userId) }, enabled = !ui.busy) {
                Text(if (target.role == "banned") "Unban" else "Ban")
            } },
            dismissButton = { TextButton(onClick = { confirmMember = null }) { Text("Cancel") } },
        )
    }
    confirmInvite?.let { invite ->
        if (current.invites?.any { it.id == invite.id } == true && issued == null) AlertDialog(
            onDismissRequest = { confirmInvite = null },
            title = { Text("Revoke invitation?") },
            text = { Text("An unused invitation to @${invite.recipientUsername} will become invalid.") },
            confirmButton = { TextButton(onClick = { confirmInvite = null; model.revokeCommunityInvite(invite.id) }, enabled = !ui.busy) { Text("Revoke") } },
            dismissButton = { TextButton(onClick = { confirmInvite = null }) { Text("Cancel") } },
        )
    }
    if (creating && current.invites != null && issued == null) {
        var username by remember { mutableStateOf("") }
        AlertDialog(onDismissRequest = { creating = false }, title = { Text("Invite to private community") },
            text = {
                Column {
                    Text("Enter the exact Virexo username. The code is valid for 24 hours and only works for that account. Reissuing replaces any previous code.")
                    OutlinedTextField(username, { username = it.take(30) }, label = { Text("Username") }, singleLine = true)
                }
            },
            confirmButton = { TextButton(onClick = { creating = false; model.issueCommunityInvite(username) },
                enabled = !ui.busy && username.trim().matches(Regex("[a-zA-Z0-9_]{3,30}"))) { Text("Issue") } },
            dismissButton = { TextButton(onClick = { creating = false }) { Text("Cancel") } })
    }
    if (issued != null && Instant.now().isBefore(issued.summary.expiresAt)) AlertDialog(
        onDismissRequest = model::dismissIssuedInvite,
        title = { Text("Invitation for @${issued.summary.recipientUsername}") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Share privately with this account. The code will disappear when you close this dialog or leave the app.")
                SelectionContainer { Text(issued.code, style = MaterialTheme.typography.bodyLarge) }
            }
        },
        confirmButton = { TextButton(onClick = model::dismissIssuedInvite) { Text("Done") } },
    )
}
