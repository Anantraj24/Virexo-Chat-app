package com.virexo.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewmodel.compose.viewModel

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            val color = if (isSystemInDarkTheme()) darkColorScheme() else lightColorScheme()
            MaterialTheme(colorScheme = color) { VirexoScreen() }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun VirexoScreen(model: ChatViewModel = viewModel()) {
    val ui = model.state
    BackHandler(enabled = ui.room != null && !ui.busy) { model.backToInbox() }
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(ui.room?.name ?: "Virexo") },
                navigationIcon = {
                    if (ui.room != null) TextButton(onClick = model::backToInbox, enabled = !ui.busy) { Text("Chats") }
                },
                actions = {
                    if (ui.identity != null && ui.room == null) {
                        TextButton(onClick = model::logout, enabled = !ui.busy) { Text("Sign out") }
                    }
                },
            )
        }
    ) { padding ->
        Column(Modifier.padding(padding).imePadding().padding(horizontal = 16.dp).fillMaxSize()) {
            if (ui.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            ui.notice?.let { Text(it, color = MaterialTheme.colorScheme.error, modifier = Modifier.padding(vertical = 10.dp)) }
            when {
                ui.identity == null -> LoginScreen(ui.busy, model::login)
                ui.room == null -> {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text("Chats", style = MaterialTheme.typography.titleLarge)
                        TextButton(onClick = model::refresh, enabled = !ui.busy) { Text("Refresh") }
                    }
                    if (ui.chats.isEmpty() && !ui.busy) Text("No conversations yet.")
                    LazyColumn {
                        items(ui.chats, key = { it.id }) { chat ->
                            OutlinedButton(
                                onClick = { model.open(chat) },
                                enabled = !ui.busy,
                                modifier = Modifier.fillMaxWidth().padding(vertical = 3.dp),
                            ) { Text(chat.name) }
                        }
                    }
                }
                else -> {
                    TextButton(onClick = model::refresh, enabled = !ui.busy) { Text("Refresh messages") }
                    LazyColumn(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        items(ui.messages, key = { it.id }) { message ->
                            Card(Modifier.fillMaxWidth()) {
                                Column(Modifier.padding(12.dp)) {
                                    Text(if (message.senderId == ui.identity.id) "You" else "Member",
                                        style = MaterialTheme.typography.labelMedium)
                                    Text(if (message.deleted) "Message deleted" else message.content)
                                }
                            }
                        }
                    }
                    if (ui.queuedCount > 0) {
                        Text("Messages queued. Refresh to retry.", modifier = Modifier.padding(top = 8.dp))
                    }
                    Row(Modifier.fillMaxWidth().padding(vertical = 8.dp)) {
                        OutlinedTextField(
                            ui.composer, model::editComposer, Modifier.weight(1f),
                            label = { Text("Message") }, enabled = !ui.busy && !ui.room.announcementOnly,
                        )
                        TextButton(
                            onClick = model::send,
                            enabled = !ui.busy && !ui.room.announcementOnly && ui.composer.isNotBlank(),
                        ) { Text("Send") }
                    }
                }
            }
        }
    }
}

@Composable
private fun LoginScreen(busy: Boolean, login: (String, String) -> Unit) {
    var identifier by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    Column(Modifier.fillMaxWidth().padding(vertical = 16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text("Sign in", style = MaterialTheme.typography.headlineMedium)
        OutlinedTextField(identifier, { identifier = it }, Modifier.fillMaxWidth(),
            label = { Text("Username or email") }, singleLine = true, enabled = !busy)
        OutlinedTextField(password, { password = it }, Modifier.fillMaxWidth(),
            label = { Text("Password") }, singleLine = true, enabled = !busy,
            visualTransformation = PasswordVisualTransformation(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password))
        Button(onClick = { login(identifier.trim(), password); password = "" }, enabled = !busy && identifier.isNotBlank() && password.isNotEmpty()) {
            Text("Sign in")
        }
    }
}
