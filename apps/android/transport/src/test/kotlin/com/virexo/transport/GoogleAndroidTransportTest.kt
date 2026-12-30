package com.virexo.transport

import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import java.net.InetSocketAddress
import kotlin.test.*

class GoogleAndroidTransportTest {
    @Test fun nativeProofIsOneUseScopedAndNeverSentAsBrowserCookie() {
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        val nonce = "n".repeat(43)
        val proof = "p".repeat(43)
        val credential = "aaa.bbb.ccc"
        val challenge = """{"data":{"clientId":"1234567-abcdefghijklmnop.apps.googleusercontent.com","nonce":"$nonce","proof":"$proof","expiresAt":"2027-01-01T00:00:00Z"}}"""
        val profile = """{"data":{"user":{"id":"u1","username":"fixture"},"accessToken":"native-bearer"}}"""
        var loginRequests = 0
        var linkRequests = 0
        var profileRequests = 0
        fun HttpExchange.reply(status: Int, body: String) {
            responseHeaders.set("Content-Type", "application/json")
            val bytes = body.toByteArray()
            sendResponseHeaders(status, bytes.size.toLong())
            responseBody.use { it.write(bytes) }
        }
        server.createContext("/api/v1/auth/google/android/login/challenge") { req ->
            assertNull(req.requestHeaders.getFirst("Origin"))
            assertNull(req.requestHeaders.getFirst("Cookie"))
            req.requestBody.use { it.readBytes() }
            req.reply(200, challenge)
        }
        server.createContext("/api/v1/auth/google/android/login/complete") { req ->
            loginRequests++
            assertNull(req.requestHeaders.getFirst("Origin"))
            assertNull(req.requestHeaders.getFirst("Cookie"))
            val body = req.requestBody.use { it.readBytes().decodeToString() }
            assertTrue(body.contains(proof) && body.contains(credential))
            req.responseHeaders.add("Set-Cookie", "refreshToken=native-cookie; HttpOnly; Path=/api/v1/auth")
            req.reply(200, profile)
        }
        server.createContext("/api/v1/auth/me") { req ->
            profileRequests++
            assertEquals("Bearer native-bearer", req.requestHeaders.getFirst("Authorization"))
            req.reply(200, profile)
        }
        server.createContext("/api/v1/auth/google/android/link/challenge") { req ->
            assertEquals("Bearer native-bearer", req.requestHeaders.getFirst("Authorization"))
            req.requestBody.use { it.readBytes() }
            req.reply(200, challenge)
        }
        server.createContext("/api/v1/auth/google/android/link/complete") { req ->
            linkRequests++
            assertEquals("Bearer native-bearer", req.requestHeaders.getFirst("Authorization"))
            val body = req.requestBody.use { it.readBytes().decodeToString() }
            assertTrue(body.contains(proof) && body.contains(credential) && body.contains("fixture-password"))
            req.reply(200, """{"data":{"linked":true}}""")
        }
        server.start()
        try {
            val api = VirexoApi("http://127.0.0.1:${server.address.port}", allowLocalHttp = true)
            val stale = api.beginGoogleAndroid()
            assertFalse(stale.toString().contains(proof))
            val active = api.beginGoogleAndroid()
            api.cancelGoogleAndroid(stale)
            assertFailsWith<ApiFailure> { api.finishGoogleAndroidLogin(stale, credential) }
            assertEquals(0, loginRequests)
            assertEquals("u1", api.finishGoogleAndroidLogin(active, credential).id)
            assertEquals(1, loginRequests)
            assertFailsWith<ApiFailure> { api.finishGoogleAndroidLogin(active, credential) }
            assertEquals(1, loginRequests)
            assertFailsWith<ApiFailure> { api.beginGoogleAndroid("unrelated") }
            assertEquals(0, profileRequests)
            val link = api.beginGoogleAndroid("u1")
            assertEquals(1, profileRequests)
            assertFailsWith<ApiFailure> { api.finishGoogleAndroidLogin(link, credential) }
            assertEquals(1, loginRequests)
            api.finishGoogleAndroidLink(link, credential, "fixture-password")
            assertEquals(1, linkRequests)
            assertFailsWith<ApiFailure> { api.finishGoogleAndroidLink(link, credential, "fixture-password") }
            assertEquals(1, linkRequests)
        } finally { server.stop(0) }
    }
}
