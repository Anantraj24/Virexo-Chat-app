package com.virexo.app

import android.Manifest
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.selection.selectable
import androidx.compose.ui.Alignment
import androidx.compose.ui.semantics.Role
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import com.virexo.transport.GroupPushMode

@Composable
internal fun NativePushScreen(ui: ChatUi, model: ChatViewModel) {
    val context = LocalContext.current
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        if (granted) model.enableNativePush()
    }
    val pending = ui.pushConsent != null && ui.pushConsent.confirmed != true
    LaunchedEffect(ui.identity?.id, pending) {
        if (pending) repeat(12) {
            delay(5_000)
            model.refreshPushSettings(refreshGroup = false)
        }
    }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Background chat updates", style = MaterialTheme.typography.titleLarge)
        Text("Optional generic chat updates without names or message previews. Direct messages are included; group and channel alerts require a separate account preference. Tapping opens Virexo.")
        Text(when {
            !BuildConfig.FIREBASE_CONFIGURED -> "Firebase is not configured in this build."
            ui.pushServerRegistered == null -> "Server registration unavailable. Refresh to check."
            pending -> "Waiting for registration confirmation."
            ui.pushConsent?.confirmed == true && ui.pushServerRegistered == true -> "Enabled for this login."
            else -> "Disabled on this device."
        }, style = MaterialTheme.typography.bodyMedium)
        if (BuildConfig.FIREBASE_CONFIGURED && ui.pushServerRegistered != null && (ui.pushConsent?.confirmed != true || ui.pushServerRegistered != true)) {
            Button(onClick = {
                if (Build.VERSION.SDK_INT >= 33 && !NativePush.permit(context)) permission.launch(Manifest.permission.POST_NOTIFICATIONS)
                else model.enableNativePush()
            }, enabled = !ui.busy) { Text(if (pending) "Retry registration" else "Enable notifications") }
        }
        if (ui.pushConsent != null || ui.pushServerRegistered == true) {
            OutlinedButton(onClick = model::disableNativePush, enabled = !ui.busy) { Text("Disable notifications") }
        }
        HorizontalDivider()
        Text("Group and channel alerts", style = MaterialTheme.typography.titleMedium)
        Text("Applies to all registered devices on this account. Muted chats stay quiet. Mentions-only also respects your mention preference.")
        val selected = ui.groupPushMode
        var change by remember(ui.identity?.id, selected) { mutableStateOf<GroupPushMode?>(null) }
        if (selected == null) Text("Group preference not confirmed. Refresh to check.")
        else GroupPushMode.entries.forEach { mode ->
            val label = when (mode) {
                GroupPushMode.NONE -> "None (default)"
                GroupPushMode.MENTIONS -> "Mentions only"
                GroupPushMode.ALL -> "All new group messages"
            }
            Row(Modifier.fillMaxWidth().heightIn(min = 48.dp).selectable(
                selected = mode == selected, enabled = !ui.busy && mode != selected,
                role = Role.RadioButton, onClick = { change = mode }),
                verticalAlignment = Alignment.CenterVertically) {
                RadioButton(selected = mode == selected, onClick = null, enabled = !ui.busy)
                Spacer(Modifier.width(12.dp))
                Text(label)
            }
        }
        change?.let { mode ->
            AlertDialog(onDismissRequest = { change = null },
                title = { Text("Change group alerts?") },
                text = { Text("This changes the account preference on registered Android and browser devices.") },
                confirmButton = { TextButton(onClick = { change = null; model.setGroupPushMode(mode) }) { Text("Save") } },
                dismissButton = { TextButton(onClick = { change = null }) { Text("Cancel") } })
        }
        HorizontalDivider()
        Text("Incoming call alerts", style = MaterialTheme.typography.titleMedium)
        Text("Optional generic call updates for this account. Opens Virexo to confirm any live incoming call. Server delivery and device notifications must also be enabled; no automatic answering.")
        val callAlerts = ui.incomingCallPush
        var callChange by remember(ui.identity?.id, callAlerts) { mutableStateOf<Boolean?>(null) }
        if (callAlerts == null) Text("Incoming call preference not confirmed. Refresh to check.")
        else Row(Modifier.fillMaxWidth().heightIn(min = 48.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("Background call updates", Modifier.weight(1f))
            Switch(checked = callAlerts, onCheckedChange = { callChange = it }, enabled = !ui.busy)
        }
        callChange?.let { desired ->
            AlertDialog(onDismissRequest = { callChange = null },
                title = { Text(if (desired) "Enable call alerts?" else "Disable call alerts?") },
                text = { Text("This affects registered devices on this account and respects muted or blocked contacts.") },
                confirmButton = { TextButton(onClick = { callChange = null; model.setIncomingCallPush(desired) }) { Text("Save") } },
                dismissButton = { TextButton(onClick = { callChange = null }) { Text("Cancel") } })
        }
        TextButton(onClick = { model.refreshPushSettings() }, enabled = !ui.busy) { Text("Refresh status") }
    }
}
