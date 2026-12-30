package com.virexo.app

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.core.content.FileProvider
import java.io.File

internal data class CameraCapture(val accountId: String, val roomId: String, val file: File, val uri: Uri) {
    fun matches(account: String?, room: String?) = accountId == account && roomId == room
}

internal class CameraCaptureStore(private val context: Context) {
    private val directory = File(context.cacheDir, "virexo-camera")
    private val authority = "${context.packageName}.camera-files"

    fun create(accountId: String, roomId: String): CameraCapture {
        check(directory.isDirectory || directory.mkdirs())
        val file = File.createTempFile("capture-", ".jpg", directory)
        return try {
            CameraCapture(accountId, roomId, file, FileProvider.getUriForFile(context, authority, file))
        } catch (failure: Exception) {
            file.delete()
            throw failure
        }
    }

    fun remove(capture: CameraCapture) {
        runCatching {
            context.revokeUriPermission(capture.uri, Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
        }
        capture.file.delete()
    }

    /** A newly created process has no trusted pending capture. Never recover a stale photo automatically. */
    fun clearStale() {
        directory.listFiles()?.filter { it.isFile && it.name.startsWith("capture-") && it.name.endsWith(".jpg") }
            ?.forEach { file ->
                runCatching {
                    context.revokeUriPermission(FileProvider.getUriForFile(context, authority, file),
                        Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
                }
                file.delete()
            }
    }
}
