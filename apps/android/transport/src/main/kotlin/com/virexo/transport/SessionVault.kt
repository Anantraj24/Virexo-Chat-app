package com.virexo.transport

/**
 * One device's protected credentials. Only a trusted encrypted vault adapter may persist this
 * record. Do not pass it to UI state, telemetry, logs, or a plaintext preference/file.
 */
class VaultSession(
    val origin: String,
    val accountId: String,
    val accessToken: String,
    val refreshCookie: String,
) {
    override fun toString(): String = "VaultSession([redacted])"
}

/**
 * Opt-in, single-transport credential vault contract. Implementations must provide durable
 * atomic replacement/clearing and authenticated encryption at rest; this module supplies
 * no disk implementation. Throw on a failed read/write/clear, never silently report success.
 */
interface SessionVault {
    fun read(): VaultSession?
    fun replace(value: VaultSession)
    fun clear()
}
