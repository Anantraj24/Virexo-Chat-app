package com.virexo.transport

import okhttp3.Call
import java.io.IOException
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference

class UploadCancelled : IOException("Attachment upload cancelled")

/** One user-initiated transfer. Cancellation is permanent; retry requires another explicit selection. */
class MediaUploadControl(private val onProgress: (Int) -> Unit = {}) {
    private val stopped = AtomicBoolean(false)
    private val current = AtomicReference<Call?>(null)
    private val last = AtomicInteger(-1)
    val cancelled: Boolean get() = stopped.get()

    fun cancel() {
        stopped.set(true)
        current.get()?.cancel()
    }

    fun checkActive() {
        if (cancelled) throw UploadCancelled()
    }

    internal fun bind(call: Call) {
        check(current.compareAndSet(null, call))
        if (cancelled) call.cancel()
    }

    internal fun unbind(call: Call) { current.compareAndSet(call, null) }

    internal fun begin() {
        checkActive()
        last.set(-1)
        report(0, 1)
    }

    internal fun report(sent: Int, total: Int) {
        val percent = (sent.toLong() * 100 / total).toInt().coerceIn(0, 100)
        if (!cancelled && last.getAndSet(percent) != percent) onProgress(percent)
    }
}
