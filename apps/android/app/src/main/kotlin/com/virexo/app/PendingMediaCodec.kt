package com.virexo.app

import com.virexo.transport.PrivateDraft
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream
import java.time.Instant

/** Only the uploaded draft ticket and optional explicit send intent, never attachment bytes. */
internal object PendingMediaCodec {
    const val MAX_BYTES = 16 * 1024
    private const val VERSION = 2
    private val id = Regex("[a-zA-Z0-9_-]{1,128}")
    private val draftId = Regex("[a-zA-Z0-9_-]{1,64}")
    private val sendKey = Regex("[a-zA-Z0-9_-]{1,100}")

    private fun validate(value: MediaDraftState) {
        val draft = value.draft
        val attempt = value.attempt
        require(id.matches(draft.accountId) && id.matches(draft.conversationId) && draftId.matches(draft.id))
        require(draft.filename.length in 1..160 && draft.filename == draft.filename.trim() &&
            draft.filename.all { it.code in 32..126 && it !in setOf('"', '\\', '/') })
        require(draft.type in setOf("image", "video", "audio", "document") && draft.size in 1..10 * 1024 * 1024)
        if (attempt != null) require(sendKey.matches(attempt.key) && attempt.caption.length <= 2000 && attempt.caption == attempt.caption.trim())
    }

    fun mayReplace(previous: MediaDraftState, next: MediaDraftState): Boolean =
        previous == next || previous.draft == next.draft && previous.attempt == null && next.attempt != null

    fun encode(value: MediaDraftState): ByteArray {
        validate(value)
        val draft = value.draft
        val attempt = value.attempt
        return ByteArrayOutputStream().let { bytes ->
            DataOutputStream(bytes).use { out ->
                out.writeInt(VERSION)
                out.writeUTF(draft.accountId)
                out.writeUTF(draft.conversationId)
                out.writeUTF(draft.id)
                out.writeUTF(draft.filename)
                out.writeUTF(draft.type)
                out.writeInt(draft.size)
                out.writeUTF(draft.expiresAt.toString())
                out.writeBoolean(attempt != null)
                if (attempt != null) {
                    out.writeUTF(attempt.key)
                    out.writeUTF(attempt.caption)
                }
            }
            bytes.toByteArray().also { require(it.size <= MAX_BYTES) }
        }
    }

    fun decode(bytes: ByteArray, account: String, room: String): MediaDraftState {
        require(bytes.size in 1..MAX_BYTES)
        return DataInputStream(ByteArrayInputStream(bytes)).use { input ->
            val version = input.readInt()
            require(version == 1 || version == VERSION)
            val draft = PrivateDraft(input.readUTF(), input.readUTF(), input.readUTF(), input.readUTF(),
                input.readUTF(), input.readInt(), Instant.parse(input.readUTF()))
            val attempted = version == 1 || input.readUnsignedByte().let { flag -> require(flag in 0..1); flag == 1 }
            val value = MediaDraftState(draft, if (attempted) MediaDraftState.SendAttempt(input.readUTF(), input.readUTF()) else null)
            require(input.read() == -1 && value.matches(account, room))
            validate(value)
            value
        }
    }
}
