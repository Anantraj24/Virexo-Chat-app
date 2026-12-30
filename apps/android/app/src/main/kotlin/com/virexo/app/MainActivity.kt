package com.virexo.app

import android.os.Bundle
import android.os.SystemClock
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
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
import com.virexo.transport.LoginSession
import kotlinx.coroutines.delay
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle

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
    BackHandler(enabled = !ui.busy && (ui.room != null || ui.devicesOpen || ui.emailCodeMode)) {
        when {
            ui.devicesOpen -> model.closeDevices()
            ui.emailCodeMode -> model.cancelEmailCode()
            else -> model.backToInbox()
        }
    }
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text(if (ui.devicesOpen) "Linked devices" else ui.room?.name ?: "Virexo") },
                navigationIcon = {
                    if (ui.devicesOpen) TextButton(onClick = model::closeDevices, enabled = !ui.busy) { Text("Chats") }
                    else if (ui.room != null) TextButton(onClick = model::backToInbox, enabled = !ui.busy) { Text("Chats") }
                },
                actions = {
                    if (ui.identity != null && ui.room == null && !ui.devicesOpen) {
                        TextButton(onClick = model::logout, enabled = !ui.busy) { Text("Sign out") }
                    }
                },
            )
        }
    ) { padding ->
        Column(Modifier.padding(padding).imePadding().padding(horizontal = 16.dp).fillMaxSize()) {
            if (ui.busy) LinearProgressIndicator(Modifier.fillMaxWidth())
            ui.notice?.let { Text(it, color = MaterialTheme.colorScheme.onSurface, modifier = Modifier.padding(vertical = 10.dp)) }
            when {
                ui.restoreLocked -> LockedSignInScreen(ui.busy, model::restoreSavedSession, model::forgetSavedSession)
                ui.identity == null -> if (ui.emailCodeMode) {
                    EmailCodeScreen(ui, model::requestCode, model::verifyCode, model::cancelEmailCode)
                } else LoginScreen(ui.busy, model::login, model::openEmailCode)
                ui.devicesOpen -> DevicesScreen(ui, model::openDevices, model::revokeDevice, model::logoutAll)
                ui.room == null -> {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text("Chats", style = MaterialTheme.typography.titleLarge)
                        TextButton(onClick = model::refresh, enabled = !ui.busy) { Text("Refresh") }
                    }
                    TextButton(onClick = model::openDevices, enabled = !ui.busy) { Text("Linked devices") }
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
private fun LoginScreen(busy: Boolean, login: (String, String) -> Unit, openEmailCode: () -> Unit) {
    var identifier by remember { mutableStateOf("") }
    var password by remember { mutableStateOf("") }
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(vertical = 16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text("Sign in", style = MaterialTheme.typography.headlineMedium)
        OutlinedTextField(identifier, { identifier = it }, Modifier.fillMaxWidth(),
            label = { Text("Username or email") }, singleLine = true, enabled = !busy)
        OutlinedTextField(password, { password = it }, Modifier.fillMaxWidth(),
            label = { Text("Password") }, singleLine = true, enabled = !busy,
            visualTransformation = PasswordVisualTransformation(), keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password))
        Button(onClick = { login(identifier.trim(), password); password = "" }, enabled = !busy && identifier.isNotBlank() && password.isNotEmpty()) {
            Text("Sign in")
        }
        TextButton(onClick = openEmailCode, enabled = !busy) { Text("Use an email code instead") }
    }
}

@Composable
private fun EmailCodeScreen(
    ui: ChatUi,
    request: (String) -> Unit,
    verify: (String) -> Unit,
    cancel: () -> Unit,
) {
    var email by remember { mutableStateOf(ui.codeEmail.orEmpty()) }
    var code by remember(ui.codeEmail) { mutableStateOf("") }
    var remaining by remember(ui.resendDeadline) {
        mutableLongStateOf(EmailCodeInput.resendSeconds(ui.resendDeadline, SystemClock.elapsedRealtime()))
    }
    LaunchedEffect(ui.resendDeadline) {
        while (true) {
            remaining = EmailCodeInput.resendSeconds(ui.resendDeadline, SystemClock.elapsedRealtime())
            if (remaining == 0L) break
            delay(250)
        }
    }
    Column(
        Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text("Sign in with a code", style = MaterialTheme.typography.headlineMedium)
        Text("Use the verified email address on your Virexo account.")
        val requestedEmail = ui.codeEmail
        if (requestedEmail == null) {
            OutlinedTextField(email, { email = it.take(254) }, Modifier.fillMaxWidth(),
                label = { Text("Email address") }, singleLine = true, enabled = !ui.busy,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email))
            Button(onClick = { request(email) },
                enabled = !ui.busy && remaining == 0L && EmailCodeInput.normalizedEmail(email) != null) {
                Text(if (remaining == 0L) "Request code" else "Wait ${remaining}s")
            }
        } else {
            Text("Email: $requestedEmail", style = MaterialTheme.typography.bodyMedium)
            Text("Enter the six-digit code if you receive one. It expires in ten minutes.")
            OutlinedTextField(code, { code = EmailCodeInput.digits(it) }, Modifier.fillMaxWidth(),
                label = { Text("Sign-in code") }, singleLine = true, enabled = !ui.busy,
                visualTransformation = PasswordVisualTransformation(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword))
            Button(onClick = { verify(code); code = "" },
                enabled = !ui.busy && EmailCodeInput.validCode(code)) { Text("Verify and sign in") }
            TextButton(onClick = { code = ""; request(requestedEmail) },
                enabled = !ui.busy && remaining == 0L) {
                Text(if (remaining == 0L) "Request another code" else "Request again in ${remaining}s")
            }
        }
        TextButton(onClick = cancel, enabled = !ui.busy) { Text("Back to password sign-in") }
    }
}

@Composable
private fun DevicesScreen(
    ui: ChatUi,
    refresh: () -> Unit,
    revoke: (String) -> Unit,
    logoutAll: () -> Unit,
) {
    var selected by remember { mutableStateOf<LoginSession?>(null) }
    var all by remember { mutableStateOf(false) }
    val format = remember { DateTimeFormatter.ofLocalizedDateTime(FormatStyle.MEDIUM).withZone(ZoneId.systemDefault()) }
    Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("Manage active sign-ins", style = MaterialTheme.typography.titleLarge)
        Text("Sign out a session you no longer recognize. The server must confirm removal.")
        TextButton(onClick = refresh, enabled = !ui.busy) { Text("Refresh sessions") }
        if (ui.devices == null && !ui.busy) Text("Sessions not loaded. Try refreshing.")
        LazyColumn(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            items(ui.devices.orEmpty(), key = { it.id }) { session ->
                OutlinedCard(Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text(if (session.current) "This device" else "Other sign-in", style = MaterialTheme.typography.titleMedium)
                        Text("Session: …${session.id.takeLast(8)}", style = MaterialTheme.typography.labelMedium)
                        Text("Updated: ${format.format(session.rotatedAt)}")
                        Text("Expires: ${format.format(session.expiresAt)}")
                        if (!session.current) TextButton(onClick = { selected = session }, enabled = !ui.busy) {
                            Text("Sign out session")
                        }
                    }
                }
            }
        }
        OutlinedButton(onClick = { all = true }, enabled = !ui.busy, modifier = Modifier.fillMaxWidth()) {
            Text("Sign out all devices")
        }
    }
    val target = selected
    if (target != null || all) {
        AlertDialog(
            onDismissRequest = { selected = null; all = false },
            title = { Text(if (all) "Sign out everywhere?" else "Sign out this session?") },
            text = { Text(if (all) "This will end every active sign-in, including this device." else
                "The other session will lose access after the server confirms.") },
            confirmButton = {
                TextButton(onClick = {
                    if (all) logoutAll() else target?.let { revoke(it.id) }
                    selected = null
                    all = false
                }, enabled = !ui.busy) { Text("Sign out") }
            },
            dismissButton = { TextButton(onClick = { selected = null; all = false }) { Text("Cancel") } },
        )
    }
}

@Composable
private fun LockedSignInScreen(busy: Boolean, retry: () -> Unit, forget: () -> Unit) {
    var confirmForget by remember { mutableStateOf(false) }
    Column(
        Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(vertical = 20.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text("Saved sign-in locked", style = MaterialTheme.typography.headlineMedium)
        Text(if (busy) "Checking your saved sign-in…" else
            "Your account stays locked until Virexo verifies the saved session with the server.")
        Button(onClick = retry, enabled = !busy, modifier = Modifier.fillMaxWidth()) {
            Text("Retry saved sign-in")
        }
        TextButton(onClick = { confirmForget = true }, enabled = !busy) {
            Text("Forget saved sign-in")
        }
    }
    if (confirmForget) {
        AlertDialog(
            onDismissRequest = { confirmForget = false },
            title = { Text("Forget this saved sign-in?") },
            text = { Text("This removes saved credentials on this device only. Pending messages stay locked to their original account and may retry if you sign back in.") },
            confirmButton = { TextButton(onClick = { confirmForget = false; forget() }) { Text("Forget sign-in") } },
            dismissButton = { TextButton(onClick = { confirmForget = false }) { Text("Cancel") } },
        )
    }
}
