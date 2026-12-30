package com.virexo.transport

import com.sun.net.httpserver.HttpExchange
import com.sun.net.httpserver.HttpServer
import java.net.InetSocketAddress
import org.junit.Assume.assumeTrue
import kotlin.test.*

/** Test-only memory, intentionally never installed into the app. */
private class MemoryVault : SessionVault {
    var record: VaultSession? = null
    var rejectWrite = false
    var rejectClear = false
    override fun read(): VaultSession? = record
    override fun replace(value: VaultSession) {
        check(!rejectWrite)
        record = value
    }
    override fun clear() {
        check(!rejectClear)
        record = null
    }
}

class SessionVaultTest {
    private class Fixture : AutoCloseable {
        private val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        val origin = "http://127.0.0.1:${server.address.port}"
        var profileStatus = 200
        var profileAccount = "account_1"
        var refreshStatus = 200
        var expireRequests = false
        var logoutStatus = 200
        var missingRotation = false
        var loginAccount = "account_1"
        var meRequests = 0
        var refreshRequests = 0
        var refreshSawCleared = false
        var logoutRequests = 0
        val vault = MemoryVault()
        private fun HttpExchange.reply(status: Int, data: String) {
            responseHeaders.set("Content-Type", "application/json")
            val bytes = data.toByteArray()
            sendResponseHeaders(status, bytes.size.toLong())
            responseBody.use { it.write(bytes) }
        }
        init {
            server.createContext("/api/v1/auth/login") { req ->
                req.requestBody.use { it.readBytes() }
                req.responseHeaders.add("Set-Cookie", "refreshToken=old-cookie; HttpOnly")
                req.reply(200, """{"data":{"user":{"id":"$loginAccount","username":"fixture"},"accessToken":"old-bearer"}}""")
            }
            server.createContext("/api/v1/auth/me") { req ->
                meRequests++
                assertNull(req.requestHeaders.getFirst("Cookie"))
                val status = if (req.requestHeaders.getFirst("Authorization") == "Bearer new-bearer" && profileStatus == 401) 200 else profileStatus
                if (status == 200) req.reply(200, """{"data":{"user":{"id":"$profileAccount","username":"fixture"}}}""")
                else req.reply(status, """{"error":{"code":"PROFILE_UNAVAILABLE"}}""")
            }
            server.createContext("/api/v1/auth/refresh") { req ->
                refreshRequests++
                refreshSawCleared = vault.record == null
                assertNull(req.requestHeaders.getFirst("Authorization"))
                assertEquals("refreshToken=old-cookie", req.requestHeaders.getFirst("Cookie"))
                if (refreshStatus == 200) {
                    if (!missingRotation) req.responseHeaders.add("Set-Cookie", "refreshToken=new-cookie; HttpOnly")
                    req.reply(200, """{"data":{"accessToken":"new-bearer"}}""")
                } else req.reply(refreshStatus, """{"error":{"code":"REFRESH_FAILED"}}""")
            }
            server.createContext("/api/v1/auth/logout") { req ->
                logoutRequests++
                req.reply(logoutStatus, """{"data":{}}""")
            }
            server.createContext("/api/v1/auth/logout-all") { req ->
                assertNull(req.requestHeaders.getFirst("Cookie"))
                req.reply(logoutStatus, """{"data":{}}""")
            }
            server.createContext("/api/v1/conversations") { req ->
                assertNull(req.requestHeaders.getFirst("Cookie"))
                if (expireRequests && req.requestHeaders.getFirst("Authorization") == "Bearer old-bearer") {
                    req.reply(401, """{"error":{"code":"EXPIRED"}}""")
                } else req.reply(200, """{"data":{"conversations":[]}}""")
            }
            server.start()
        }
        fun api(): VirexoApi = VirexoApi(origin, allowLocalHttp = true, vault = vault)
        fun login(): VirexoApi = api().also { it.login("fixture", "synthetic-only") }
        override fun close() = server.stop(0)
    }

