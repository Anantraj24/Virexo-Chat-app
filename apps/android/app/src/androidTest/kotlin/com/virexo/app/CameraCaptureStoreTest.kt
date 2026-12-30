package com.virexo.app

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

@RunWith(AndroidJUnit4::class)
class CameraCaptureStoreTest {
    @Test fun createsOnlyScopedPrivateCaptureAndRemovesItWithoutLaunchingCamera() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val store = CameraCaptureStore(context)
        val captured = store.create("fixture-account", "fixture-room")
        try {
            assertTrue(captured.matches("fixture-account", "fixture-room"))
            assertFalse(captured.matches("another-account", "fixture-room"))
            assertFalse(captured.matches("fixture-account", "another-room"))
            assertEquals("content", captured.uri.scheme)
            assertEquals("${context.packageName}.camera-files", captured.uri.authority)
            assertEquals(File(context.cacheDir, "virexo-camera").canonicalFile, captured.file.canonicalFile.parentFile)
            context.contentResolver.openOutputStream(captured.uri, "w")!!.use { it.write(byteArrayOf(1, 2, 3)) }
            assertArrayEquals(byteArrayOf(1, 2, 3), context.contentResolver.openInputStream(captured.uri)!!.use { it.readBytes() })
        } finally {
            store.remove(captured)
        }
        assertFalse(captured.file.exists())
        val stale = store.create("fixture-account", "fixture-room")
        store.clearStale()
        assertFalse(stale.file.exists())
    }
}
