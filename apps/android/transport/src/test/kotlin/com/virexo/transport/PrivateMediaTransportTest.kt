package com.virexo.transport

import com.sun.net.httpserver.HttpServer
import java.net.InetSocketAddress
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue

class PrivateMediaTransportTest {
    @Test fun privateDownloadRefreshesOnlyOnUnauthorizedAndRejectsRedirectsAndInvalidMetadata() {
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        val payload = byteArrayOf(1, 2, 3)
        var mode = "refresh"
        val auth = mutableListOf<String?>()
        var refreshes = 0
        var redirected = 0
        server.createContext("/api/v1/auth/login") { req ->
            req.requestBody.use { it.readBytes() }
            req.responseHeaders.add("Set-Cookie", "refreshToken=synthetic; HttpOnly; Path=/api/v1/auth")
            val body = """{"data":{"user":{"id":"u1","username":"fixture"},"accessToken":"old"}}""".toByteArray()
            req.sendResponseHeaders(200, body.size.toLong())
            req.responseBody.use { it.write(body) }
        }
        server.createContext("/api/v1/auth/refresh") { req ->
            refreshes++
            val body = """{"data":{"accessToken":"new"}}""".toByteArray()
            req.sendResponseHeaders(200, body.size.toLong())
            req.responseBody.use { it.write(body) }
        }
        server.createContext("/redirect-target") { req ->
            redirected++
            req.sendResponseHeaders(204, -1)
            req.close()
        }
        server.createContext("/api/v1/media/attachments/fixture/content") { req ->
            auth += req.requestHeaders.getFirst("Authorization")
            when {
                mode == "refresh" && auth.last() == "Bearer old" -> {
                    val body = """{"error":{"code":"TOKEN_EXPIRED"}}""".toByteArray()
                    req.sendResponseHeaders(401, body.size.toLong())
                    req.responseBody.use { it.write(body) }
                }
                mode == "redirect" -> {
                    req.responseHeaders.add("Location", "http://127.0.0.1:${server.address.port}/redirect-target")
                    req.sendResponseHeaders(302, -1)
                    req.close()
                }
                else -> {
                    req.responseHeaders.add("Content-Type", if (mode == "wrong-type") "text/html" else "image/png")
                    val bytes = if (mode == "wrong-size") byteArrayOf(1, 2, 3, 4) else payload
                    req.sendResponseHeaders(200, bytes.size.toLong())
                    req.responseBody.use { it.write(bytes) }
                }
            }
        }
        server.start()
        try {
            val api = VirexoApi("http://127.0.0.1:${server.address.port}", allowLocalHttp = true)
            api.login("fixture", "synthetic")
            val attachment = PrivateAttachment("fixture", "test.png", "image", payload.size)
            val result = api.readPrivateAttachment("u1", attachment)
            assertEquals("image/png", result.mimeType)
            assertTrue(result.bytes.contentEquals(payload))
            assertEquals(listOf<String?>("Bearer old", "Bearer new"), auth.toList())
            assertEquals(1, refreshes)

            mode = "redirect"
            assertEquals(302, assertFailsWith<ApiFailure> { api.readPrivateAttachment("u1", attachment) }.status)
            assertEquals(0, redirected)
            mode = "wrong-type"
            assertEquals("INVALID_MEDIA_RESPONSE", assertFailsWith<ApiFailure> { api.readPrivateAttachment("u1", attachment) }.code)
            mode = "wrong-size"
            assertEquals("INVALID_MEDIA_RESPONSE", assertFailsWith<ApiFailure> { api.readPrivateAttachment("u1", attachment) }.code)
            val calls = auth.size
            assertEquals("SESSION_CHANGED", assertFailsWith<ApiFailure> { api.readPrivateAttachment("other", attachment) }.code)
            assertFailsWith<IllegalArgumentException> { api.readPrivateAttachment("u1", attachment.copy(id = "../redirect-target")) }
            assertEquals(calls, auth.size)
            assertEquals(1, refreshes)
        } finally {
            server.stop(0)
        }
    }
    @Test fun activeUploadCancellationDoesNotClaimServerSuccessAndPrecancelNeverSends() {
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        val reached = java.util.concurrent.CountDownLatch(1)
        val release = java.util.concurrent.CountDownLatch(1)
        val requests = java.util.concurrent.atomic.AtomicInteger()
        server.createContext("/api/v1/auth/login") { req ->
            req.requestBody.use { it.readBytes() }
            val body = """{"data":{"user":{"id":"u1","username":"fixture"},"accessToken":"fixture"}}""".toByteArray()
            req.sendResponseHeaders(200, body.size.toLong())
            req.responseBody.use { it.write(body) }
        }
        server.createContext("/api/v1/media/conversations/room/drafts") { req ->
            requests.incrementAndGet()
            req.requestBody.use { it.readBytes() }
            reached.countDown()
            release.await(5, java.util.concurrent.TimeUnit.SECONDS)
            val body = """{"data":{"draft":{"id":"draft","conversationId":"room","filename":"file.png","type":"image","size":100000,"expiresAt":"2030-01-01T00:00:00Z"}}}""".toByteArray()
            runCatching { req.sendResponseHeaders(201, body.size.toLong()); req.responseBody.use { it.write(body) } }
            req.close()
        }
        server.start()
        val executor = java.util.concurrent.Executors.newSingleThreadExecutor()
        try {
            val api = VirexoApi("http://127.0.0.1:${server.address.port}", allowLocalHttp = true)
            api.login("fixture", "synthetic")
            val stopped = MediaUploadControl().apply { cancel() }
            assertFailsWith<UploadCancelled> { api.uploadPrivateDraft("u1", "room", "file.png", "image/png", byteArrayOf(1), stopped) }
            assertEquals(0, requests.get())
            val progress = java.util.concurrent.CopyOnWriteArrayList<Int>()
            val control = MediaUploadControl(progress::add)
            val result = executor.submit<Throwable?> {
                runCatching { api.uploadPrivateDraft("u1", "room", "file.png", "image/png", ByteArray(100000), control) }.exceptionOrNull()
            }
            assertTrue(reached.await(5, java.util.concurrent.TimeUnit.SECONDS))
            control.cancel()
            assertTrue(result.get(5, java.util.concurrent.TimeUnit.SECONDS) is UploadCancelled)
            assertEquals(1, requests.get())
            assertEquals(0, progress.first())
            assertEquals(100, progress.last())
            assertTrue(progress.zipWithNext().all { (a, b) -> a <= b })
        } finally {
            release.countDown()
            executor.shutdownNow()
            server.stop(0)
        }
    }
}
