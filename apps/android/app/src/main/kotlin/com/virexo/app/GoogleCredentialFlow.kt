package com.virexo.app

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import kotlinx.coroutines.CancellationException

private tailrec fun Context.activity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.activity()
    else -> null
}

@Composable
internal fun GoogleCredentialFlow(ui: ChatUi, model: ChatViewModel) {
    val attempt = ui.googleAttempt ?: return
    val context = LocalContext.current
    LaunchedEffect(attempt) {
        try {
            val activity = context.activity() ?: error("Foreground activity required")
            val option = GetSignInWithGoogleOption.Builder(attempt.clientId)
                .setNonce(attempt.nonce).build()
            val request = GetCredentialRequest.Builder().addCredentialOption(option).build()
            val credential = CredentialManager.create(activity).getCredential(context = activity, request = request).credential
            if (credential !is CustomCredential ||
                credential.type != GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
                model.cancelGoogleFlow(attempt, "Google did not return a valid credential.")
            } else {
                val token = GoogleIdTokenCredential.createFrom(credential.data).idToken
                model.finishGoogleFlow(attempt, token)
            }
        } catch (cancelled: CancellationException) {
            model.cancelGoogleFlow(attempt)
            throw cancelled
        } catch (_: GetCredentialCancellationException) {
            model.cancelGoogleFlow(attempt, "Google sign-in cancelled.")
        } catch (_: GetCredentialException) {
            model.cancelGoogleFlow(attempt, "Google sign-in unavailable. You can use another sign-in method.")
        } catch (_: Exception) {
            model.cancelGoogleFlow(attempt, "Google credential could not be read. Try again.")
        }
    }
}

@Composable
internal fun GoogleAccountScreen(ui: ChatUi, model: ChatViewModel) {
    var confirming by remember(ui.identity?.id, ui.googleLinked) { mutableStateOf(false) }
    val busy = ui.busy || ui.googleAttempt != null
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("Google sign-in", style = MaterialTheme.typography.titleLarge)
        when (ui.googleLinked) {
            null -> Text("Link status unavailable. Refresh to check.")
            true -> Text("Google is linked to this Virexo account. Disconnecting requires your working password.")
            false -> Text("Connect your Google account to sign in on another device. Your existing Virexo password is required.")
        }
        TextButton(onClick = model::refreshGoogleSettings, enabled = !busy) { Text("Refresh") }
        if (ui.googleLinked == true || ui.googleLinked == false && ui.googleAvailable) {
            Button(onClick = { confirming = true }, enabled = !busy) {
                Text(if (ui.googleLinked == true) "Disconnect Google" else "Connect Google")
            }
        } else if (ui.googleLinked == false) Text("Google sign-in is not configured on the server.")
    }
    if (confirming) {
        var password by remember { mutableStateOf("") }
        AlertDialog(onDismissRequest = { confirming = false },
            title = { Text(if (ui.googleLinked == true) "Disconnect Google?" else "Connect Google") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Confirm your current Virexo password.")
                    OutlinedTextField(password, { password = it.take(512) }, label = { Text("Password") },
                        singleLine = true, visualTransformation = PasswordVisualTransformation())
                }
            },
            confirmButton = { TextButton(onClick = {
                confirming = false
                if (ui.googleLinked == true) model.unlinkGoogle(password) else model.startGoogleLink(password)
                password = ""
            }, enabled = !busy && password.isNotBlank()) { Text("Continue") } },
            dismissButton = { TextButton(onClick = { confirming = false }) { Text("Cancel") } })
    }
}
