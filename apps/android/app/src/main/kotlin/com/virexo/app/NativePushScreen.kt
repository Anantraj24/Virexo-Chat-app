package com.virexo.app

import android.Manifest
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay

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
            model.refreshPushSettings()
        }
    }
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Background chat updates", style = MaterialTheme.typography.titleLarge)
        Text("Optional notifications for unread direct messages. They show a generic update without names or message previews. Tapping opens Virexo.")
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
        TextButton(onClick = model::refreshPushSettings, enabled = !ui.busy) { Text("Refresh status") }
    }
}
