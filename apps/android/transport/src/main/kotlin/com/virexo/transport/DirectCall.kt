package com.virexo.transport

import org.json.JSONObject

data class DirectCall(
    val id: String, val roomId: String, val callerId: String, val calleeId: String,
    val kind: String, val state: String, val createdAt: Long, val ringExpiresAt: Long,
    val acceptedAt: Long?, val endedAt: Long?, val reason: String?, val selectedSession: Boolean,
)
data class IncomingCallWake(val id: String, val expiresAt: Long)

data class CallHistoryEntry(
    val id: String, val roomId: String, val kind: String, val direction: String, val peer: Identity,
    val createdAt: Long, val acceptedAt: Long?, val endedAt: Long, val reason: String, val missed: Boolean,
)
data class CallHistoryPage(val entries: List<CallHistoryEntry>, val next: String?)

enum class CallAction(val value: String) {
    ACCEPT("accept"), CANCEL("cancel"), DECLINE("decline"), BUSY("busy"), HANGUP("hangup")
}
data class CallIceConfig(val servers: List<CallIceServer>, val policy: String)
class CallIceServer(val urls: List<String>, val username: String, val credential: String) {
    override fun toString() = "CallIceServer([redacted])"
}

/** Signal payloads contain private network details; never log their contents. */
sealed interface CallSignal {
    val callId: String
    class Description(override val callId: String, val kind: String, val sdp: String) : CallSignal {
        override fun toString() = "CallSignal.Description([redacted])"
    }
    class Ice(override val callId: String, val candidate: String, val sdpMid: String?, val sdpMLineIndex: Int?,
        val usernameFragment: String? = null) : CallSignal {
        override fun toString() = "CallSignal.Ice([redacted])"
    }
}

internal object CallSignalCodec {
    private fun valid(id: String) = id.matches(Regex("[a-zA-Z0-9_-]{1,100}"))
    fun encode(signal: CallSignal): JSONObject? {
        if (!valid(signal.callId)) return null
        val payload = JSONObject().put("callId", signal.callId)
        val description = JSONObject()
        return when (signal) {
            is CallSignal.Description -> {
                if (signal.kind !in setOf("offer", "answer") || signal.sdp.length > 24_000 || !signal.sdp.startsWith("v=0")) return null
                payload.put("kind", signal.kind).put("description", description.put("sdp", signal.sdp))
            }
            is CallSignal.Ice -> {
                if (!signal.candidate.startsWith("candidate:") || signal.candidate.length > 2048 ||
                    (signal.sdpMid?.length ?: 0) > 64 ||
                    signal.sdpMLineIndex != null && signal.sdpMLineIndex !in 0..63 ||
                    (signal.usernameFragment?.length ?: 0) > 256 ||
                    signal.sdpMid == null && signal.sdpMLineIndex == null) return null
                payload.put("kind", "ice").put("description", description.put("candidate", signal.candidate)
                    .put("sdpMid", signal.sdpMid ?: JSONObject.NULL)
                    .put("sdpMLineIndex", signal.sdpMLineIndex ?: JSONObject.NULL)
                    .put("usernameFragment", signal.usernameFragment ?: JSONObject.NULL))
            }
        }
    }

    fun decode(value: Any?): CallSignal? {
        val row = value as? JSONObject ?: return null
        val callId = row.opt("callId") as? String ?: return null
        val kind = row.opt("kind") as? String ?: return null
        val desc = row.opt("description") as? JSONObject ?: return null
        val output = when (kind) {
            "offer", "answer" -> CallSignal.Description(callId, kind, desc.opt("sdp") as? String ?: return null)
            "ice" -> {
                fun optionalString(key: String): String? = desc.opt(key)?.takeUnless { it == JSONObject.NULL }?.let {
                    it as? String ?: throw IllegalArgumentException("Invalid signal")
                }
                try {
                    val index = desc.opt("sdpMLineIndex")?.takeUnless { it == JSONObject.NULL }?.let { raw ->
                        (raw as? Number)?.toDouble()?.takeIf { it % 1 == 0.0 && it in 0.0..63.0 }?.toInt()
                            ?: return null
                    }
                    CallSignal.Ice(callId, desc.opt("candidate") as? String ?: return null,
                        optionalString("sdpMid"), index, optionalString("usernameFragment"))
                } catch (_: IllegalArgumentException) { return null }
            }
            else -> return null
        }
        return output.takeIf { encode(it) != null }
    }
}
