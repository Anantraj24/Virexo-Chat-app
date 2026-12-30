package com.virexo.app

import android.media.MediaDataSource
import java.io.IOException

/** Private bounded contents only; no file, external URI, or persistent playback cache. */
internal class AttachmentPlayback(val target: AttachmentTarget, bytes: ByteArray) {
    val source = PrivateAudioVideoSource(bytes)
}

internal class PrivateAudioVideoSource(bytes: ByteArray) : MediaDataSource() {
    private var data: ByteArray? = bytes.also { require(it.size in 1..MediaSelection.limit) }

    @Synchronized
    override fun readAt(position: Long, buffer: ByteArray, offset: Int, size: Int): Int {
        val current = data ?: throw IOException("Media preview closed")
        require(position >= 0 && offset >= 0 && size >= 0 && size <= buffer.size - offset)
        if (size == 0) return 0
        if (position >= current.size.toLong()) return -1
        val from = position.toInt()
        val length = minOf(size, current.size - from)
        current.copyInto(buffer, offset, from, from + length)
        return length
    }

    @Synchronized
    override fun getSize(): Long = data?.size?.toLong() ?: throw IOException("Media preview closed")

    @Synchronized
    override fun close() {
        data?.fill(0)
        data = null
    }
}
