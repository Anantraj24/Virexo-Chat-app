package com.virexo.app

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream

internal data class RawUploadInfo(
    val accountId: String, val roomId: String, val filename: String, val mime: String, val size: Int,
) {
    fun matches(account: String?, room: String?) = account == accountId && room == roomId
    override fun toString() = "RawUploadInfo([redacted])"
}

internal data class RawUpload(val info: RawUploadInfo, val bytes: ByteArray) {
    fun same(other: RawUpload) = info == other.info && bytes.contentEquals(other.bytes)
    fun clear() = bytes.fill(0)
    override fun toString() = "RawUpload([redacted])"
}

/** The plaintext representation is only used in memory before Keystore encryption. */
internal object RawUploadCodec {
    const val MAX_BYTES = MediaSelection.limit + 1024
    private val id = Regex("[a-zA-Z0-9_-]{1,128}")

    fun validate(value: RawUpload) {
        val info = value.info
        require(id.matches(info.accountId) && id.matches(info.roomId))
        require(info.size in 1..MediaSelection.limit && value.bytes.size == info.size)
        require(info.mime in MediaSelection.pickerTypes && info.filename.length in 1..160)
        require(MediaSelection.filename(info.filename, info.mime) == info.filename)
    }

    fun encode(value: RawUpload): ByteArray {
        validate(value)
        val info = value.info
        val header = ByteArrayOutputStream().let { buffer ->
            DataOutputStream(buffer).use { out ->
                out.writeInt(1)
                out.writeUTF(info.accountId)
                out.writeUTF(info.roomId)
                out.writeUTF(info.filename)
                out.writeUTF(info.mime)
                out.writeInt(info.size)
            }
            buffer.toByteArray()
        }
        return (header + value.bytes).also { require(it.size <= MAX_BYTES) }
    }

    fun decode(bytes: ByteArray, account: String, room: String): RawUpload {
        require(bytes.size in 1..MAX_BYTES)
        return DataInputStream(ByteArrayInputStream(bytes)).use { input ->
            require(input.readInt() == 1)
            val info = RawUploadInfo(input.readUTF(), input.readUTF(), input.readUTF(), input.readUTF(), input.readInt())
            require(info.matches(account, room) && info.size in 1..MediaSelection.limit && input.available() == info.size)
            val value = RawUpload(info, ByteArray(info.size).also { input.readFully(it) })
            try { validate(value); value } catch (failure: Exception) { value.clear(); throw failure }
        }
    }
}
