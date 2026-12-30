package com.virexo.app

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import com.virexo.transport.AccountAccessInput

internal enum class AccountAccessMode { SIGN_UP, RECOVER }

@Composable
internal fun NativeAccountAccess(mode: AccountAccessMode, busy: Boolean, model: ChatViewModel) {
    var username by remember(mode) { mutableStateOf("") }
    var email by remember(mode) { mutableStateOf("") }
    var password by remember(mode) { mutableStateOf("") }
    var confirmation by remember(mode) { mutableStateOf("") }
    var token by remember(mode) { mutableStateOf("") }
    val validPassword = AccountAccessInput.validPassword(password) && password == confirmation
    Column(Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(if (mode == AccountAccessMode.SIGN_UP) "Create account" else "Recover account", style = MaterialTheme.typography.headlineMedium)
        if (mode == AccountAccessMode.SIGN_UP) {
            OutlinedTextField(username, { username = it.take(30) }, Modifier.fillMaxWidth(), label = { Text("Username") },
                singleLine = true, enabled = !busy)
        }
        OutlinedTextField(email, { email = it.take(254) }, Modifier.fillMaxWidth(), label = { Text("Email address") },
            singleLine = true, enabled = !busy, keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email))
        if (mode == AccountAccessMode.RECOVER) {
            Text("If your account is eligible, we can request an email reset link. Open it in your browser or paste the link below.")
            Button(onClick = { model.requestPasswordReset(email) }, enabled = !busy && AccountAccessInput.email(email) != null) {
                Text("Request reset link")
            }
            HorizontalDivider()
            OutlinedTextField(token, { token = it.take(2048) }, Modifier.fillMaxWidth(), label = { Text("Reset link or token") },
                visualTransformation = PasswordVisualTransformation(), singleLine = true, enabled = !busy)
        }
        OutlinedTextField(password, { password = it.take(72) }, Modifier.fillMaxWidth(),
            label = { Text(if (mode == AccountAccessMode.SIGN_UP) "Password" else "New password") },
            visualTransformation = PasswordVisualTransformation(), singleLine = true, enabled = !busy,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password))
        OutlinedTextField(confirmation, { confirmation = it.take(72) }, Modifier.fillMaxWidth(), label = { Text("Confirm password") },
            visualTransformation = PasswordVisualTransformation(), singleLine = true, enabled = !busy,
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password))
        Text("Use at least 8 characters and a number, up to 72 UTF-8 bytes.", style = MaterialTheme.typography.bodySmall)
        if (mode == AccountAccessMode.SIGN_UP) {
            Button(onClick = { model.signUp(username, email, password); password = ""; confirmation = "" },
                enabled = !busy && AccountAccessInput.username(username) != null && AccountAccessInput.email(email) != null && validPassword) { Text("Create account") }
        } else {
            Button(onClick = { model.resetPassword(token, password); password = ""; confirmation = ""; token = "" },
                enabled = !busy && AccountAccessInput.resetToken(token) != null && validPassword) { Text("Reset password") }
        }
        TextButton(onClick = model::closeAccountAccess, enabled = !busy) { Text("Back to sign in") }
    }
}
