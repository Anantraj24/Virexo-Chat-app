package com.virexo.app

import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import java.util.UUID

internal data class ConversationMuteState(val accountId: String, val roomId: String, val muted: Boolean? = null,
    val requestId: UUID = UUID.randomUUID()) {
    fun scoped(account: String?, room: String?): Boolean = accountId == account && roomId == room
}

@Composable
internal fun ConversationMuteScreen(ui: ChatUi, model: ChatViewModel) {
    val preference = ui.muteState ?: return
    if (!preference.scoped(ui.identity?.id, ui.room?.id) || ui.cachedHistory) return
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Message alerts", style = MaterialTheme.typography.titleLarge)
        Text("Mute new message alerts for this conversation on your account. You can still read and send messages.")
        val muted = preference.muted
        Text(when (muted) {
            true -> "Muted"
            false -> "Not muted"
            null -> if (ui.busy) "Checking preference…" else "Preference not confirmed. Refresh to check."
        }, style = MaterialTheme.typography.titleMedium)
        if (muted != null) {
            Button(onClick = { model.changeConversationMute(!muted) }, enabled = !ui.busy,
                modifier = Modifier.fillMaxWidth()) { Text(if (muted) "Unmute chat" else "Mute chat") }
        }
        OutlinedButton(onClick = model::refreshConversationMute, enabled = !ui.busy,
            modifier = Modifier.fillMaxWidth()) { Text("Refresh preference") }
    }
}
