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
}
