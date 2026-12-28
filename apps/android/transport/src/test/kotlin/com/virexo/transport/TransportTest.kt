package com.virexo.transport

import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import java.net.InetSocketAddress
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertTrue

class TransportTest {
    @Test fun requiresHttpsOutsideExplicitLocalDebug() {
        assertFailsWith<IllegalArgumentException> { VirexoApi("http://example.test", allowLocalHttp = true) }
        assertFailsWith<IllegalArgumentException> { VirexoApi("http://10.0.2.2:5000") }
        assertFailsWith<IllegalArgumentException> { VirexoApi("https://example.test/another/path") }
    }

    @Test fun refreshesOnUnauthorizedAndReusesTheExactMessageKey() {
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        val bodies = mutableListOf<String>()
        val auth = mutableListOf<String>()
        val refreshCookies = mutableListOf<String>()
        val logoutCookies = mutableListOf<String>()
        fun HttpExchange.reply(status: Int, data: String) {
            responseHeaders.add("Content-Type", "application/json")
            val bytes = data.toByteArray()
            sendResponseHeaders(status, bytes.size.toLong())
            responseBody.use { it.write(bytes) }
        }
        server.createContext("/api/v1/auth/login") { request ->
            request.requestBody.use { it.readBytes() }
            request.responseHeaders.add("Set-Cookie", "refreshToken=first; HttpOnly; Path=/api/v1/auth")
            request.reply(200, """{"data":{"user":{"id":"u1","username":"fixture"},"accessToken":"initial"}}""")
        }
        server.createContext("/api/v1/auth/refresh") { request ->
            refreshCookies += request.requestHeaders.getFirst("Cookie")
            request.responseHeaders.add("Set-Cookie", "refreshToken=rotated; HttpOnly; Path=/api/v1/auth")
            request.reply(200, """{"data":{"accessToken":"updated"}}""")
        }
        server.createContext("/api/v1/messages") { request ->
            bodies += request.requestBody.use { it.readBytes().decodeToString() }
            auth += request.requestHeaders.getFirst("Authorization")
            if (auth.last() == "Bearer initial") request.reply(401, """{"error":{"code":"EXPIRED"}}""")
            else request.reply(201, """{"data":{"message":{"id":"m1"}}}""")
        }
        server.createContext("/api/v1/auth/logout") { request ->
            logoutCookies += request.requestHeaders.getFirst("Cookie")
            request.reply(200, """{"data":{}}""")
        }
        server.start()
        try {
            val api = VirexoApi("http://127.0.0.1:${server.address.port}", allowLocalHttp = true)
            assertEquals("fixture", api.login("fixture", "synthetic credentials").username)
            assertEquals("m1", api.sendText("room_1", "A test message", "stable-send-key"))
            assertEquals(listOf("Bearer initial", "Bearer updated"), auth)
            assertEquals(listOf("refreshToken=first"), refreshCookies)
            assertEquals(2, bodies.size)
            assertEquals(bodies[0], bodies[1])
            assertTrue(bodies.first().contains("stable-send-key"))
            api.logout()
            assertEquals(listOf("refreshToken=rotated"), logoutCookies)
            assertEquals("SIGN_IN_REQUIRED", assertFailsWith<ApiFailure> { api.conversations() }.code)
        } finally {
            server.stop(0)
        }
    }
}
