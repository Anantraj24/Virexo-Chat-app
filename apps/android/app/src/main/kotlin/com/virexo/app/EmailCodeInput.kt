package com.virexo.app

import java.util.Locale

internal object EmailCodeInput {
    const val resendDelayMillis = 60_000L

    fun normalizedEmail(value: String): String? = value.trim().lowercase(Locale.ROOT)
        .takeIf { it.length in 3..254 && it.matches(Regex("[^\\s@]+@[^\\s@]+")) }

    fun digits(value: String): String = value.filter { it in '0'..'9' }.take(6)

    fun validCode(value: String): Boolean = value.length == 6 && value.all { it in '0'..'9' }

    fun resendSeconds(deadline: Long, now: Long): Long = (deadline - now)
        .coerceAtLeast(0L).let { (it + 999L) / 1000L }
}
