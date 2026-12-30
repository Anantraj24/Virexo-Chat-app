package com.virexo.transport

import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import java.net.InetSocketAddress
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith

class CommunityTransportTest {
    @Test fun disabledCommunityEndpointIsNotPresentedAsAnEmptyDirectory() {
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        var unavailable = true
        var requests = 0
        fun HttpExchange.reply(status: Int, body: String) {
            val bytes = body.toByteArray()
            responseHeaders.add("Content-Type", "application/json")
            sendResponseHeaders(status, bytes.size.toLong())
            responseBody.use { it.write(bytes) }
        }
        server.createContext("/api/v1/auth/login") { req ->
            req.requestBody.use { it.readBytes() }
            req.reply(200, """{"data":{"user":{"id":"u1","username":"fixture"},"accessToken":"fixture-access"}}""")
        }
        server.createContext("/api/v1/communities") { req ->
            requests++
            if (unavailable) req.reply(404, """{"error":{"code":"COMMUNITY_NOT_FOUND"}}""")
            else req.reply(200, """{"data":{"communities":[{"id":"private-id","name":"Private","description":"","visibility":"private","viewerRole":null}],"nextCursor":null}}""")
        }
        server.start()
        try {
            val api = VirexoApi("http://127.0.0.1:${server.address.port}", allowLocalHttp = true)
            api.login("fixture", "synthetic")
            assertEquals("COMMUNITY_NOT_FOUND", assertFailsWith<ApiFailure> { api.communities("u1") }.code)
            unavailable = false
            // A private result with no viewer membership is not a valid directory row.
            assertEquals("INVALID_RESPONSE", assertFailsWith<ApiFailure> { api.communities("u1") }.code)
            assertEquals("SESSION_CHANGED", assertFailsWith<ApiFailure> { api.communities("other") }.code)
            assertEquals(2, requests)
        } finally {
            server.stop(0)
        }
    }
}
