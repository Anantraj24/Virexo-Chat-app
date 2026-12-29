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

    @Test fun validatesDeviceSessionResponsesAndNeverAttachesRefreshCookieToSessionApi() {
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        val own = "00000000-0000-4000-8000-000000000001"
        val remote = "00000000-0000-4000-8000-000000000002"
        var malformed = false
        var wrongRevokeId = false
        val deviceCookies = mutableListOf<String?>()
        val deviceAuthorization = mutableListOf<String?>()
        fun HttpExchange.reply(status: Int, data: String) {
            responseHeaders.add("Content-Type", "application/json")
            val bytes = data.toByteArray()
            sendResponseHeaders(status, bytes.size.toLong())
            responseBody.use { it.write(bytes) }
        }
        server.createContext("/api/v1/auth/methods") { req ->
            req.reply(200, """{"data":{"emailCode":false,"google":true}}""")
        }
        server.createContext("/api/v1/auth/login") { req ->
            req.requestBody.use { it.readBytes() }
            req.responseHeaders.add("Set-Cookie", "refreshToken=fixture-only; HttpOnly; Path=/api/v1/auth")
            req.reply(200, """{"data":{"user":{"id":"u1","username":"fixture"},"accessToken":"initial"}}""")
        }
        server.createContext("/api/v1/auth/sessions") { req ->
            deviceCookies.add(req.requestHeaders.getFirst("Cookie"))
            deviceAuthorization.add(req.requestHeaders.getFirst("Authorization"))
            if (req.requestMethod == "GET") {
                val current = if (malformed) "\"true\"" else "true"
                req.reply(200, """{"data":{"sessions":[{"id":"$own","rotatedAt":"2026-12-01T00:00:00Z","expiresAt":"2027-01-01T00:00:00Z","current":$current}]}}""")
            } else {
                val id = req.requestURI.path.substringAfterLast('/')
                req.reply(200, """{"data":{"id":"${if (wrongRevokeId) remote else id}","revoked":true,"current":${id == own}}}""")
            }
        }
        server.start()
        try {
            val api = VirexoApi("http://127.0.0.1:${server.address.port}", allowLocalHttp = true)
            assertEquals(AuthMethods(emailCode = false, google = true), api.authMethods())
            api.login("fixture", "synthetic credentials")
            assertEquals(own, api.loginSessions().single().id)
            assertTrue(api.loginSessions().single().current)
            malformed = true
            assertEquals("INVALID_RESPONSE", assertFailsWith<ApiFailure> { api.loginSessions() }.code)
            malformed = false
            wrongRevokeId = true
            assertEquals("INVALID_RESPONSE", assertFailsWith<ApiFailure> { api.revokeLoginSession(own) }.code)
            wrongRevokeId = false
            assertEquals(false, api.revokeLoginSession(remote))
            assertEquals(true, api.revokeLoginSession(own))
            assertEquals("SIGN_IN_REQUIRED", assertFailsWith<ApiFailure> { api.loginSessions() }.code)
            assertTrue(deviceCookies.all { it == null })
            assertTrue(deviceAuthorization.all { it == "Bearer initial" })
        } finally {
            server.stop(0)
        }
    }


    @Test fun emailCodeAttemptRejectsStaleHandlesAndUnexpectedAccountResponses() {
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        var verifyCalls = 0
        var requestCalls = 0
        var wrongAccount = true
        val email = "fixture@example.test"
        fun HttpExchange.reply(status: Int, data: String) {
            responseHeaders.add("Content-Type", "application/json")
            val bytes = data.toByteArray()
            sendResponseHeaders(status, bytes.size.toLong())
            responseBody.use { it.write(bytes) }
        }
        server.createContext("/api/v1/auth/email-code/request") { req ->
            requestCalls++
            req.requestBody.use { it.readBytes() }
            if (req.requestHeaders.getFirst("Authorization") != null || req.requestHeaders.getFirst("Cookie") != null) {
                req.reply(400, """{"error":{"code":"UNEXPECTED_CREDENTIAL"}}""")
            } else req.reply(202, """{"data":{"message":"If the account is eligible, a code will be sent."}}""")
        }
        server.createContext("/api/v1/auth/email-code/verify") { req ->
            verifyCalls++
            req.requestBody.use { it.readBytes() }
            req.responseHeaders.add("Set-Cookie", "refreshToken=fixture-only; HttpOnly; Path=/api/v1/auth")
            val returnedEmail = if (wrongAccount) "other@example.test" else email
            req.reply(200, """{"data":{"user":{"id":"u1","username":"fixture","email":"$returnedEmail"},"accessToken":"fixture-access"}}""")
        }
        server.start()
        try {
            val api = VirexoApi("http://127.0.0.1:${server.address.port}", allowLocalHttp = true)
            val first = api.requestEmailCode(email)
            val second = api.requestEmailCode(email)
            assertEquals(2, requestCalls)
            assertEquals("EMAIL_CODE_REQUEST_CHANGED", assertFailsWith<ApiFailure> { api.verifyEmailCode(first, "123456") }.code)
            assertEquals("EMAIL_CODE_REQUEST_CHANGED", assertFailsWith<ApiFailure> { api.verifyEmailCode(EmailCodeRequest(email), "123456") }.code)
            assertFailsWith<IllegalArgumentException> { api.verifyEmailCode(second, "abcdef") }
            assertEquals(0, verifyCalls)
            assertEquals("INVALID_RESPONSE", assertFailsWith<ApiFailure> { api.verifyEmailCode(second, "123456") }.code)
            assertEquals("SIGN_IN_REQUIRED", assertFailsWith<ApiFailure> { api.conversations() }.code)
            assertEquals("EMAIL_CODE_REQUEST_CHANGED", assertFailsWith<ApiFailure> { api.verifyEmailCode(second, "123456") }.code)
            wrongAccount = false
            val third = api.requestEmailCode(email)
            assertEquals("fixture", api.verifyEmailCode(third, "123456").username)
            assertEquals(2, verifyCalls)
        } finally {
            server.stop(0)
        }
    }

}
