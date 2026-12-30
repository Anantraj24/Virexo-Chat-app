package com.virexo.transport

import java.net.URI
import java.util.Locale

object AccountAccessInput {
    fun username(value: String): String? = value.trim().lowercase(Locale.ROOT)
        .takeIf { it.matches(Regex("[a-z0-9_]{3,30}")) }

    fun email(value: String): String? = value.trim().lowercase(Locale.ROOT)
        .takeIf { it.length <= 254 && it.matches(Regex("[^\\s@]+@[^\\s@]+[.][^\\s@]+")) }

    // Bcrypt uses at most 72 input bytes; don't silently accept truncated passwords.
    fun validPassword(value: String): Boolean =
        value.length >= 8 && value.any { it in '0'..'9' } && value.toByteArray(Charsets.UTF_8).size <= 72

    fun resetToken(value: String): String? {
        val input = value.trim()
        if (input.matches(Regex("[a-f0-9]{64}"))) return input
        if (input.length > 2048) return null
        val url = runCatching { URI(input) }.getOrNull() ?: return null
        if (url.scheme !in setOf("http", "https") || url.host == null || url.rawUserInfo != null ||
            url.path != "/reset-password" || url.rawFragment != null) return null
        return url.rawQuery?.takeIf { it.matches(Regex("token=[a-f0-9]{64}")) }?.substringAfter("token=")
    }
}