    @Test fun lockedRestoreBindsOriginAndAccountAndDoesNotExposeRawCredentials() = Fixture().use { f ->
        f.login()
        val stored = assertNotNull(f.vault.record)
        assertFalse(stored.toString().contains(stored.accessToken))
        val live = f.api()
        assertEquals("SIGN_IN_REQUIRED", assertFailsWith<ApiFailure> { live.conversations() }.code)
        assertEquals("account_1", live.restoreSession()?.id)
        assertEquals(1, f.meRequests)
        assertEquals(0, f.refreshRequests)
        assertTrue(live.conversations().isEmpty())

        f.vault.record = VaultSession("https://different.invalid:443", stored.accountId, stored.accessToken, stored.refreshCookie)
        assertNull(f.api().restoreSession())
        assertEquals(1, f.meRequests)
        assertNull(f.vault.record)
        f.vault.record = VaultSession(stored.origin, stored.accountId, "unsafe\r\nHeader", stored.refreshCookie)
        assertNull(f.api().restoreSession())
        assertEquals(1, f.meRequests)
        f.vault.record = stored
        f.profileAccount = "different_account"
        assertEquals("SESSION_CHANGED", assertFailsWith<ApiFailure> { f.api().restoreSession() }.code)
        assertEquals(0, f.refreshRequests)
        assertNull(f.vault.record)
    }

    @Test fun keepsLockedRecordForReadFailureThenRotatesAndRecreatesWithNewRecord() = Fixture().use { f ->
        f.login()
        val old = assertNotNull(f.vault.record)
        val recovering = f.api()
        f.profileStatus = 503
        assertEquals(503, assertFailsWith<ApiFailure> { recovering.restoreSession() }.status)
        assertSame(old, f.vault.record)
        assertEquals("SIGN_IN_REQUIRED", assertFailsWith<ApiFailure> { recovering.conversations() }.code)
        f.profileStatus = 401
        assertEquals("account_1", recovering.restoreSession()?.id)
        assertTrue(f.refreshSawCleared)
        assertEquals(1, f.refreshRequests)
        assertEquals("refreshToken=new-cookie", f.vault.record?.refreshCookie)
        assertEquals("account_1", f.api().restoreSession()?.id)
        assertEquals(1, f.refreshRequests)
        recovering.logout()
        assertEquals(1, f.logoutRequests)
        assertNull(f.vault.record)
    }

    @Test fun uncertainRotationAndMissingReplacementFailClosedWithoutReusingOldCookie() = Fixture().use { f ->
        f.login()
        f.profileStatus = 401
        f.refreshStatus = 503
        assertEquals("SESSION_REFRESH_UNCERTAIN", assertFailsWith<ApiFailure> { f.api().restoreSession() }.code)
        assertTrue(f.refreshSawCleared)
        assertNull(f.vault.record)
        assertNull(f.api().restoreSession())
        assertEquals(1, f.refreshRequests)
        f.login()
        f.refreshStatus = 200
        f.missingRotation = true
        assertEquals("INVALID_RESPONSE", assertFailsWith<ApiFailure> { f.api().restoreSession() }.code)
        assertNull(f.vault.record)
        assertEquals(2, f.refreshRequests)
    }

    @Test fun successfulNewLoginReplacesAccountAndStorageFailureDoesNotExposeIdentity() = Fixture().use { f ->
        f.login()
        f.loginAccount = "account_2"
        val live = f.api()
        assertEquals("account_2", live.login("other", "synthetic-only").id)
        assertEquals("account_2", f.vault.record?.accountId)
        f.vault.rejectWrite = true
        val failed = f.api()
        assertEquals("SESSION_STORAGE_FAILED", assertFailsWith<ApiFailure> { failed.login("other", "synthetic-only") }.code)
        assertNull(f.vault.record)
        assertEquals("SIGN_IN_REQUIRED", assertFailsWith<ApiFailure> { failed.conversations() }.code)
        f.vault.rejectWrite = false
        f.login()
        f.profileStatus = 401
        f.vault.rejectClear = true
        assertEquals("SESSION_STORAGE_FAILED", assertFailsWith<ApiFailure> { f.api().restoreSession() }.code)
        assertEquals(0, f.refreshRequests)
        f.vault.rejectClear = false
        f.api().forgetSession()
        assertNull(f.vault.record)
    }

