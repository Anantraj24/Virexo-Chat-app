package com.virexo.app

import java.io.ByteArrayOutputStream
import java.io.InputStream

internal object MediaSelection {
    const val limit = 10 * 1024 * 1024
    private val extensions = mapOf(
        "image/jpeg" to "jpg", "image/png" to "png", "image/gif" to "gif", "image/webp" to "webp",
        "video/mp4" to "mp4", "video/webm" to "webm",
        "audio/mpeg" to "mp3", "audio/wav" to "wav", "audio/webm" to "webm", "audio/ogg" to "ogg",
        "application/pdf" to "pdf",
    )

    val pickerTypes: Array<String> get() = extensions.keys.toTypedArray()

    fun filename(displayName: String?, mime: String): String {
        val extension = extensions[mime] ?: throw IllegalArgumentException("Unsupported file type.")
        val base = displayName.orEmpty().substringAfterLast('/').substringAfterLast('\\')
            .substringBeforeLast('.').map { if (it.isLetterOrDigit() && it.code < 128 || it in " _-") it else '_' }
            .joinToString("").trim().take(145).trim().ifBlank { "attachment" }
        return "$base.$extension"
    }

    /** Count actual bytes; a document provider's reported size may be absent or inaccurate. */
    fun read(input: InputStream, declaredSize: Long?, checkActive: () -> Unit = {}): ByteArray {
        return input.use {
            checkActive()
            require(declaredSize == null || declaredSize in 1..limit.toLong()) { "Choose a nonempty file up to 10 MiB." }
            val output = ByteArrayOutputStream()
            val buffer = ByteArray(32 * 1024)
            while (true) {
                checkActive()
                val count = it.read(buffer, 0, minOf(buffer.size, limit + 1 - output.size()))
                if (count < 0) break
                if (count == 0) {
                    val next = it.read()
                    if (next < 0) break
                    output.write(next)
                } else output.write(buffer, 0, count)
                require(output.size() <= limit) { "Choose a file up to 10 MiB." }
            }
            checkActive()
            require(output.size() > 0) { "Choose a nonempty file." }
            output.toByteArray()
        }
    }
}
