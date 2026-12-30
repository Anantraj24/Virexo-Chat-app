package com.virexo.app

import com.virexo.transport.Chat
import com.virexo.transport.ChatMessage
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream
import java.time.Instant

internal data class CachedTextHistory(val room: Chat, val messages: List<ChatMessage>, val savedAt: Long)

/** Deliberately excludes media, reactions, receipts and permissions for cached actions. */
internal object HistoryCacheCodec {
    const val MAX_BYTES = 512 * 1024
    private const val VERSION = 1
    private fun validId(id: String) = id.matches(Regex("[a-zA-Z0-9_-]{1,128}"))

    private fun DataOutputStream.chat(chat: Chat) {
        require(validId(chat.id))
        writeUTF(chat.id)
        writeUTF(chat.name.take(200))
        writeBoolean(chat.announcementOnly)
        writeBoolean(chat.canPost)
        writeBoolean(chat.isGroup)
        writeBoolean(chat.isCommunityChannel)
    }

    private fun DataInputStream.chat(): Chat {
        val id = readUTF()
        require(validId(id))
        return Chat(id, readUTF().also { require(it.length <= 200) }, readBoolean(), readBoolean(),
            isGroup = readBoolean(), isCommunityChannel = readBoolean())
    }

    private fun encode(write: DataOutputStream.() -> Unit): ByteArray = ByteArrayOutputStream().let {
        DataOutputStream(it).use { stream -> stream.writeInt(VERSION); write.invoke(stream) }
        it.toByteArray().also { bytes -> require(bytes.size <= MAX_BYTES) }
    }

    private fun <T> decode(bytes: ByteArray, read: DataInputStream.() -> T): T {
        require(bytes.size in 4..MAX_BYTES)
        return DataInputStream(ByteArrayInputStream(bytes)).use { stream ->
            require(stream.readInt() == VERSION)
            val value = read.invoke(stream)
            require(stream.read() == -1)
            value
        }
    }

    fun inbox(chats: List<Chat>): ByteArray = encode {
        val recent = chats.take(40)
        writeInt(recent.size)
        recent.forEach { chat(it) }
    }

    fun readInbox(bytes: ByteArray): List<Chat> = decode(bytes) {
        val count = readInt()
        require(count in 0..40)
        List(count) { chat() }.also { require(it.distinctBy(Chat::id).size == it.size) }
    }

    fun history(room: Chat, messages: List<ChatMessage>, savedAt: Long): ByteArray = encode {
        require(savedAt >= 0)
        chat(room)
        writeLong(savedAt)
        val recent = messages.takeLast(40)
        writeInt(recent.size)
        recent.forEach { message ->
            require(validId(message.id) && validId(message.senderId))
            writeUTF(message.id)
            writeUTF(message.senderId)
            writeUTF(if (message.deleted) "" else message.content.take(2000))
            writeBoolean(message.deleted)
            writeBoolean(message.edited)
            writeUTF(message.senderName.orEmpty().take(200))
            writeLong(message.createdAt?.toEpochMilli() ?: -1L)
        }
    }

    fun readHistory(bytes: ByteArray): CachedTextHistory = decode(bytes) {
        val room = chat()
        val saved = readLong()
        val count = readInt()
        require(saved >= 0 && count in 0..40)
        val messages = List(count) {
            val id = readUTF()
            val sender = readUTF()
            val content = readUTF()
            val deleted = readBoolean()
            val edited = readBoolean()
            val name = readUTF()
            val time = readLong()
            require(validId(id) && validId(sender) && content.length <= 2000 && name.length <= 200 && (!deleted || content.isEmpty()))
            ChatMessage(id, sender, content, deleted, edited = edited, senderName = name.takeIf(String::isNotBlank),
                createdAt = if (time >= 0) Instant.ofEpochMilli(time) else null)
        }
        require(messages.distinctBy(ChatMessage::id).size == messages.size)
        CachedTextHistory(room, messages, saved)
    }
}