    @Test fun activeRequestRotatesDurablyAndLogoutClearsEvenIfRemoteRequestFails() = Fixture().use { f ->
        val original = f.login()
        f.expireRequests = true
        assertTrue(original.conversations().isEmpty())
        assertTrue(f.refreshSawCleared)
        assertEquals("refreshToken=new-cookie", f.vault.record?.refreshCookie)
        assertEquals("account_1", f.api().restoreSession()?.id)
        f.logoutStatus = 503
        assertEquals(503, assertFailsWith<ApiFailure> { original.logout() }.status)
        assertNull(f.vault.record)
        assertEquals("SIGN_IN_REQUIRED", assertFailsWith<ApiFailure> { original.conversations() }.code)

        val all = f.login()
        f.expireRequests = false
        assertEquals(503, assertFailsWith<ApiFailure> { all.logoutAll() }.status)
        assertNotNull(f.vault.record) // Remote outcome was not confirmed.
        f.logoutStatus = 200
        all.logoutAll()
        assertNull(f.vault.record)
        assertNull(f.api().restoreSession())
    }

    @Test fun backgroundResumeRejectsMismatchedStoredAndActiveAccountWithoutNetwork() = Fixture().use { f ->
        val active = f.login()
        val stored = assertNotNull(f.vault.record)
        assertNull(active.resumeSessionForAccount("different_account"))
        assertNull(f.api().resumeSessionForAccount("different_account"))
        assertEquals(0, f.meRequests)
        assertEquals(0, f.refreshRequests)
        assertEquals(stored, f.vault.record)
        assertEquals("account_1", f.api().resumeSessionForAccount("account_1")?.id)
        assertEquals(1, f.meRequests)
        active.forgetSession()
        assertNull(f.api().resumeSessionForAccount("account_1"))
        assertEquals(1, f.meRequests)
    }

    @Test fun sameProcessActivityRecoveryRechecksActiveAccount() = Fixture().use { f ->
        val api = f.login()
        assertEquals("account_1", api.resumeSession()?.id)
        assertEquals(1, f.meRequests)
        assertEquals(0, f.refreshRequests)
        f.profileStatus = 401
        assertEquals("account_1", api.resumeSession()?.id)
        assertEquals("refreshToken=new-cookie", f.vault.record?.refreshCookie)
        assertEquals(1, f.refreshRequests)
        f.profileAccount = "different_account"
        assertEquals("SESSION_CHANGED", assertFailsWith<ApiFailure> { api.resumeSession() }.code)
        assertNull(f.vault.record)
        assertEquals("SIGN_IN_REQUIRED", assertFailsWith<ApiFailure> { api.conversations() }.code)
    }

    @Test fun restoresAndRejectsRemotelyRevokedSessionAgainstDisposableRealApi() {
        val origin = System.getenv("VIREXO_ANDROID_TEST_ORIGIN")
        assumeTrue("Disposable Virexo API only", origin != null)
        val local = requireNotNull(origin)
        require(local.matches(Regex("http://127\\.0\\.0\\.1:[0-9]{1,5}")))
        val username = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_USER"))
        val password = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_PASSWORD"))
        val roomId = requireNotNull(System.getenv("VIREXO_ANDROID_TEST_ROOM_ID"))
        val vault = MemoryVault()
        fun api() = VirexoApi(local, allowLocalHttp = true, vault = vault)
        val original = api()
        val identity = original.login(username, password)
        val own = original.loginSessions().single { it.current }.id
        val recreated = api()
        assertEquals(identity, recreated.restoreSession())
        assertEquals(own, recreated.loginSessions().single { it.current }.id)
        assertTrue(recreated.conversations().any { it.id == roomId })

        val independent = VirexoApi(local, allowLocalHttp = true)
        independent.login(username, password)
        assertFalse(independent.revokeLoginSession(own))
        assertEquals(401, assertFailsWith<ApiFailure> { api().restoreSession() }.status)
        assertNull(vault.record)
        assertNull(api().restoreSession())
        assertTrue(independent.conversations().any { it.id == roomId })
        independent.logout()
    }
}
