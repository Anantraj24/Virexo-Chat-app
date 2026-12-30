package com.virexo.transport

import kotlinx.serialization.json.*
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.net.URLEncoder
import java.time.Instant
import java.time.format.DateTimeParseException
import java.util.UUID
import java.util.Locale
import java.util.concurrent.TimeUnit
import okhttp3.OkHttpClient
import okhttp3.MultipartBody
import okhttp3.RequestBody
import okhttp3.Request
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.RequestBody.Companion.toRequestBody

data class Identity(val id: String, val username: String, val displayName: String)
enum class GroupPushMode(val wire: String) {
    NONE("none"), MENTIONS("mentions"), ALL("all")
}
data class LoginSession(val id: String, val rotatedAt: Instant, val expiresAt: Instant, val current: Boolean)
data class AuthMethods(val emailCode: Boolean, val google: Boolean, val googleAndroid: Boolean = false, val accountClosure: Boolean = false)
class EmailCodeRequest internal constructor(val email: String)
class GoogleAndroidChallenge internal constructor(
    val clientId: String, val nonce: String, internal val proof: String,
    internal val accountId: String?, internal val sessionGeneration: UUID?,
) {
    override fun toString(): String = "GoogleAndroidChallenge([redacted])"
}
data class Chat(val id: String, val name: String, val announcementOnly: Boolean, val canPost: Boolean = !announcementOnly,
    val canPin: Boolean = false, val canManagePins: Boolean = false, val isGroup: Boolean = false, val isCommunityChannel: Boolean = false,
    val directPeerId: String? = null)
data class BlockedContactPage(val contacts: List<Identity>, val next: String?)
data class CommunitySummary(val id: String, val name: String, val description: String, val visibility: String, val viewerRole: String?)
data class CommunityPage(val communities: List<CommunitySummary>, val nextCursor: String?)
data class ChannelSummary(val id: String, val name: String, val description: String, val announcementOnly: Boolean, val joined: Boolean)
data class CommunityInviteSummary(val id: String, val recipientUsername: String, val expiresAt: Instant)
class IssuedCommunityInvite internal constructor(val summary: CommunityInviteSummary, val code: String)
data class CommunityMember(val userId: String, val username: String, val role: String)
data class CommunityMemberPage(val members: List<CommunityMember>, val nextCursor: String?)
data class GroupMember(val user: Identity, val role: String)
data class GroupSnapshot(
    val id: String, val name: String, val description: String, val communityId: String?,
    val announcementOnly: Boolean, val members: List<GroupMember>,
)
data class ThreadEntry(val id: String, val sender: Identity, val content: String, val deleted: Boolean,
    val edited: Boolean, val createdAt: Instant, val attachmentCount: Int)
data class ThreadPage(val root: ThreadEntry, val replies: List<ThreadEntry>, val next: HistoryCursor?)
data class PollOption(val id: String, val text: String, val votes: Int)
data class ChannelPoll(val id: String, val question: String, val ownerId: String?, val createdAt: Instant,
    val closedAt: Instant?, val selectedOptionId: String?, val options: List<PollOption>)
data class PollPage(val polls: List<ChannelPoll>, val nextCursor: String?)
data class DirectChatResult(val chat: Chat, val existing: Boolean)
data class ChatMessage(
    val id: String, val senderId: String, val content: String, val deleted: Boolean,
    val replyToId: String? = null, val edited: Boolean = false, val status: String? = null,
    val pinned: Boolean = false, val reactions: List<MessageReaction> = emptyList(),
    val privateAttachments: List<PrivateAttachment> = emptyList(),
    val senderName: String? = null,
    val createdAt: Instant? = null,
    val pinnedById: String? = null,
    val forwardedFromId: String? = null,
    val hasAnyAttachments: Boolean = false,
)
data class PrivateAttachment(val id: String, val filename: String, val type: String, val size: Int)
data class PrivateDraft(
    val accountId: String, val conversationId: String, val id: String, val filename: String,
    val type: String, val size: Int, val expiresAt: Instant,
)
data class PrivateMediaBytes(val mimeType: String, val bytes: ByteArray)
data class SharedMediaEntry(val messageId: String, val attachment: PrivateAttachment, val createdAt: Instant)
data class SharedMediaCursor(val cursor: String, val before: String)
data class SharedMediaPage(val files: List<SharedMediaEntry>, val next: SharedMediaCursor?)
data class MessageReaction(val userId: String, val emoji: String)
data class ReactionChange(val message: ChatMessage, val added: Boolean)
data class SavedMessage(
    val id: String, val conversationId: String, val sender: Identity, val content: String,
    val createdAt: Instant, val savedAt: Instant,
)
data class SavedCursor(val timestamp: String, val messageId: String)
data class SavedPage(val messages: List<SavedMessage>, val next: SavedCursor?)
data class SearchMessage(val id: String, val conversationId: String, val senderId: String, val content: String, val createdAt: Instant)
data class SearchPage(val messages: List<SearchMessage>, val next: HistoryCursor?)
data class ConversationSearchHit(val id: String, val name: String?, val type: String)

data class ReadReceipt(val conversationId: String, val lastReadAt: Instant, val unreadCount: Int)

data class HistoryCursor(val timestamp: String, val messageId: String)
data class MessagePage(val messages: List<ChatMessage>, val next: HistoryCursor?, val unreadCount: Int? = null)

class ApiFailure(val status: Int, val code: String) : Exception("Virexo API request failed: $code")

private data class Session(val accountId: String, val accessToken: String, val refreshCookie: String?, val generation: UUID) {
    override fun toString(): String = "Session([redacted])"
}

/** Blocking API transport. Call from Dispatchers.IO in Android. Memory-only unless a protected vault is supplied. */
class VirexoApi(
    baseUrl: String,
    allowLocalHttp: Boolean = false,
    private val vault: SessionVault? = null,
) {
    private val origin: URI = URI(baseUrl).also {
        require(it.host != null && it.rawUserInfo == null && it.rawQuery == null && it.fragment == null)
        require(it.path.isNullOrEmpty() || it.path == "/")
        val loopback = it.host in setOf("localhost", "127.0.0.1", "10.0.2.2", "[::1]")
        require(it.scheme == "https" || (allowLocalHttp && it.scheme == "http" && loopback)) {
            "The API requires HTTPS except for an explicitly enabled local debug host."
        }
    }
    private val originKey = URI(origin.scheme, null, origin.host.lowercase(Locale.ROOT),
        if (origin.port == -1) if (origin.scheme == "https") 443 else 80 else origin.port,
        null, null, null).toASCIIString()
    @Volatile private var session: Session? = null
    private var activeRealtime: RealtimeConnection? = null
    private var pendingEmailCode: EmailCodeRequest? = null
    private var pendingGoogle: GoogleAndroidChallenge? = null
    private val mediaLimit = 10 * 1024 * 1024
    private val supportedMimeTypes = mapOf(
        "image/jpeg" to "image", "image/png" to "image", "image/gif" to "image", "image/webp" to "image",
        "video/mp4" to "video", "video/webm" to "video",
        "audio/mpeg" to "audio", "audio/wav" to "audio", "audio/webm" to "audio", "audio/ogg" to "audio",
        "application/pdf" to "document",
    )

    @Synchronized
    fun login(identifier: String, password: String): Identity {
        pendingEmailCode = null
        pendingGoogle = null
        val result = request("POST", "/auth/login", buildJsonObject {
            put("identifier", identifier)
            put("password", password)
            put("rememberMe", false)
        })
        val identity = result.data.getValue("user").jsonObject.run {
            Identity(required("id"), required("username"), string("displayName").orEmpty())
        }
        installNewSession(Session(identity.id, result.data.required("accessToken"), result.refreshCookie, UUID.randomUUID()))
        return identity
    }

    @Synchronized
    fun signUp(username: String, email: String, password: String): Identity {
        if (session != null) throw ApiFailure(401, "SESSION_CHANGED")
        val name = requireNotNull(AccountAccessInput.username(username))
        val address = requireNotNull(AccountAccessInput.email(email))
        require(AccountAccessInput.validPassword(password))
        pendingEmailCode = null
        pendingGoogle = null
        val result = request("POST", "/auth/signup", buildJsonObject {
            put("username", name)
            put("email", address)
            put("password", password)
        })
        val row = result.data["user"] as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
        val identity = Identity(row.requiredCommunityId("id"), row.required("username"), row.string("displayName").orEmpty())
        if (identity.username != name || row.required("email") != address || result.refreshCookie == null)
            throw ApiFailure(0, "SIGN_UP_UNCONFIRMED")
        installNewSession(Session(identity.id, result.data.required("accessToken"), result.refreshCookie, UUID.randomUUID()))
        return identity
    }

    @Synchronized
    fun requestPasswordReset(email: String) {
        if (session != null) throw ApiFailure(401, "SESSION_CHANGED")
        val address = requireNotNull(AccountAccessInput.email(email))
        val data = request("POST", "/auth/forgot-password", buildJsonObject { put("email", address) }).data
        if (data.required("message").isBlank()) throw ApiFailure(0, "INVALID_RESPONSE")
    }

    @Synchronized
    fun resetPassword(tokenOrLink: String, newPassword: String) {
        if (session != null) throw ApiFailure(401, "SESSION_CHANGED")
        val token = requireNotNull(AccountAccessInput.resetToken(tokenOrLink))
        require(AccountAccessInput.validPassword(newPassword))
        val data = request("POST", "/auth/reset-password", buildJsonObject {
            put("token", token)
            put("password", newPassword)
        }).data
        if (data.required("message").isBlank()) throw ApiFailure(0, "INVALID_RESPONSE")
        pendingEmailCode = null
        pendingGoogle = null
    }

    /** The native proof is a one-use secret held only in this process, separate from web cookies. */
    @Synchronized
    fun beginGoogleAndroid(accountId: String? = null): GoogleAndroidChallenge {
        pendingGoogle = null
        pendingEmailCode = null
        val current = if (accountId == null) {
            if (session != null) throw ApiFailure(401, "SESSION_CHANGED")
            null
        } else {
            if (resumeSessionForAccount(accountId)?.id != accountId) throw ApiFailure(401, "SESSION_CHANGED")
            session ?: throw ApiFailure(401, "SIGN_IN_REQUIRED")
        }
        val purpose = if (current == null) "login" else "link"
        val response = request("POST", "/auth/google/android/$purpose/challenge", buildJsonObject {}, auth = current)
        val client = response.data.required("clientId")
        val nonce = response.data.required("nonce")
        val proof = response.data.required("proof")
        response.data.requiredInstant("expiresAt")
        if (!client.matches(Regex("[0-9]{1,30}-[a-zA-Z0-9_-]{8,128}[.]apps[.]googleusercontent[.]com")) ||
            !nonce.matches(Regex("[a-zA-Z0-9_-]{43}")) || !proof.matches(Regex("[a-zA-Z0-9_-]{43}")))
            throw ApiFailure(0, "INVALID_RESPONSE")
        return GoogleAndroidChallenge(client, nonce, proof, accountId, current?.generation).also { pendingGoogle = it }
    }

    @Synchronized
    fun cancelGoogleAndroid(attempt: GoogleAndroidChallenge) { if (pendingGoogle === attempt) pendingGoogle = null }

    private fun consumeGoogleAttempt(attempt: GoogleAndroidChallenge, credential: String) {
        if (pendingGoogle !== attempt) throw ApiFailure(401, "GOOGLE_CHALLENGE_CHANGED")
        pendingGoogle = null
        require(credential.length in 1..8192 && credential.matches(Regex("[a-zA-Z0-9_-]+[.][a-zA-Z0-9_-]+[.][a-zA-Z0-9_-]+")))
        if (session?.generation != attempt.sessionGeneration || session?.accountId != attempt.accountId) {
            throw ApiFailure(401, "SESSION_CHANGED")
        }
    }

    @Synchronized
    fun finishGoogleAndroidLogin(attempt: GoogleAndroidChallenge, credential: String): Identity {
        if (attempt.accountId != null) throw ApiFailure(401, "GOOGLE_CHALLENGE_CHANGED")
        consumeGoogleAttempt(attempt, credential)
        val result = request("POST", "/auth/google/android/login/complete", buildJsonObject {
            put("proof", attempt.proof)
            put("credential", credential)
        })
        val row = result.data["user"] as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
        val identity = Identity(row.required("id"), row.required("username"), row.string("displayName").orEmpty())
        val token = result.data.required("accessToken")
        if (identity.id.isBlank() || identity.username.isBlank() || !tokenSafe(token) || result.refreshCookie == null) {
            throw ApiFailure(0, "INVALID_RESPONSE")
        }
        installNewSession(Session(identity.id, token, result.refreshCookie, UUID.randomUUID()))
        return identity
    }

    @Synchronized
    fun finishGoogleAndroidLink(attempt: GoogleAndroidChallenge, credential: String, password: String) {
        val account = attempt.accountId ?: throw ApiFailure(401, "GOOGLE_CHALLENGE_CHANGED")
        require(password.isNotBlank() && password.length <= 512)
        if (resumeSessionForAccount(account)?.id != account) throw ApiFailure(401, "SESSION_CHANGED")
        consumeGoogleAttempt(attempt, credential)
        val current = session ?: throw ApiFailure(401, "SIGN_IN_REQUIRED")
        // Never automatically retry an already consumed challenge after a password or proof rejection.
        val result = request("POST", "/auth/google/android/link/complete", buildJsonObject {
            put("proof", attempt.proof)
            put("credential", credential)
            put("password", password)
        }, auth = current)
        if (!result.data.requiredBoolean("linked")) throw ApiFailure(0, "INVALID_RESPONSE")
    }

    fun googleLinked(accountId: String): Boolean =
        authenticated("GET", "/auth/google/link", expectedAccountId = accountId).requiredBoolean("linked")

    @Synchronized
    fun unlinkGoogle(accountId: String, password: String) {
        require(password.isNotBlank() && password.length <= 512)
        if (resumeSessionForAccount(accountId)?.id != accountId) throw ApiFailure(401, "SESSION_CHANGED")
        val current = session ?: throw ApiFailure(401, "SIGN_IN_REQUIRED")
        val result = request("DELETE", "/auth/google/link", buildJsonObject { put("password", password) }, auth = current)
        if (result.data.requiredBoolean("linked")) throw ApiFailure(0, "INVALID_RESPONSE")
    }

    /** The server acknowledges a request without confirming eligibility or actual delivery. */
    @Synchronized
    fun requestEmailCode(email: String): EmailCodeRequest {
        pendingEmailCode = null
        pendingGoogle = null
        val normalized = email.trim().lowercase(Locale.ROOT)
        require(normalized.length in 3..254 && normalized.matches(Regex("[^\\s@]+@[^\\s@]+")))
        val response = request("POST", "/auth/email-code/request", buildJsonObject { put("email", normalized) })
        if (response.status != 202 || response.data.string("message").isNullOrBlank()) throw ApiFailure(0, "INVALID_RESPONSE")
        return EmailCodeRequest(normalized).also { pendingEmailCode = it }
    }

    /** A replaced/cancelled attempt is rejected locally, before sending its code to the server. */
    @Synchronized
    fun verifyEmailCode(attempt: EmailCodeRequest, code: String): Identity {
        if (pendingEmailCode !== attempt) throw ApiFailure(401, "EMAIL_CODE_REQUEST_CHANGED")
        require(code.matches(Regex("[0-9]{6}")))
        // This is a new login, not a retry of the current account's access token.
        val result = request("POST", "/auth/email-code/verify", buildJsonObject {
            put("email", attempt.email)
            put("code", code)
        })
        pendingEmailCode = null
        if (result.status != 200) throw ApiFailure(0, "INVALID_RESPONSE")
        val row = result.data["user"] as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
        if (row.string("email") != attempt.email) throw ApiFailure(0, "INVALID_RESPONSE")
        val identity = Identity(row.required("id"), row.required("username"), row.string("displayName").orEmpty())
        val accessToken = result.data.required("accessToken")
        if (identity.id.isBlank() || identity.username.isBlank() || accessToken.isBlank() || result.refreshCookie == null) {
            throw ApiFailure(0, "INVALID_RESPONSE")
        }
        installNewSession(Session(identity.id, accessToken, result.refreshCookie, UUID.randomUUID()))
        return identity
    }

    @Synchronized
    fun cancelEmailCode() {
        pendingEmailCode = null
    }

    /**
     * Recover a previously stored login only after the server confirms the exact account.
     * A transport/network failure before refresh leaves the vault locked for a later retry.
     * Refresh consumes the old durable credential before the request, avoiding stale replay.
     */
    @Synchronized
    fun restoreSession(): Identity? {
        check(session == null) { "Restore is only valid before a login" }
        val storage = vault ?: return null
        pendingEmailCode = null
        val stored = try { storage.read() } catch (_: Exception) {
            clearLocalSession()
            throw ApiFailure(0, "SESSION_STORAGE_FAILED")
        } ?: return null
        if (stored.origin != originKey || !validCredential(stored)) {
            clearLocalSession()
            return null
        }
        var candidate = Session(stored.accountId, stored.accessToken, stored.refreshCookie, UUID.randomUUID())
        try {
            val identity = try {
                verifiedIdentity(candidate)
            } catch (failure: ApiFailure) {
                if (failure.status != 401 || failure.code == "SESSION_CHANGED") throw failure
                candidate = rotateWithVault(candidate)
                verifiedIdentity(candidate)
            }
            // No authenticated request may start using a restored bearer before this check.
            session = candidate
            return identity
        } catch (failure: ApiFailure) {
            if (failure.status !in 500..599 && failure.status != 429) clearLocalSession()
            throw failure
        }
    }

    /** Activity recreation in the same process revalidates the shared transport's active account. */
    @Synchronized
    fun resumeSession(): Identity? {
        val current = session ?: return restoreSession()
        try {
            return try {
                verifiedIdentity(current)
            } catch (failure: ApiFailure) {
                if (failure.status != 401 || failure.code == "SESSION_CHANGED" || current.refreshCookie == null) throw failure
                verifiedIdentity(refresh(current))
            }
        } catch (failure: ApiFailure) {
            if (failure.status in setOf(401, 403) || failure.code == "INVALID_RESPONSE") clearLocalSession()
            throw failure
        }
    }

    /** Background work must not restore or refresh credentials belonging to a different account. */
    @Synchronized
    fun resumeSessionForAccount(accountId: String): Identity? {
        require(accountId.matches(Regex("[a-zA-Z0-9_-]{1,128}")))
        val current = session
        if (current != null) {
            if (current.accountId != accountId) return null
        } else {
            val stored = try { vault?.read() } catch (_: Exception) {
                throw ApiFailure(0, "SESSION_STORAGE_FAILED")
            } ?: return null
            if (stored.accountId != accountId || stored.origin != originKey) return null
        }
        return resumeSession()?.takeIf { it.id == accountId }
    }

    /** Create a new socket only for the exact currently authorized account, after API validation. */
    @Synchronized
    fun connectRealtime(accountId: String, observer: (RealtimeEvent) -> Unit): RealtimeConnection {
        val previous = session ?: throw ApiFailure(401, "SIGN_IN_REQUIRED")
        if (previous.accountId != accountId) throw ApiFailure(401, "SESSION_CHANGED")
        val verified = resumeSession() ?: throw ApiFailure(401, "SIGN_IN_REQUIRED")
        val current = session ?: throw ApiFailure(401, "SIGN_IN_REQUIRED")
        if (verified.id != accountId || current.generation != previous.generation) throw ApiFailure(401, "SESSION_CHANGED")
        activeRealtime?.close()
        return RealtimeConnection(URI(originKey), current.accessToken,
            isCurrent = { session?.generation == current.generation && session?.accountId == accountId },
            observer = observer).also {
                activeRealtime = it
                it.start()
            }
    }

    /** Explicit local forgetting for locked/offline startup. It does not revoke a remote session. */
    @Synchronized
    fun forgetSession() {
        clearLocalSession()
    }

    private fun verifiedIdentity(candidate: Session): Identity {
        val row = request("GET", "/auth/me", auth = candidate).data["user"] as? JsonObject
            ?: throw ApiFailure(0, "INVALID_RESPONSE")
        val identity = Identity(row.required("id"), row.required("username"), row.string("displayName").orEmpty())
        if (identity.id != candidate.accountId || identity.username.isBlank()) throw ApiFailure(401, "SESSION_CHANGED")
        return identity
    }

    private fun tokenSafe(value: String): Boolean = value.length in 1..8192 &&
        value.all { it in 'a'..'z' || it in 'A'..'Z' || it in '0'..'9' || it in "._~-" }

    private fun validCredential(value: VaultSession): Boolean =
        value.accountId.matches(Regex("[a-zA-Z0-9_-]{1,128}")) &&
            tokenSafe(value.accessToken) && value.refreshCookie.startsWith("refreshToken=") &&
            tokenSafe(value.refreshCookie.removePrefix("refreshToken="))

    private fun persist(candidate: Session) {
        val storage = vault ?: return
        val cookie = candidate.refreshCookie
        val value = cookie?.let { VaultSession(originKey, candidate.accountId, candidate.accessToken, it) }
        if (value == null || !validCredential(value)) {
            clearLocalSession()
            throw ApiFailure(0, "INVALID_RESPONSE")
        }
        try {
            storage.replace(value)
        } catch (_: Exception) {
            clearLocalSession()
            throw ApiFailure(0, "SESSION_STORAGE_FAILED")
        }
    }

    private fun installNewSession(candidate: Session) {
        pendingGoogle = null
        activeRealtime?.close()
        activeRealtime = null
        if (vault != null) {
            // A successful new sign-in must supersede any previously stored account.
            clearLocalSession()
            persist(candidate)
        }
        session = candidate
    }

    private fun clearLocalSession() {
        session = null
        pendingEmailCode = null
        pendingGoogle = null
        activeRealtime?.close()
        activeRealtime = null
        try { vault?.clear() } catch (_: Exception) {
            throw ApiFailure(0, "SESSION_STORAGE_FAILED")
        }
    }

    /** Single synchronized caller only. Never retry a refresh with an uncertain outcome. */
    private fun rotateWithVault(previous: Session): Session {
        // Clear the durable old cookie before contacting the rotating endpoint.
        try { requireNotNull(vault).clear() } catch (_: Exception) {
            session = null
            pendingEmailCode = null
            activeRealtime?.close()
            activeRealtime = null
            throw ApiFailure(0, "SESSION_STORAGE_FAILED")
        }
        val result = try {
            request("POST", "/auth/refresh", auth = previous, sendCookie = true)
        } catch (failure: Exception) {
            clearLocalSession()
            if (failure is ApiFailure && failure.status in setOf(401, 403)) throw failure
            throw ApiFailure(401, "SESSION_REFRESH_UNCERTAIN")
        }
        try {
            val cookie = result.refreshCookie
            if (cookie == null || cookie == previous.refreshCookie) throw ApiFailure(0, "INVALID_RESPONSE")
            val updated = Session(previous.accountId, result.data.required("accessToken"), cookie, previous.generation)
            persist(updated)
            return updated
        } catch (failure: Exception) {
            clearLocalSession()
            throw failure
        }
    }

    @Synchronized
    fun logout() {
        pendingEmailCode = null
        val current = session
        try {
            // Clear local state even if there is no active in-memory identity.
            if (current != null) request("POST", "/auth/logout", auth = current, sendCookie = true)
        } finally {
            clearLocalSession()
        }
    }

    /** Public capability snapshot; never exposes provider credentials. */
    fun authMethods(): AuthMethods {
        val data = request("GET", "/auth/methods").data
        return AuthMethods(
            data.requiredBoolean("emailCode"),
            if ("google" in data) data.requiredBoolean("google") else false,
            if ("googleAndroid" in data) data.requiredBoolean("googleAndroid") else false,
            if ("accountClosure" in data) data.requiredBoolean("accountClosure") else false,
        )
    }

    /** The bound bearer identifies this device; raw refresh credentials never leave this transport. */
    fun loginSessions(expectedAccountId: String? = null): List<LoginSession> {
        val rows = authenticated("GET", "/auth/sessions", expectedAccountId = expectedAccountId).array("sessions")
        if (rows.size > 50) throw ApiFailure(0, "INVALID_RESPONSE")
        val sessions = rows.map { item ->
            val row = item as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
            val id = row.required("id")
            if (!validSessionId(id)) throw ApiFailure(0, "INVALID_RESPONSE")
            LoginSession(id, row.requiredInstant("rotatedAt"), row.requiredInstant("expiresAt"), row.requiredBoolean("current"))
        }
        if (sessions.distinctBy { it.id }.size != sessions.size || sessions.count { it.current } != 1) {
            throw ApiFailure(0, "INVALID_RESPONSE")
        }
        return sessions
    }

    /** Returns true if the selected device was this login. Clear local credentials only after acknowledgement. */
    @Synchronized
    fun revokeLoginSession(id: String): Boolean {
        require(validSessionId(id))
        val result = authenticated("DELETE", "/auth/sessions/$id")
        if (result.required("id") != id || !result.requiredBoolean("revoked")) throw ApiFailure(0, "INVALID_RESPONSE")
        val current = result.requiredBoolean("current")
        if (current) clearLocalSession()
        return current
    }

    /** An explicit all-device sign-out. A network failure is not a confirmed remote sign-out. */
    @Synchronized
    fun logoutAll() {
        authenticated("POST", "/auth/logout-all")
        clearLocalSession()
    }

    /**
     * Irreversible closure: one request, no refresh/replay, redirect or network retry.
     * A successful 204 confirms server closure even if local protected storage cleanup fails.
     */
    @Synchronized
    fun closeOwnAccount(accountId: String, confirmation: String, password: String): Boolean {
        require(confirmation == "CLOSE ACCOUNT" && password.isNotEmpty() && password.length <= 128)
        val current = session ?: throw ApiFailure(401, "SIGN_IN_REQUIRED")
        if (current.accountId != accountId) throw ApiFailure(401, "SESSION_CHANGED")
        val body = buildJsonObject { put("confirmation", confirmation); put("password", password) }
        val request = Request.Builder().url("${originKey}/api/v1/auth/close-account")
            .header("Accept", "application/json").header("Authorization", "Bearer ${current.accessToken}")
            .header("X-Request-ID", UUID.randomUUID().toString()).header("Cache-Control", "no-store")
            .post(body.toString().toRequestBody("application/json".toMediaType())).build()
        // Same bounded OkHttp client used for PATCH, with redirects and retry disabled.
        patchClient.newCall(request).execute().use { response ->
            if (response.code != 204) {
                val data = runCatching { Json.parseToJsonElement(response.peekBody(64L * 1024).string()).jsonObject }.getOrNull()
                val code = (data?.get("error") as? JsonObject)?.string("code") ?: "CLOSURE_UNCONFIRMED"
                throw ApiFailure(response.code, code)
            }
        }
        if (session != null && session?.generation != current.generation) return false
        return try { clearLocalSession(); true } catch (_: ApiFailure) { false }
    }

    private fun validSessionId(id: String): Boolean =
        id.matches(Regex("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}"))

    fun conversations(expectedAccountId: String? = null): List<Chat> = authenticatedCall(expectedAccountId) { current ->
        request("GET", "/conversations?limit=40", auth = current).data.array("conversations").map { item ->
            (item as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")).chatSummary(current.accountId)
        }
    }

    fun ownProfile(accountId: String): OwnProfile =
        authenticated("GET", "/users/profile", expectedAccountId = accountId).profileResult(accountId)

    fun updateOwnProfile(accountId: String, username: String?, displayName: String?, bio: String?): OwnProfile {
        require(username == null || username.matches(Regex("[a-zA-Z0-9_]{3,30}")))
        require(displayName == null || displayName.length <= 50)
        require(bio == null || bio.length <= 200)
        require(username != null || displayName != null || bio != null)
        return authenticatedCall(accountId) { current ->
            patch("/users/profile", current, buildJsonObject {
                username?.let { put("username", it) }
                displayName?.let { put("displayName", it.trim()) }
                bio?.let { put("bio", it.trim()) }
            }).profileResult(accountId)
        }
    }

    fun updateOwnPrivacy(accountId: String, change: PrivacyChange): OwnPrivacy = authenticatedCall(accountId) { current ->
        patch("/users/privacy", current, change.payload()).privacyResult()
    }

    fun ownGroupPushMode(accountId: String): GroupPushMode {
        val row = authenticated("GET", "/users/profile", expectedAccountId = accountId)["user"] as? JsonObject
            ?: throw ApiFailure(0, "INVALID_RESPONSE")
        if (row.required("id") != accountId) throw ApiFailure(0, "INVALID_RESPONSE")
        return row.groupPushModeResult(allowMissing = true)
    }

    fun setOwnGroupPushMode(accountId: String, mode: GroupPushMode): GroupPushMode = authenticatedCall(accountId) { current ->
        val response = patch("/users/notifications", current, buildJsonObject { put("groupPushMode", mode.wire) })
        val confirmed = response.groupPushModeResult(allowMissing = false)
        if (confirmed != mode) throw ApiFailure(0, "INVALID_RESPONSE")
        confirmed
    }

    fun ownIncomingCallPush(accountId: String): Boolean {
        val row = authenticated("GET", "/users/profile", expectedAccountId = accountId)["user"] as? JsonObject
            ?: throw ApiFailure(0, "INVALID_RESPONSE")
        if (row.required("id") != accountId) throw ApiFailure(0, "INVALID_RESPONSE")
        return row.incomingCallPushResult(allowMissing = true)
    }

    fun setOwnIncomingCallPush(accountId: String, enabled: Boolean): Boolean = authenticatedCall(accountId) { current ->
        val response = patch("/users/notifications", current, buildJsonObject { put("incomingCallPush", enabled) })
        val confirmed = response.incomingCallPushResult(allowMissing = false)
        if (confirmed != enabled) throw ApiFailure(0, "INVALID_RESPONSE")
        confirmed
    }

    private fun JsonObject.incomingCallPushResult(allowMissing: Boolean): Boolean {
        val row = this["notificationSettings"] as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
        if ("incomingCallPush" !in row && allowMissing) return false
        return row.requiredBoolean("incomingCallPush")
    }

    private fun JsonObject.groupPushModeResult(allowMissing: Boolean): GroupPushMode {
        val row = this["notificationSettings"] as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
        val value = row["groupPushMode"]
        if (value == null && allowMissing) return GroupPushMode.NONE
        val mode = (value as? JsonPrimitive)?.takeIf { it.isString }?.content
        return GroupPushMode.entries.firstOrNull { it.wire == mode } ?: throw ApiFailure(0, "INVALID_RESPONSE")
    }

    private fun JsonObject.privacyResult(): OwnPrivacy {
        val row = this["privacySettings"] as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
        val direct = row.required("allowDirectMessages").takeIf { it in setOf("everyone", "friends", "none") }
            ?: throw ApiFailure(0, "INVALID_RESPONSE")
        val receipts = row.required("readReceipts").takeIf { it in setOf("everyone", "nobody") }
            ?: throw ApiFailure(0, "INVALID_RESPONSE")
        return OwnPrivacy(row.requiredBoolean("showOnlineStatus"), row.requiredBoolean("showLastSeen"), direct, receipts)
    }

    private fun JsonObject.profileResult(accountId: String): OwnProfile {
        val row = this["user"] as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
        if (row.required("id") != accountId) throw ApiFailure(0, "INVALID_RESPONSE")
        val username = row.required("username").takeIf { it.matches(Regex("[a-zA-Z0-9_]{3,30}")) }
            ?: throw ApiFailure(0, "INVALID_RESPONSE")
        val name = row.required("displayName").takeIf { it.length <= 50 } ?: throw ApiFailure(0, "INVALID_RESPONSE")
        val bio = row.required("bio").takeIf { it.length <= 200 } ?: throw ApiFailure(0, "INVALID_RESPONSE")
        return OwnProfile(Identity(accountId, username, name), bio, row.privacyResult())
    }

    // HttpURLConnection's JVM implementation does not support PATCH. The existing OkHttp
    // dependency handles these requests with the same bearer generation and bounded response.
    private val patchClient: OkHttpClient by lazy {
        OkHttpClient.Builder().followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false)
            .connectTimeout(8, TimeUnit.SECONDS).readTimeout(12, TimeUnit.SECONDS).callTimeout(20, TimeUnit.SECONDS).build()
    }

    private fun patch(path: String, auth: Session, body: JsonObject): JsonObject {
        require(path in setOf("/users/profile", "/users/privacy", "/users/notifications"))
        val request = Request.Builder().url("${originKey}/api/v1$path")
            .header("Accept", "application/json").header("Authorization", "Bearer ${auth.accessToken}")
            .header("X-Request-ID", UUID.randomUUID().toString()).header("Cache-Control", "no-store")
            .patch(body.toString().toRequestBody("application/json".toMediaType())).build()
        patchClient.newCall(request).execute().use { response ->
            val bytes = ByteArrayOutputStream()
            response.body?.byteStream()?.use { input ->
                val buffer = ByteArray(8192)
                while (true) {
                    val n = input.read(buffer)
                    if (n < 0) break
                    if (bytes.size() + n > 2 * 1024 * 1024) throw ApiFailure(response.code, "RESPONSE_TOO_LARGE")
                    bytes.write(buffer, 0, n)
                }
            }
            val parsed = runCatching { Json.parseToJsonElement(bytes.toString(Charsets.UTF_8.name())).jsonObject }.getOrNull()
            if (!response.isSuccessful) throw ApiFailure(response.code,
                (parsed?.get("error") as? JsonObject)?.string("code") ?: "REQUEST_FAILED")
            return parsed?.get("data") as? JsonObject ?: throw ApiFailure(response.code, "INVALID_RESPONSE")
        }
    }

    /** Account/member-scoped draft snapshot. An old scope/revision cannot overwrite newer text. */
    fun syncedDraft(accountId: String, chatId: String): SyncedDraft =
        authenticated("GET", "/conversations/${pathId(chatId)}/draft", expectedAccountId = accountId)
            .draftSnapshot(accountId, chatId)

    fun saveSyncedDraft(previous: SyncedDraft, body: String?): SyncedDraft {
        require(previous.scope.matches(Regex("[a-zA-Z0-9_-]{1,100}")))
        require(previous.revision in 0 until Int.MAX_VALUE)
        require(body == null || (body.length <= 2000 && '\u0000' !in body))
        val normalized = body?.takeIf(String::isNotBlank)
        val result = authenticated("PUT", "/conversations/${pathId(previous.chatId)}/draft", buildJsonObject {
            put("scope", previous.scope)
            put("revision", previous.revision)
            put("body", normalized?.let(::JsonPrimitive) ?: JsonNull)
        }, previous.accountId).draftSnapshot(previous.accountId, previous.chatId)
        if (result.scope != previous.scope || result.body != normalized ||
            result.revision !in previous.revision..(previous.revision + 1)) throw ApiFailure(0, "INVALID_RESPONSE")
        return result
    }

    private fun JsonObject.draftSnapshot(accountId: String, chatId: String): SyncedDraft {
        val row = this["draft"] as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
        val scope = row.required("scope").takeIf { it.matches(Regex("[a-zA-Z0-9_-]{1,100}")) }
            ?: throw ApiFailure(0, "INVALID_RESPONSE")
        val body = when (val raw = row["body"]) {
            JsonNull -> null
            is JsonPrimitive -> raw.takeIf { it.isString && it.content.length <= 2000 && '\u0000' !in it.content }
                ?.content ?: throw ApiFailure(0, "INVALID_RESPONSE")
            else -> throw ApiFailure(0, "INVALID_RESPONSE")
        }
        return SyncedDraft(accountId, chatId, scope, row.requiredNonnegativeInt("revision"), body)
    }

    fun ownContactBlocked(accountId: String, peerId: String): Boolean {
        require(accountId != peerId)
        return authenticated("GET", "/users/${pathId(peerId)}/block", expectedAccountId = accountId)
            .requiredBoolean("blocked")
    }

    fun setOwnContactBlocked(accountId: String, peerId: String, blocked: Boolean): Boolean {
        require(accountId != peerId)
        val value = authenticated("PUT", "/users/${pathId(peerId)}/block",
            buildJsonObject { put("blocked", blocked) }, accountId).requiredBoolean("blocked")
        if (value != blocked) throw ApiFailure(0, "INVALID_RESPONSE")
        return value
    }

    fun ownBlockedContacts(accountId: String, before: String? = null, limit: Int = 20): BlockedContactPage {
        require(limit in 1..50)
        val query = "/users/blocked?limit=$limit" + (before?.let { "&before=${pathId(it)}" } ?: "")
        val data = authenticated("GET", query, expectedAccountId = accountId)
        val contacts = data.array("contacts").map { value ->
            val item = value as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
            val id = item.required("id")
            if (id == accountId || !id.matches(Regex("[a-zA-Z0-9_-]{1,128}"))) throw ApiFailure(0, "INVALID_RESPONSE")
            Identity(id, item.required("username"), item.required("displayName"))
        }
        if (contacts.size > limit || contacts.map { it.id }.toSet().size != contacts.size) throw ApiFailure(0, "INVALID_RESPONSE")
        val next = when (val raw = data["next"]) {
            JsonNull -> null
            is JsonPrimitive -> raw.takeIf { it.isString }?.content?.takeIf { it != before && it == contacts.lastOrNull()?.id }
                ?: throw ApiFailure(0, "INVALID_RESPONSE")
            else -> throw ApiFailure(0, "INVALID_RESPONSE")
        }
        return BlockedContactPage(contacts, next)
    }

    fun conversationMuted(accountId: String, chatId: String): Boolean =
        authenticated("GET", "/conversations/${pathId(chatId)}/notification-preference",
            expectedAccountId = accountId).requiredBoolean("muted")

    fun setConversationMuted(accountId: String, chatId: String, muted: Boolean): Boolean {
        val confirmed = authenticated("PUT", "/conversations/${pathId(chatId)}/notification-preference",
            buildJsonObject { put("muted", muted) }, accountId).requiredBoolean("muted")
        if (confirmed != muted) throw ApiFailure(0, "INVALID_RESPONSE")
        return confirmed
    }

    /** Revalidate names and posting permissions against current membership before opening a room. */
    fun conversationDetails(accountId: String, chatId: String): Chat {
        val data = authenticated("GET", "/conversations/${pathId(chatId)}", expectedAccountId = accountId)
        val row = data["conversation"] as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
        return row.chatSummary(accountId).also {
            if (it.id != chatId) throw ApiFailure(0, "INVALID_RESPONSE")
        }
    }

    private fun JsonObject.chatSummary(accountId: String): Chat {
        val id = required("id")
        if (!id.matches(Regex("[a-zA-Z0-9_-]{1,128}"))) throw ApiFailure(0, "INVALID_RESPONSE")
        val type = required("type")
        if (type !in setOf("direct", "group")) throw ApiFailure(0, "INVALID_RESPONSE")
        val members = array("members").map { it as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE") }
        val viewer = members.singleOrNull { it.string("userId") == accountId }
            ?: throw ApiFailure(0, "INVALID_RESPONSE")
        val role = viewer.required("role")
        if (role !in setOf("owner", "admin", "moderator", "member")) throw ApiFailure(0, "INVALID_RESPONSE")
        val announcement = requiredBoolean("announcementOnly")
        var directPeerId: String? = null
        val label = if (type == "direct") {
            if (members.size != 2) throw ApiFailure(0, "INVALID_RESPONSE")
            val peer = members.single { it.required("userId") != accountId }
            val user = peer["user"] as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
            if (user.required("id") != peer.required("userId")) throw ApiFailure(0, "INVALID_RESPONSE")
            directPeerId = user.required("id").takeIf { it.matches(Regex("[a-zA-Z0-9_-]{1,128}")) }
                ?: throw ApiFailure(0, "INVALID_RESPONSE")
            user.string("displayName")?.takeIf(String::isNotBlank) ?: user.required("username")
        } else string("name")?.takeIf(String::isNotBlank) ?: "Group conversation"
        val manager = role in setOf("owner", "admin")
        return Chat(id, label, announcement, !announcement || type != "group" || manager,
            canPin = type == "direct" || manager, canManagePins = manager, isGroup = type == "group",
            isCommunityChannel = type == "group" && string("communityId") != null, directPeerId = directPeerId)
    }

    /** Reopen an existing pair or request a new direct chat; the server decides recipient privacy. */
    fun openDirect(accountId: String, recipientId: String): DirectChatResult {
        require(accountId != recipientId)
        val data = authenticated("POST", "/conversations/direct", buildJsonObject {
            put("recipientId", pathId(recipientId))
        }, accountId)
        val row = data["conversation"] as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
        if (row.required("type") != "direct" || !row.requiredBoolean("isPrivate")) throw ApiFailure(0, "INVALID_RESPONSE")
        val members = row.array("members").map { value ->
            value as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
        }
        if (members.size != 2 || members.map { it.required("userId") }.toSet() != setOf(accountId, recipientId)) {
            throw ApiFailure(0, "INVALID_RESPONSE")
        }
        val user = members.single { it.required("userId") == recipientId }["user"] as? JsonObject
            ?: throw ApiFailure(0, "INVALID_RESPONSE")
        if (user.required("id") != recipientId) throw ApiFailure(0, "INVALID_RESPONSE")
        val name = user.string("displayName")?.takeIf(String::isNotBlank) ?: user.required("username")
        return DirectChatResult(Chat(row.required("id"), name, false, directPeerId = recipientId), data.requiredBoolean("isExisting"))
    }

    fun createGroup(accountId: String, name: String, description: String, memberIds: List<String>): GroupSnapshot {
        require(name.trim().length in 1..100 && description.trim().length <= 500)
        val members = memberIds.distinct().filterNot { it == accountId }.map(::pathId)
        val result = authenticated("POST", "/conversations/group", buildJsonObject {
            put("name", name.trim())
            put("description", description.trim())
            put("memberIds", buildJsonArray { members.forEach { add(it) } })
        }, accountId).groupSnapshot(accountId)
        if (result.communityId != null || result.name != name.trim() ||
            result.members.map { it.user.id }.toSet() != (members + accountId).toSet() ||
            result.members.single { it.user.id == accountId }.role != "owner") throw ApiFailure(0, "INVALID_RESPONSE")
        return result
    }

    fun groupDetails(accountId: String, groupId: String): GroupSnapshot =
        authenticated("GET", "/conversations/${pathId(groupId)}", expectedAccountId = accountId).groupSnapshot(accountId, groupId)

    fun addGroupMembers(accountId: String, groupId: String, memberIds: List<String>): GroupSnapshot {
        require(memberIds.isNotEmpty())
        val members = memberIds.distinct().map(::pathId)
        return authenticated("POST", "/conversations/${pathId(groupId)}/members", buildJsonObject {
            put("memberIds", buildJsonArray { members.forEach { add(it) } })
        }, accountId).groupSnapshot(accountId, groupId).also {
            if (!it.members.map { member -> member.user.id }.containsAll(members)) throw ApiFailure(0, "INVALID_RESPONSE")
        }
    }

    fun assignGroupRole(accountId: String, groupId: String, userId: String, role: String): GroupSnapshot {
        require(role in setOf("admin", "moderator", "member") && userId != accountId)
        return authenticated("PUT", "/conversations/${pathId(groupId)}/members/${pathId(userId)}/role",
            buildJsonObject { put("role", role) }, accountId).groupSnapshot(accountId, groupId).also {
            if (it.members.singleOrNull { member -> member.user.id == userId }?.role != role) throw ApiFailure(0, "INVALID_RESPONSE")
        }
    }

    fun transferGroupOwnership(accountId: String, groupId: String, newOwnerId: String): GroupSnapshot {
        require(accountId != newOwnerId)
        return authenticated("POST", "/conversations/${pathId(groupId)}/transfer-ownership",
            buildJsonObject { put("newOwnerId", pathId(newOwnerId)) }, accountId).groupSnapshot(accountId, groupId).also {
            if (it.members.singleOrNull { member -> member.role == "owner" }?.user?.id != newOwnerId) throw ApiFailure(0, "INVALID_RESPONSE")
        }
    }

    fun removeGroupMember(accountId: String, groupId: String, userId: String) {
        require(accountId != userId) // Explicit leave is separate from managing another member.
        val data = authenticated("DELETE", "/conversations/${pathId(groupId)}/members/${pathId(userId)}", expectedAccountId = accountId)
        if (data.string("message").isNullOrBlank()) throw ApiFailure(0, "INVALID_RESPONSE")
    }

    fun leaveGroup(accountId: String, groupId: String) {
        val data = authenticated("POST", "/conversations/${pathId(groupId)}/leave", expectedAccountId = accountId)
        if (data.string("message").isNullOrBlank()) throw ApiFailure(0, "INVALID_RESPONSE")
    }

    private fun JsonObject.groupSnapshot(accountId: String, expectedId: String? = null): GroupSnapshot {
        val row = this["conversation"] as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
        val id = row.required("id")
        if (row.required("type") != "group" || (expectedId != null && id != expectedId)) throw ApiFailure(0, "INVALID_RESPONSE")
        val members = row.array("members").map {
            val member = it as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
            val user = member["user"] as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
            val userId = member.required("userId")
            val role = member.required("role")
            if (user.required("id") != userId || role !in setOf("owner", "admin", "moderator", "member")) {
                throw ApiFailure(0, "INVALID_RESPONSE")
            }
            GroupMember(Identity(userId, user.required("username"), user.string("displayName").orEmpty()), role)
        }
        if (members.distinctBy { it.user.id }.size != members.size || members.none { it.user.id == accountId } ||
            members.count { it.role == "owner" } != 1) throw ApiFailure(0, "INVALID_RESPONSE")
        return GroupSnapshot(id, row.required("name"), row.required("description"), row.string("communityId"),
            row.requiredBoolean("announcementOnly"), members)
    }

    fun communities(accountId: String, cursor: String? = null, limit: Int = 20): CommunityPage {
        require(limit in 1..50)
        val path = buildString {
            append("/communities?limit=$limit")
            cursor?.let { append("&cursor=${communityId(it)}") }
        }
        val data = authenticated("GET", path, expectedAccountId = accountId)
        val items = data.array("communities").map { (it as? JsonObject)?.communitySummary() ?: throw ApiFailure(0, "INVALID_RESPONSE") }
        return CommunityPage(items, checkedCommunityCursor(data, cursor, items.map { it.id }, limit))
    }

    fun createCommunity(accountId: String, name: String, description: String = "", visibility: String = "private"): CommunitySummary {
        require(name.trim().length in 1..100 && description.trim().length <= 500 && visibility in setOf("public", "private"))
        return authenticated("POST", "/communities", buildJsonObject {
            put("name", name.trim())
            put("description", description.trim())
            put("visibility", visibility)
        }, accountId).communityResult().also {
            if (it.name != name.trim() || it.description != description.trim() || it.visibility != visibility ||
                it.viewerRole != "owner") throw ApiFailure(0, "INVALID_RESPONSE")
        }
    }

    fun communityDetails(accountId: String, id: String): CommunitySummary =
        authenticated("GET", "/communities/${communityId(id)}", expectedAccountId = accountId).communityResult(id)

    fun joinPublicCommunity(accountId: String, id: String): CommunitySummary =
        authenticated("POST", "/communities/${communityId(id)}/join", expectedAccountId = accountId).communityResult(id).also {
            if (it.visibility != "public" || it.viewerRole == null) throw ApiFailure(0, "INVALID_RESPONSE")
        }

    fun communityChannels(accountId: String, id: String): List<ChannelSummary> =
        authenticated("GET", "/communities/${communityId(id)}/channels", expectedAccountId = accountId).array("channels")
            .map { (it as? JsonObject)?.channelSummary() ?: throw ApiFailure(0, "INVALID_RESPONSE") }
            .also { validateSearchRows(it.map(ChannelSummary::id), 50) }

    fun createCommunityChannel(accountId: String, id: String, name: String, description: String = "", announcementOnly: Boolean = false): ChannelSummary {
        require(name.trim().length in 1..100 && description.trim().length <= 500)
        return authenticated("POST", "/communities/${communityId(id)}/channels", buildJsonObject {
            put("name", name.trim())
            put("description", description.trim())
            put("announcementOnly", announcementOnly)
        }, accountId).channelResult().also {
            if (!it.joined || it.name != name.trim() || it.description != description.trim() ||
                it.announcementOnly != announcementOnly) throw ApiFailure(0, "INVALID_RESPONSE")
        }
    }

    fun joinCommunityChannel(accountId: String, id: String, channelId: String): ChannelSummary =
        authenticated("POST", "/communities/${communityId(id)}/channels/${communityId(channelId)}/join",
            expectedAccountId = accountId).channelResult(channelId).also {
            if (!it.joined) throw ApiFailure(0, "INVALID_RESPONSE")
        }

    /** Codes are returned only by issuance. Don't log, cache or send them to unrelated accounts. */
    fun issueCommunityInvite(accountId: String, id: String, username: String): IssuedCommunityInvite {
        require(username.matches(Regex("[a-zA-Z0-9_]{3,30}")))
        val result = authenticated("POST", "/communities/${communityId(id)}/invitations",
            buildJsonObject { put("username", username) }, accountId)
        val row = result["invite"] as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
        val summary = row.communityInviteSummary()
        val code = row.required("code")
        if (summary.recipientUsername != username || !validInviteCode(code)) throw ApiFailure(0, "INVALID_RESPONSE")
        return IssuedCommunityInvite(summary, code)
    }

    fun communityInvites(accountId: String, id: String): List<CommunityInviteSummary> =
        authenticated("GET", "/communities/${communityId(id)}/invitations", expectedAccountId = accountId)
            .array("invites").map {
                val row = it as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
                if ("code" in row || "codeHash" in row) throw ApiFailure(0, "INVALID_RESPONSE")
                row.communityInviteSummary()
            }.also { validateSearchRows(it.map(CommunityInviteSummary::id), 50) }

    fun acceptCommunityInvite(accountId: String, code: String): CommunitySummary {
        require(validInviteCode(code))
        return authenticated("POST", "/communities/invitations/accept", buildJsonObject { put("code", code) },
            accountId).communityResult().also {
            if (it.visibility != "private" || it.viewerRole != "member") throw ApiFailure(0, "INVALID_RESPONSE")
        }
    }

    fun revokeCommunityInvite(accountId: String, id: String, inviteId: String) {
        communityNoContent(accountId, "DELETE", "/communities/${communityId(id)}/invitations/${communityId(inviteId)}")
    }

    fun communityMembers(accountId: String, id: String, banned: Boolean = false, cursor: String? = null): CommunityMemberPage {
        val path = buildString {
            append("/communities/${communityId(id)}/members?")
            if (banned) append("banned=true&")
            cursor?.let { append("cursor=${communityId(it)}") }
        }
        val data = authenticated("GET", path, expectedAccountId = accountId)
        val items = data.array("members").map {
            val row = it as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
            val user = row["user"] as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
            val role = row.required("role")
            if (if (banned) role != "banned" else role !in setOf("owner", "member")) throw ApiFailure(0, "INVALID_RESPONSE")
            CommunityMember(row.requiredCommunityId("userId"), user.required("username"), role)
        }
        return CommunityMemberPage(items, checkedCommunityCursor(data, cursor, items.map { it.userId }, 50))
    }

    fun banCommunityMember(accountId: String, id: String, userId: String) {
        require(accountId != userId)
        communityNoContent(accountId, "POST", "/communities/${communityId(id)}/bans/${communityId(userId)}")
    }

    fun unbanCommunityMember(accountId: String, id: String, userId: String) {
        require(accountId != userId)
        communityNoContent(accountId, "DELETE", "/communities/${communityId(id)}/bans/${communityId(userId)}")
    }

    private fun communityNoContent(accountId: String, method: String, path: String) {
        val response = authenticatedCall(accountId) { auth -> request(method, path, auth = auth) }
        if (response.status != 204) throw ApiFailure(0, "INVALID_RESPONSE")
    }

    private fun validCommunityId(id: String): Boolean = id.matches(Regex("[a-zA-Z0-9_-]{1,100}"))
    private fun communityId(id: String): String = id.also { require(validCommunityId(it)) }
    private fun validInviteCode(code: String): Boolean = code.matches(Regex("[a-zA-Z0-9_-]{43}"))

    private fun JsonObject.requiredCommunityId(key: String): String =
        (nullableCommunityText(key) ?: throw ApiFailure(0, "INVALID_RESPONSE")).also {
            if (!validCommunityId(it)) throw ApiFailure(0, "INVALID_RESPONSE")
        }

    private fun JsonObject.nullableCommunityText(key: String): String? {
        val value = this[key] ?: throw ApiFailure(0, "INVALID_RESPONSE")
        if (value == JsonNull) return null
        return (value as? JsonPrimitive)?.takeIf { it.isString }?.content ?: throw ApiFailure(0, "INVALID_RESPONSE")
    }

    private fun checkedCommunityCursor(data: JsonObject, previous: String?, ids: List<String>, limit: Int): String? {
        validateSearchRows(ids, limit)
        val next = data.nullableCommunityText("nextCursor")
        if (next != null && (!validCommunityId(next) || next == previous || next != ids.lastOrNull())) {
            throw ApiFailure(0, "INVALID_RESPONSE")
        }
        return next
    }

    private fun JsonObject.communityResult(expectedId: String? = null): CommunitySummary =
        ((this["community"] as? JsonObject)?.communitySummary() ?: throw ApiFailure(0, "INVALID_RESPONSE")).also {
            if (expectedId != null && it.id != expectedId) throw ApiFailure(0, "INVALID_RESPONSE")
        }

    private fun JsonObject.communitySummary(): CommunitySummary {
        val visibility = required("visibility")
        val role = nullableCommunityText("viewerRole")
        if (visibility !in setOf("private", "public") || role != null && role !in setOf("owner", "member") ||
            visibility == "private" && role == null) throw ApiFailure(0, "INVALID_RESPONSE")
        return CommunitySummary(requiredCommunityId("id"), required("name"), required("description"), visibility, role)
    }

    private fun JsonObject.channelResult(expectedId: String? = null): ChannelSummary =
        ((this["channel"] as? JsonObject)?.channelSummary() ?: throw ApiFailure(0, "INVALID_RESPONSE")).also {
            if (expectedId != null && it.id != expectedId) throw ApiFailure(0, "INVALID_RESPONSE")
        }

    private fun JsonObject.channelSummary(): ChannelSummary =
        ChannelSummary(requiredCommunityId("id"), required("name"), required("description"),
            requiredBoolean("announcementOnly"), requiredBoolean("joined"))

    private fun JsonObject.communityInviteSummary(): CommunityInviteSummary {
        val recipient = this["recipient"] as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
        return CommunityInviteSummary(requiredCommunityId("id"), recipient.required("username"), requiredInstant("expiresAt"))
    }

    /** Channel-only direct replies, oldest first. Never trusts the cached chat membership. */
    fun channelThread(accountId: String, channelId: String, rootId: String, after: HistoryCursor? = null): ThreadPage {
        val path = buildString {
            append("/messages/conversation/${communityId(channelId)}/threads/${communityId(rootId)}")
            if (after != null) {
                require(validCommunityId(after.messageId) &&
                    after.timestamp.matches(Regex("[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z")))
                Instant.parse(after.timestamp)
                append("?after=${URLEncoder.encode(after.timestamp, "UTF-8")}&afterId=${after.messageId}")
            }
        }
        val data = authenticated("GET", path, expectedAccountId = accountId)
        val root = (data["root"] as? JsonObject)?.threadEntry() ?: throw ApiFailure(0, "INVALID_RESPONSE")
        val replies = data.array("replies").map { (it as? JsonObject)?.threadEntry() ?: throw ApiFailure(0, "INVALID_RESPONSE") }
        if (root.id != rootId || replies.any { it.id == rootId } || replies.size > 25 ||
            replies.distinctBy { it.id }.size != replies.size) throw ApiFailure(0, "INVALID_RESPONSE")
        val sorted = replies.sortedWith(compareBy<ThreadEntry>({ it.createdAt }, { it.id }))
        if (sorted != replies || after != null && replies.any {
            it.createdAt < Instant.parse(after.timestamp) ||
                it.createdAt == Instant.parse(after.timestamp) && it.id <= after.messageId
        }) throw ApiFailure(0, "INVALID_RESPONSE")
        val nextValue = data["next"] ?: throw ApiFailure(0, "INVALID_RESPONSE")
        val next = if (nextValue == JsonNull) null else {
            val boundary = nextValue as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
            val cursor = HistoryCursor(boundary.required("after"), boundary.requiredCommunityId("afterId"))
            if (cursor == after || replies.size != 25 || replies.last().id != cursor.messageId ||
                replies.last().createdAt != boundary.requiredInstant("after")) throw ApiFailure(0, "INVALID_RESPONSE")
            cursor
        }
        return ThreadPage(root, replies, next)
    }

    private fun JsonObject.threadEntry(): ThreadEntry {
        val sender = this["sender"] as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
        val deleted = requiredBoolean("isDeleted")
        val content = required("content")
        val attachments = requiredNonnegativeInt("attachmentCount")
        if (deleted && (content.isNotEmpty() || attachments != 0)) throw ApiFailure(0, "INVALID_RESPONSE")
        return ThreadEntry(requiredCommunityId("id"), Identity(sender.requiredCommunityId("id"), sender.required("username"),
            sender.string("displayName").orEmpty()), content, deleted, requiredBoolean("isEdited"), requiredInstant("createdAt"), attachments)
    }

    fun channelPolls(accountId: String, channelId: String, cursor: String? = null): PollPage {
        val path = "/conversations/${communityId(channelId)}/polls" +
            (cursor?.let { "?cursor=${communityId(it)}" } ?: "")
        val data = authenticated("GET", path, expectedAccountId = accountId)
        val polls = data.array("polls").map { (it as? JsonObject)?.channelPoll() ?: throw ApiFailure(0, "INVALID_RESPONSE") }
        if (polls.zipWithNext().any { (a,b) -> a.id <= b.id } || cursor != null && polls.any { it.id >= cursor })
            throw ApiFailure(0, "INVALID_RESPONSE")
        return PollPage(polls, checkedCommunityCursor(data, cursor, polls.map { it.id }, 20))
    }

    fun createChannelPoll(accountId: String, channelId: String, question: String, options: List<String>): ChannelPoll {
        val title = question.trim()
        val choices = options.map(String::trim)
        require(title.length in 1..180 && choices.size in 2..8 && choices.all { it.length in 1..80 } &&
            choices.map { it.lowercase(Locale.ROOT) }.distinct().size == choices.size)
        val data = authenticated("POST", "/conversations/${communityId(channelId)}/polls", buildJsonObject {
            put("question", title)
            put("options", buildJsonArray { choices.forEach { add(it) } })
        }, accountId)
        return data.pollResult().also {
            if (it.ownerId != accountId || it.question != title || it.options.map { option -> option.text } != choices ||
                it.closedAt != null || it.selectedOptionId != null) throw ApiFailure(0, "INVALID_RESPONSE")
        }
    }

    fun voteChannelPoll(accountId: String, channelId: String, pollId: String, optionId: String): ChannelPoll =
        authenticated("PUT", "/conversations/${communityId(channelId)}/polls/${communityId(pollId)}/vote",
            buildJsonObject { put("optionId", communityId(optionId)) }, accountId).pollResult(pollId).also {
            if (it.selectedOptionId != optionId) throw ApiFailure(0, "INVALID_RESPONSE")
        }

    fun closeChannelPoll(accountId: String, channelId: String, pollId: String): ChannelPoll =
        authenticated("POST", "/conversations/${communityId(channelId)}/polls/${communityId(pollId)}/close",
            buildJsonObject {}, accountId).pollResult(pollId).also {
            if (it.closedAt == null) throw ApiFailure(0, "INVALID_RESPONSE")
        }

    private fun JsonObject.pollResult(pollId: String? = null): ChannelPoll =
        ((this["poll"] as? JsonObject)?.channelPoll() ?: throw ApiFailure(0, "INVALID_RESPONSE")).also {
            if (pollId != null && pollId != it.id) throw ApiFailure(0, "INVALID_RESPONSE")
        }

    private fun JsonObject.requiredNonnegativeInt(key: String): Int =
        (this[key] as? JsonPrimitive)?.takeUnless { it.isString }?.intOrNull?.takeIf { it >= 0 }
            ?: throw ApiFailure(0, "INVALID_RESPONSE")

    private fun JsonObject.channelPoll(): ChannelPoll {
        val question = required("question")
        val ownerId = nullableCommunityText("ownerId")
        val selectedId = nullableCommunityText("selectedOptionId")
        val createdAt = requiredInstant("createdAt")
        val closedAt = nullableCommunityText("closedAt")?.let {
            try { Instant.parse(it) } catch (_: DateTimeParseException) { throw ApiFailure(0, "INVALID_RESPONSE") }
        }
        val options = array("options").map {
            val row = it as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
            PollOption(row.requiredCommunityId("id"), row.required("text"), row.requiredNonnegativeInt("votes"))
        }
        if (question.length !in 1..180 || ownerId != null && !validCommunityId(ownerId) ||
            closedAt != null && closedAt < createdAt || options.size !in 2..8 ||
            options.any { it.text.length !in 1..80 } || options.distinctBy { it.id }.size != options.size ||
            options.map { it.text.lowercase(Locale.ROOT) }.distinct().size != options.size ||
            selectedId != null && options.none { it.id == selectedId && it.votes > 0 }) throw ApiFailure(0, "INVALID_RESPONSE")
        return ChannelPoll(requiredCommunityId("id"), question, ownerId, createdAt, closedAt, selectedId, options)
    }

    fun recentMessages(chatId: String): List<ChatMessage> = messagePage(chatId).messages

    /** The server returns oldest-first rows within each page and a paired time/ID boundary. */
    fun messagePage(chatId: String, olderThan: HistoryCursor? = null, limit: Int = 40,
        expectedAccountId: String? = null): MessagePage {
        require(limit in 1..100)
        val path = buildString {
            append("/messages/conversation/${pathId(chatId)}?limit=$limit")
            if (olderThan != null) {
                require(validHistoryCursor(olderThan))
                append("&cursor=${URLEncoder.encode(olderThan.timestamp, "UTF-8")}&cursorId=${olderThan.messageId}")
            }
        }
        val data = authenticated("GET", path, expectedAccountId = expectedAccountId)
        val messages = data.array("messages").map { item ->
            val row = item as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
            row.toChatMessage()
        }
        if (messages.size > limit || messages.distinctBy { it.id }.size != messages.size) throw ApiFailure(0, "INVALID_RESPONSE")
        val pagination = data["pagination"] as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
        val hasNext = (pagination["hasNextPage"] as? JsonPrimitive)?.booleanOrNull
            ?: throw ApiFailure(0, "INVALID_RESPONSE")
        val next = if (!hasNext) null else HistoryCursor(
            pagination.required("nextCursor"), pagination.required("nextCursorId"),
        ).also {
            if (!validHistoryCursor(it) || it == olderThan) throw ApiFailure(0, "INVALID_RESPONSE")
        }
        val unread = data["unreadCount"]?.let {
            (it as? JsonPrimitive)?.takeUnless { value -> value.isString }?.intOrNull?.takeIf { n -> n >= 0 }
                ?: throw ApiFailure(0, "INVALID_RESPONSE")
        }
        return MessagePage(messages, next, unread)
    }

    private fun validHistoryCursor(cursor: HistoryCursor): Boolean {
        if (!cursor.messageId.matches(Regex("[a-zA-Z0-9_-]{1,64}")) || cursor.timestamp.length !in 20..35) return false
        return try {
            Instant.parse(cursor.timestamp)
            true
        } catch (_: DateTimeParseException) {
            false
        }
    }

    fun submitReport(accountId: String, target: ReportTarget, targetId: String, reason: ReportReason, description: String): String {
        require(description.length <= 2000)
        val safeId = communityId(targetId)
        val data = authenticated("POST", "/reports", buildJsonObject {
            put(target.field, safeId)
            put("reason", reason.value)
            put("description", description.trim())
        }, accountId)
        val report = data["report"] as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
        if (report.requiredCommunityId("reporterId") != accountId || report.requiredCommunityId(target.field) != safeId ||
            ReportTarget.entries.any { it != target && report.nullableCommunityText(it.field) != null } ||
            report.required("status") != "pending") throw ApiFailure(0, "REPORT_UNCONFIRMED")
        return report.requiredCommunityId("id")
    }

    fun ownReports(accountId: String, before: String? = null, limit: Int = 20): OwnReportPage {
        require(limit in 1..50)
        val path = "/reports?limit=$limit" + (before?.let { "&before=${communityId(it)}" } ?: "")
        val data = authenticated("GET", path, expectedAccountId = accountId)
        val entries = data.array("reports").map { value ->
            val row = value as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
            val type = row.required("type")
            val reason = row.required("reason").takeIf { value -> ReportReason.entries.any { it.value == value } } ?: "unknown"
            val status = row.required("status").takeIf { it in setOf("pending", "investigating", "resolved", "dismissed") } ?: "unknown"
            val created = row.requiredInstant("createdAt")
            val updated = row.requiredInstant("updatedAt")
            if (type !in setOf("user", "message", "conversation", "unknown") || updated < created)
                throw ApiFailure(0, "INVALID_RESPONSE")
            OwnReport(row.requiredCommunityId("id"), type, reason, status, created, updated)
        }
        val next = data.nullableCommunityText("next")
        if (entries.size > limit || entries.map { it.id }.toSet().size != entries.size ||
            entries.any { it.id == before } || entries.zipWithNext().any { (a, b) ->
                a.createdAt < b.createdAt || a.createdAt == b.createdAt && a.id <= b.id
            } || next != null && (!validCommunityId(next) || entries.size != limit || next != entries.lastOrNull()?.id))
            throw ApiFailure(0, "INVALID_RESPONSE")
        return OwnReportPage(entries, next)
    }

    fun callHistory(accountId: String, before: String? = null, limit: Int = 20): CallHistoryPage {
        require(limit in 1..50)
        val query = "/calls/history?limit=$limit" + (before?.let { "&before=${communityId(it)}" } ?: "")
        val data = authenticated("GET", query, expectedAccountId = accountId)
        val entries = data.array("calls").map { value ->
            val row = value as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
            fun millis(key: String): Long? {
                val raw = row[key] ?: throw ApiFailure(0, "INVALID_RESPONSE")
                return if (raw == JsonNull) null else
                    (raw as? JsonPrimitive)?.takeUnless { it.isString }?.longOrNull?.takeIf { it >= 0 }
                        ?: throw ApiFailure(0, "INVALID_RESPONSE")
            }
            val peer = row["peer"] as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
            val person = Identity(peer.requiredCommunityId("id"), peer.required("username"), peer.required("displayName"))
            val created = millis("createdAt") ?: throw ApiFailure(0, "INVALID_RESPONSE")
            val accepted = millis("acceptedAt")
            val ended = millis("endedAt") ?: throw ApiFailure(0, "INVALID_RESPONSE")
            val kind = row.required("kind")
            val direction = row.required("direction")
            val reason = row.required("reason")
            val missed = row.requiredBoolean("missed")
            if (person.id == accountId || person.username.length !in 3..30 || person.displayName.length > 50 ||
                kind !in setOf("audio", "video") || direction !in setOf("incoming", "outgoing") ||
                reason !in setOf("timeout", "busy", "declined", "cancelled", "hangup") ||
                ended < created || accepted != null && (accepted < created || accepted > ended) ||
                missed != (direction == "incoming" && accepted == null && reason == "timeout"))
                throw ApiFailure(0, "INVALID_RESPONSE")
            CallHistoryEntry(row.requiredCommunityId("id"), row.requiredCommunityId("conversationId"), kind, direction,
                person, created, accepted, ended, reason, missed)
        }
        val next = data.nullableCommunityText("next")?.also { if (!it.matches(Regex("[a-zA-Z0-9_-]{1,100}"))) throw ApiFailure(0, "INVALID_RESPONSE") }
        if (entries.size > limit || entries.map { it.id }.toSet().size != entries.size ||
            entries.any { it.id == before } || entries.zipWithNext().any { (a, b) -> a.createdAt < b.createdAt } ||
            next != null && (entries.size != limit || next != entries.lastOrNull()?.id))
            throw ApiFailure(0, "INVALID_RESPONSE")
        return CallHistoryPage(entries, next)
    }

    /** Generic wake only: authoritative live eligibility; never starts or answers a call. */
    fun incomingCallWake(accountId: String): IncomingCallWake? {
        val data = authenticated("GET", "/calls/incoming-wake?platform=android", expectedAccountId = accountId)
        if (!data.requiredBoolean("available")) {
            if ("callId" in data || "expiresAt" in data) throw ApiFailure(0, "INVALID_RESPONSE")
            return null
        }
        val expiry = (data["expiresAt"] as? JsonPrimitive)?.takeUnless { it.isString }?.longOrNull
            ?.takeIf { it > 0 } ?: throw ApiFailure(0, "INVALID_RESPONSE")
        return IncomingCallWake(data.requiredCommunityId("callId"), expiry)
    }

    fun activeCall(accountId: String): DirectCall? {
        val data = authenticated("GET", "/calls/active", expectedAccountId = accountId)
        val value = data["call"] ?: throw ApiFailure(0, "INVALID_RESPONSE")
        if (value == JsonNull) return null
        return (value as? JsonObject)?.callView(accountId) ?: throw ApiFailure(0, "INVALID_RESPONSE")
    }

    fun callDetails(accountId: String, callId: String): DirectCall =
        authenticated("GET", "/calls/${communityId(callId)}", expectedAccountId = accountId)
            .callResult(accountId, callId)

    fun startCall(accountId: String, roomId: String, kind: String): DirectCall {
        require(kind in setOf("audio", "video"))
        return authenticated("POST", "/calls", buildJsonObject {
            put("conversationId", communityId(roomId)); put("kind", kind)
        }, accountId).callResult(accountId).also {
            if (it.roomId != roomId || it.callerId != accountId || it.kind != kind || it.state != "ringing")
                throw ApiFailure(0, "INVALID_RESPONSE")
        }
    }

    fun actOnCall(accountId: String, callId: String, action: CallAction): DirectCall =
        authenticated("POST", "/calls/${communityId(callId)}/actions", buildJsonObject { put("action", action.value) },
            accountId).callResult(accountId, callId).also {
            if (action == CallAction.ACCEPT && (it.state != "active" || !it.selectedSession) ||
                action != CallAction.ACCEPT && it.state != "ended") throw ApiFailure(0, "INVALID_RESPONSE")
        }

    fun callIceConfig(accountId: String, callId: String): CallIceConfig {
        val data = authenticated("GET", "/calls/${communityId(callId)}/ice", expectedAccountId = accountId)
        val ice = data["ice"] as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
        val policy = ice.required("iceTransportPolicy")
        val servers = ice.array("iceServers").map {
            val server = it as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
            val urls = server.array("urls").map { url ->
                (url as? JsonPrimitive)?.takeIf { it.isString }?.content ?: throw ApiFailure(0, "INVALID_RESPONSE")
            }
            val username = server.required("username")
            val credential = server.required("credential")
            if (urls.isEmpty() || urls.size > 4 || urls.any { url ->
                    !url.matches(Regex("turns?:[a-zA-Z0-9.-]{1,253}(:[0-9]{1,5})?([?]transport=(udp|tcp))?")) ||
                        url.startsWith("turn:") && !(origin.scheme == "http" && url.startsWith("turn:127.0.0.1:"))
                } || !username.matches(Regex("[0-9]{1,16}:[a-fA-F0-9-]{36}")) ||
                !credential.matches(Regex("[a-zA-Z0-9+/=]{20,128}"))) throw ApiFailure(0, "INVALID_RESPONSE")
            CallIceServer(urls, username, credential)
        }
        if (policy !in setOf("all", "relay") || servers.size > 4 || policy == "relay" && servers.isEmpty())
            throw ApiFailure(0, "INVALID_RESPONSE")
        return CallIceConfig(servers, policy)
    }

    private fun JsonObject.callResult(account: String, expectedId: String? = null): DirectCall =
        ((this["call"] as? JsonObject)?.callView(account) ?: throw ApiFailure(0, "INVALID_RESPONSE")).also {
            if (expectedId != null && it.id != expectedId) throw ApiFailure(0, "INVALID_RESPONSE")
        }

    private fun JsonObject.callView(account: String): DirectCall {
        fun millis(key: String): Long? {
            val raw = this[key] ?: throw ApiFailure(0, "INVALID_RESPONSE")
            return if (raw == JsonNull) null else
                (raw as? JsonPrimitive)?.takeUnless { it.isString }?.longOrNull?.takeIf { it >= 0 }
                    ?: throw ApiFailure(0, "INVALID_RESPONSE")
        }
        val caller = requiredCommunityId("callerId")
        val callee = requiredCommunityId("calleeId")
        val kind = required("kind")
        val state = required("state")
        val created = millis("createdAt") ?: throw ApiFailure(0, "INVALID_RESPONSE")
        val expires = millis("ringExpiresAt") ?: throw ApiFailure(0, "INVALID_RESPONSE")
        val accepted = millis("acceptedAt")
        val ended = millis("endedAt")
        val reason = nullableCommunityText("reason")
        val selected = requiredBoolean("selectedSession")
        if (caller == callee || account !in setOf(caller, callee) || kind !in setOf("audio", "video") ||
            state !in setOf("ringing", "active", "ended") || expires <= created ||
            accepted != null && accepted < created || ended != null && ended < created ||
            state == "ringing" && (accepted != null || ended != null || selected) ||
            state == "active" && (accepted == null || ended != null) ||
            state == "ended" && (ended == null || selected || reason !in setOf("timeout", "busy", "declined", "cancelled", "hangup")))
            throw ApiFailure(0, "INVALID_RESPONSE")
        return DirectCall(requiredCommunityId("id"), requiredCommunityId("conversationId"), caller, callee,
            kind, state, created, expires, accepted, ended, reason, selected)
    }

    /** Call only after the user opts in; FCM permission and installation discovery belong to the app. */
    fun registerAndroidInstallation(installationId: String, expectedAccountId: String? = null): Boolean {
        require(installationId.matches(Regex("[a-zA-Z0-9_-]{20,128}")))
        return readRegistration(authenticated("PUT", "/push/devices/current", buildJsonObject {
            put("installationId", installationId)
        }, expectedAccountId))
    }

    fun androidInstallationRegistered(expectedAccountId: String? = null): Boolean = readRegistration(authenticated("GET", "/push/devices/current", expectedAccountId = expectedAccountId))

    fun revokeAndroidInstallation(expectedAccountId: String? = null) {
        authenticated("DELETE", "/push/devices/current", expectedAccountId = expectedAccountId)
    }

    private fun readRegistration(data: JsonObject): Boolean =
        (data["registered"] as? JsonPrimitive)?.booleanOrNull ?: throw ApiFailure(0, "INVALID_RESPONSE")

    /** Generate the send key once per draft; pass the same key explicitly when retrying it. */
    fun sendText(chatId: String, text: String, sendKey: String): String =
        postText(chatId, text, sendKey, null)

    fun sendQueuedText(pending: PendingText): String =
        postText(pending.chatId, pending.text, pending.sendKey, pending.accountId, pending.replyToId)

    /** Use a distinct stable key per reply and bind it to the composing account. */
    fun sendReply(accountId: String, chatId: String, parentId: String, text: String, sendKey: String): String =
        postText(chatId, text, sendKey, accountId, pathId(parentId))

    fun editText(accountId: String, messageId: String, text: String): ChatMessage {
        require(text.isNotBlank() && text.length <= 2000)
        return messageMutation("PUT", messageId, "", buildJsonObject { put("content", text) }, accountId).also {
            if (!it.edited || it.deleted || it.content != text.trim()) throw ApiFailure(0, "INVALID_RESPONSE")
        }
    }

    /** The server decides sender/administrator access and the deletion time window. */
    fun deleteForEveryone(accountId: String, messageId: String): ChatMessage =
        messageMutation("DELETE", messageId, "/everyone", null, accountId).also {
            if (!it.deleted) throw ApiFailure(0, "INVALID_RESPONSE")
        }

    fun markRead(accountId: String, chatId: String): ReadReceipt {
        val result = authenticated("POST", "/messages/conversation/${pathId(chatId)}/read", expectedAccountId = accountId)
        val unread = (result["unreadCount"] as? JsonPrimitive)?.takeUnless { it.isString }?.intOrNull
            ?: throw ApiFailure(0, "INVALID_RESPONSE")
        if (result.required("conversationId") != chatId || unread < 0) throw ApiFailure(0, "INVALID_RESPONSE")
        return ReadReceipt(chatId, result.requiredInstant("lastReadAt"), unread)
    }

    fun setPinned(accountId: String, messageId: String, pinned: Boolean): ChatMessage =
        messageMutation(if (pinned) "POST" else "DELETE", messageId, "/pin", null, accountId).also {
            if (it.pinned != pinned) throw ApiFailure(0, "INVALID_RESPONSE")
        }

    /** This is an explicit toggle, not an idempotent send. After timeout, refresh before trying again. */
    fun toggleReaction(accountId: String, messageId: String, emoji: String): ReactionChange {
        require(emoji.isNotBlank() && emoji.length <= 2 && emoji == emoji.trim())
        val result = authenticated("POST", "/messages/${pathId(messageId)}/reactions",
            buildJsonObject { put("emoji", emoji) }, accountId)
        val added = when (result.required("action")) {
            "added" -> true
            "removed" -> false
            else -> throw ApiFailure(0, "INVALID_RESPONSE")
        }
        val message = result.mutationMessage(messageId)
        if (message.deleted || (MessageReaction(accountId, emoji) in message.reactions) != added) {
            throw ApiFailure(0, "INVALID_RESPONSE")
        }
        return ReactionChange(message, added)
    }

    fun removeReaction(accountId: String, messageId: String, emoji: String): ChatMessage {
        require(emoji.isNotBlank() && emoji.length <= 2 && emoji == emoji.trim())
        return messageMutation("DELETE", messageId, "/reactions", buildJsonObject { put("emoji", emoji) }, accountId).also {
            if (MessageReaction(accountId, emoji) in it.reactions) throw ApiFailure(0, "INVALID_RESPONSE")
        }
    }

    /** Search only for the selected account; the API enforces conversation membership. */
    fun searchMessages(
        accountId: String, query: String, chatId: String? = null, olderThan: HistoryCursor? = null, limit: Int = 20,
    ): SearchPage {
        val path = buildString {
            append(searchPath("messages", query, limit))
            chatId?.let { append("&conversationId=${pathId(it)}") }
            olderThan?.let {
                require(validHistoryCursor(it))
                append("&cursor=${URLEncoder.encode(it.timestamp, "UTF-8")}&cursorId=${it.messageId}")
            }
        }
        val data = authenticated("GET", path, expectedAccountId = accountId)
        val messages = data.array("messages").map { item ->
            val row = item as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
            val room = row.required("conversationId")
            if (chatId != null && room != chatId || row.requiredBoolean("isDeleted")) throw ApiFailure(0, "INVALID_RESPONSE")
            SearchMessage(row.required("id"), room, row.required("senderId"), row.required("content"), row.requiredInstant("createdAt"))
        }
        validateSearchRows(messages.map { it.id }, limit)
        val timestamp = data.string("nextCursor")
        val id = data.string("nextCursorId")
        val next = if (timestamp == null && id == null) null else {
            if (timestamp == null || id == null) throw ApiFailure(0, "INVALID_RESPONSE")
            HistoryCursor(timestamp, id).also {
                if (!validHistoryCursor(it) || it == olderThan || messages.lastOrNull()?.id != it.messageId ||
                    messages.lastOrNull()?.createdAt != Instant.parse(it.timestamp)) throw ApiFailure(0, "INVALID_RESPONSE")
            }
        }
        return SearchPage(messages, next)
    }

    fun searchUsers(accountId: String, query: String, limit: Int = 20): List<Identity> =
        authenticated("GET", searchPath("users", query, limit), expectedAccountId = accountId).array("users").map { item ->
            val row = item as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
            Identity(row.required("id"), row.required("username"), row.string("displayName").orEmpty())
        }.also { validateSearchRows(it.map(Identity::id), limit) }

    fun searchConversations(accountId: String, query: String, limit: Int = 20): List<ConversationSearchHit> =
        authenticated("GET", searchPath("conversations", query, limit), expectedAccountId = accountId).array("conversations").map { item ->
            val row = item as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
            val type = row.required("type")
            if (type !in setOf("direct", "group", "channel")) throw ApiFailure(0, "INVALID_RESPONSE")
            ConversationSearchHit(row.required("id"), row.string("name"), type)
        }.also { validateSearchRows(it.map(ConversationSearchHit::id), limit) }

    private fun searchPath(kind: String, query: String, limit: Int): String {
        require(query.trim().length in 1..200 && limit in 1..50)
        return "/search/$kind?q=${URLEncoder.encode(query.trim(), "UTF-8")}&limit=$limit"
    }

    private fun validateSearchRows(ids: List<String>, limit: Int) {
        if (ids.size > limit || ids.distinct().size != ids.size || ids.any { it.isBlank() }) throw ApiFailure(0, "INVALID_RESPONSE")
    }

    fun saveMessage(accountId: String, messageId: String): Instant {
        val data = authenticated("PUT", "/messages/${pathId(messageId)}/save", expectedAccountId = accountId)
        if (!data.requiredBoolean("saved")) throw ApiFailure(0, "INVALID_RESPONSE")
        return data.requiredInstant("savedAt")
    }

    fun removeSavedMessage(accountId: String, messageId: String) {
        authenticated("DELETE", "/messages/${pathId(messageId)}/save", expectedAccountId = accountId)
    }

    /** Private bookmark cursor orders by saved time and message ID, not message creation time. */
    fun savedPage(accountId: String, olderThan: SavedCursor? = null, limit: Int = 20): SavedPage {
        require(limit in 1..50)
        val path = buildString {
            append("/messages/saved?limit=$limit")
            olderThan?.let {
                require(validSavedCursor(it))
                append("&cursor=${URLEncoder.encode(it.timestamp, "UTF-8")}&cursorId=${it.messageId}")
            }
        }
        val data = authenticated("GET", path, expectedAccountId = accountId)
        val rows = data.array("saved").map { item ->
            val row = item as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
            val msg = row["message"] as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
            val sender = msg["sender"] as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
            SavedMessage(msg.required("id"), msg.required("conversationId"),
                Identity(sender.required("id"), sender.required("username"), sender.string("displayName").orEmpty()),
                msg.required("content"), msg.requiredInstant("createdAt"), row.requiredInstant("savedAt"))
        }
        if (rows.size > limit || rows.distinctBy { it.id }.size != rows.size) throw ApiFailure(0, "INVALID_RESPONSE")
        val pagination = data["pagination"] as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
        val next = if (!pagination.requiredBoolean("hasNextPage")) null else SavedCursor(
            pagination.required("nextCursor"), pagination.required("nextCursorId"),
        ).also {
            if (!validSavedCursor(it) || it == olderThan || rows.lastOrNull()?.id != it.messageId ||
                rows.lastOrNull()?.savedAt != Instant.parse(it.timestamp)) throw ApiFailure(0, "INVALID_RESPONSE")
        }
        return SavedPage(rows, next)
    }

    private fun validSavedCursor(cursor: SavedCursor): Boolean =
        cursor.timestamp.matches(Regex("[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\\.[0-9]{3}Z")) &&
            cursor.messageId.matches(Regex("[a-zA-Z0-9_-]{1,100}")) &&
            runCatching { Instant.parse(cursor.timestamp) }.isSuccess

    /** Lists only authenticated, non-deleted private files in the selected conversation. */
    fun sharedMedia(accountId: String, roomId: String, type: String? = null,
        olderThan: SharedMediaCursor? = null, limit: Int = 24): SharedMediaPage {
        require(limit in 1..50 && (type == null || type in supportedMimeTypes.values))
        val path = buildString {
            append("/conversations/${pathId(roomId)}/media?limit=$limit")
            type?.let { append("&type=$it") }
            olderThan?.let {
                require(validMediaId(it.cursor) && validSavedCursor(SavedCursor(it.before, it.cursor)))
                append("&cursor=${it.cursor}&before=${URLEncoder.encode(it.before, "UTF-8")}")
            }
        }
        val data = authenticated("GET", path, expectedAccountId = accountId)
        val rows = data.array("files").map { item ->
            val row = item as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
            val id = row.required("id")
            val kind = row.required("type")
            val name = row.required("filename")
            if (!validMediaId(id) || kind !in supportedMimeTypes.values || (type != null && kind != type) ||
                row.required("url") != "/api/v1/media/attachments/$id/content" || name.isBlank() || name.length > 255)
                throw ApiFailure(0, "INVALID_MEDIA_RESPONSE")
            SharedMediaEntry(row.requiredCommunityId("messageId"), PrivateAttachment(id, name, kind, row.mediaSize()),
                row.requiredInstant("createdAt"))
        }
        if (rows.size > limit || rows.distinctBy { it.attachment.id }.size != rows.size ||
            rows.zipWithNext().any { (a, b) -> a.createdAt < b.createdAt ||
                (a.createdAt == b.createdAt && a.attachment.id <= b.attachment.id) })
            throw ApiFailure(0, "INVALID_RESPONSE")
        if (olderThan != null && rows.any {
                val boundary = Instant.parse(olderThan.before)
                it.createdAt > boundary || (it.createdAt == boundary && it.attachment.id >= olderThan.cursor)
            }) throw ApiFailure(0, "INVALID_RESPONSE")
        val next = when (val value = data["nextPage"]) {
            JsonNull -> null
            is JsonObject -> SharedMediaCursor(value.required("cursor"), value.required("before")).also {
                if (!validMediaId(it.cursor) || !validSavedCursor(SavedCursor(it.before, it.cursor)) ||
                    rows.size != limit || rows.lastOrNull()?.attachment?.id != it.cursor ||
                    rows.lastOrNull()?.createdAt != Instant.parse(it.before)) throw ApiFailure(0, "INVALID_RESPONSE")
            }
            else -> throw ApiFailure(0, "INVALID_RESPONSE")
        }
        return SharedMediaPage(rows, next)
    }

    /** Bounded in-memory upload. Call off the UI thread; the server validates the actual file signature. */
    fun uploadPrivateDraft(accountId: String, chatId: String, filename: String, mimeType: String, bytes: ByteArray, control: MediaUploadControl? = null): PrivateDraft {
        require(bytes.size in 1..mediaLimit)
        require(filename.length in 1..160 && filename == filename.trim() &&
            filename.all { it.code in 32..126 && it !in setOf('"', '\\', '/') })
        val type = supportedMimeTypes[mimeType] ?: throw IllegalArgumentException("Unsupported media type")
        val upload = Multipart(filename, mimeType, bytes.copyOf())
        control?.checkActive()
        val response = authenticatedCall(accountId) { auth ->
            val path = "/media/conversations/${pathId(chatId)}/drafts"
            if (control == null) request("POST", path, auth = auth, multipart = upload)
            else uploadWithControl(path, auth, upload, control)
        }
        val row = response.data["draft"] as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
        val id = row.required("id")
        if (response.status != 201 || !validMediaId(id) || row.required("conversationId") != chatId ||
            row.required("filename") != filename || row.required("type") != type || row.mediaSize() != bytes.size) {
            throw ApiFailure(0, "INVALID_RESPONSE")
        }
        return PrivateDraft(accountId, chatId, id, filename, type, bytes.size, row.requiredInstant("expiresAt"))
    }

    private val uploadClient: OkHttpClient by lazy {
        OkHttpClient.Builder().followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false)
            .connectTimeout(8, TimeUnit.SECONDS).readTimeout(15, TimeUnit.SECONDS)
            .writeTimeout(15, TimeUnit.SECONDS).callTimeout(60, TimeUnit.SECONDS).build()
    }

    private fun uploadWithControl(path: String, auth: Session, upload: Multipart, control: MediaUploadControl): Result {
        control.begin()
        val payload = object : RequestBody() {
            override fun contentType() = upload.mime.toMediaType()
            override fun contentLength() = upload.bytes.size.toLong()
            override fun writeTo(sink: okio.BufferedSink) {
                var sent = 0
                while (sent < upload.bytes.size) {
                    control.checkActive()
                    val count = minOf(32 * 1024, upload.bytes.size - sent)
                    sink.write(upload.bytes, sent, count)
                    sink.emitCompleteSegments()
                    sent += count
                    control.report(sent, upload.bytes.size)
                }
                control.checkActive()
            }
        }
        val multipart = MultipartBody.Builder().setType(MultipartBody.FORM)
            .addFormDataPart("file", upload.filename, payload).build()
        val request = Request.Builder().url("${originKey}/api/v1$path")
            .header("Accept", "application/json").header("Authorization", "Bearer ${auth.accessToken}")
            .header("X-Request-ID", UUID.randomUUID().toString()).post(multipart).build()
        val call = uploadClient.newCall(request)
        control.bind(call)
        try {
            call.execute().use { response ->
                val bytes = ByteArrayOutputStream()
                response.body?.byteStream()?.use { input ->
                    val buffer = ByteArray(8192)
                    while (true) {
                        val n = input.read(buffer)
                        if (n < 0) break
                        if (bytes.size() + n > 2 * 1024 * 1024) throw ApiFailure(response.code, "RESPONSE_TOO_LARGE")
                        bytes.write(buffer, 0, n)
                    }
                }
                val parsed = runCatching { Json.parseToJsonElement(bytes.toString(Charsets.UTF_8.name())).jsonObject }.getOrNull()
                if (!response.isSuccessful) throw ApiFailure(response.code,
                    (parsed?.get("error") as? JsonObject)?.string("code") ?: "REQUEST_FAILED")
                return Result(parsed?.get("data") as? JsonObject ?: throw ApiFailure(response.code, "INVALID_RESPONSE"), null, response.code)
            }
        } catch (failure: java.io.IOException) {
            if (control.cancelled) throw UploadCancelled()
            throw failure
        } finally { control.unbind(call) }
    }

    fun discardPrivateDraft(draft: PrivateDraft) {
        require(validMediaId(draft.id))
        val response = authenticatedCall(draft.accountId) { auth ->
            request("DELETE", "/media/drafts/${draft.id}", auth = auth)
        }
        if (response.status != 204) throw ApiFailure(0, "INVALID_RESPONSE")
    }

    /** Keep the original key and exact ticket list for an ambiguous send; do not upload new drafts for a retry. */
    fun sendPrivateMessage(accountId: String, chatId: String, text: String, sendKey: String, drafts: List<PrivateDraft>): ChatMessage {
        require(drafts.size in 1..3 && drafts.distinctBy { it.id }.size == drafts.size)
        require(text.length <= 2000 && sendKey.isNotBlank() && sendKey.length <= 100)
        if (drafts.any { it.accountId != accountId || it.conversationId != chatId }) throw ApiFailure(403, "DRAFT_SCOPE_CHANGED")
        require(drafts.all { validMediaId(it.id) && it.size in 1..mediaLimit })
        val data = authenticated("POST", "/messages", buildJsonObject {
            put("conversationId", pathId(chatId))
            put("content", text)
            put("idempotencyKey", sendKey)
            put("attachments", buildJsonArray { drafts.forEach { draft -> add(buildJsonObject { put("draftId", draft.id) }) } })
        }, accountId)
        val row = data["message"] as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
        val message = row.toChatMessage()
        val returned = message.privateAttachments.groupingBy { Triple(it.filename, it.type, it.size) }.eachCount()
        val expected = drafts.groupingBy { Triple(it.filename, it.type, it.size) }.eachCount()
        if (row.required("conversationId") != chatId || message.senderId != accountId || message.deleted ||
            message.content != text.trim() || returned != expected) throw ApiFailure(0, "INVALID_RESPONSE")
        return message
    }

    fun readPrivateDraft(draft: PrivateDraft): PrivateMediaBytes {
        require(validMediaId(draft.id))
        return readMedia(draft.accountId, "/media/drafts/${draft.id}/content", draft.type, draft.size)
    }

    /** Only accepts a fixed internal attachment ID; never follows a server-supplied host or redirect. */
    fun readPrivateAttachment(accountId: String, attachment: PrivateAttachment): PrivateMediaBytes {
        require(validMediaId(attachment.id))
        return readMedia(accountId, "/media/attachments/${attachment.id}/content", attachment.type, attachment.size)
    }

    private fun readMedia(accountId: String, path: String, type: String, size: Int): PrivateMediaBytes {
        require(size in 1..mediaLimit && type in supportedMimeTypes.values)
        return authenticatedCall(accountId) { auth ->
            val conn = openRequest("GET", path, auth, false, "application/octet-stream")
            try {
                val status = conn.responseCode
                if (status != 200) throw responseFailure(conn, status)
                val mime = conn.contentType?.substringBefore(';')?.trim().orEmpty()
                if (supportedMimeTypes[mime] != type || conn.getHeaderFieldLong("Content-Length", -1L) != size.toLong()) {
                    throw ApiFailure(status, "INVALID_MEDIA_RESPONSE")
                }
                val bytes = conn.inputStream.use { input ->
                    val content = ByteArray(size)
                    var offset = 0
                    while (offset < content.size) {
                        val length = input.read(content, offset, content.size - offset)
                        if (length <= 0) throw ApiFailure(status, "INCOMPLETE_MEDIA")
                        offset += length
                    }
                    if (input.read() != -1) throw ApiFailure(status, "INVALID_MEDIA_RESPONSE")
                    content
                }
                PrivateMediaBytes(mime, bytes)
            } finally {
                conn.disconnect()
            }
        }
    }

    private fun validMediaId(id: String): Boolean = id.matches(Regex("[a-zA-Z0-9_-]{1,64}"))

    private fun JsonObject.mediaSize(): Int {
        val size = (this["size"] as? JsonPrimitive)?.takeUnless { it.isString }?.intOrNull
        if (size == null || size !in 1..mediaLimit) throw ApiFailure(0, "INVALID_MEDIA_RESPONSE")
        return size
    }

    private fun JsonObject.privateAttachments(): List<PrivateAttachment> =
        array("attachments").mapNotNull { item ->
            val row = item as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
            val url = row.required("url")
            // Legacy public media is intentionally not fetched by this private transport.
            if (!url.startsWith("/api/v1/media/attachments/")) return@mapNotNull null
            val id = row.required("id")
            val type = row.required("type")
            if (!validMediaId(id) || url != "/api/v1/media/attachments/$id/content" ||
                type !in supportedMimeTypes.values) throw ApiFailure(0, "INVALID_MEDIA_RESPONSE")
            PrivateAttachment(id, row.required("filename"), type, row.mediaSize())
        }.also { attachments ->
            if (attachments.size > 3 || attachments.distinctBy { it.id }.size != attachments.size) {
                throw ApiFailure(0, "INVALID_MEDIA_RESPONSE")
            }
        }

    private fun messageMutation(
        method: String, messageId: String, suffix: String, payload: JsonObject?, accountId: String,
    ): ChatMessage {
        val result = authenticated(method, "/messages/${pathId(messageId)}$suffix", payload, accountId)
        return result.mutationMessage(messageId)
    }

    private fun JsonObject.mutationMessage(messageId: String): ChatMessage {
        val message = (this["message"] as? JsonObject)?.toChatMessage() ?: throw ApiFailure(0, "INVALID_RESPONSE")
        if (message.id != messageId) throw ApiFailure(0, "INVALID_RESPONSE")
        return message
    }

    private fun JsonObject.toChatMessage(): ChatMessage {
        val deleted = requiredBoolean("isDeleted")
        val edited = requiredBoolean("isEdited")
        val replyToId = this["replyToId"].let {
            if (it == null || it == JsonNull) null
            else (it as? JsonPrimitive)?.takeIf { value -> value.isString }?.content?.takeIf {
                value -> value.matches(Regex("[a-zA-Z0-9_-]{1,128}"))
            } ?: throw ApiFailure(0, "INVALID_RESPONSE")
        }
        val status = string("status")
        if (status != null && status !in setOf("sent", "delivered", "read")) throw ApiFailure(0, "INVALID_RESPONSE")
        val reactions = if (deleted) emptyList() else array("reactions").map {
            val row = it as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
            MessageReaction(row.required("userId"), row.required("emoji"))
        }
        if (reactions.distinct().size != reactions.size) throw ApiFailure(0, "INVALID_RESPONSE")
        val senderId = required("senderId")
        val senderName = this["sender"]?.takeUnless { it == JsonNull }?.let {
            val sender = it as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
            if (sender.required("id") != senderId) throw ApiFailure(0, "INVALID_RESPONSE")
            sender.string("displayName")?.takeIf(String::isNotBlank) ?: sender.required("username")
        }
        val timestamp = this["createdAt"]?.let {
            if ((it as? JsonPrimitive)?.isString != true) throw ApiFailure(0, "INVALID_RESPONSE")
            requiredInstant("createdAt")
        }
        val pinned = !deleted && requiredBoolean("isPinned")
        val pinner = if (!pinned) null else this["pinnedById"]?.takeUnless { it == JsonNull }?.let {
            (it as? JsonPrimitive)?.takeIf { value -> value.isString }?.content?.takeIf {
                id -> id.matches(Regex("[a-zA-Z0-9_-]{1,128}"))
            } ?: throw ApiFailure(0, "INVALID_RESPONSE")
        }
        val forwardedFromId = this["forwardedFromId"]?.takeUnless { it == JsonNull }?.let {
            (it as? JsonPrimitive)?.takeIf { value -> value.isString }?.content?.takeIf {
                id -> id.matches(Regex("[a-zA-Z0-9_-]{1,128}"))
            } ?: throw ApiFailure(0, "INVALID_RESPONSE")
        }
        return ChatMessage(required("id"), senderId, if (deleted) "" else string("content").orEmpty(),
            deleted, replyToId, edited, status, pinned, reactions,
            if (deleted) emptyList() else privateAttachments(), senderName, timestamp, pinner,
            if (deleted) null else forwardedFromId, !deleted && array("attachments").isNotEmpty())
    }

    /** The server copies the exact visible source text. Retry only with the same source, destination and key. */
    fun forwardText(accountId: String, sourceMessageId: String, targetChatId: String, expectedText: String, sendKey: String): ChatMessage {
        require(expectedText.isNotBlank() && expectedText.length <= 2000)
        require(sendKey.matches(Regex("[a-zA-Z0-9_-]{1,100}")))
        val data = authenticated("POST", "/messages/${pathId(sourceMessageId)}/forward", buildJsonObject {
            put("conversationId", pathId(targetChatId))
            put("expectedContent", expectedText)
            put("idempotencyKey", sendKey)
        }, accountId)
        val row = data["message"] as? JsonObject ?: throw ApiFailure(0, "INVALID_RESPONSE")
        val message = row.toChatMessage()
        if (row.required("conversationId") != targetChatId || message.senderId != accountId || message.deleted ||
            message.forwardedFromId != sourceMessageId || message.content != expectedText || message.hasAnyAttachments)
            throw ApiFailure(0, "FORWARD_UNCONFIRMED")
        return message
    }

    private fun postText(chatId: String, text: String, sendKey: String, expectedAccountId: String?, replyToId: String? = null): String {
        require(text.isNotBlank() && text.length <= 2000)
        require(sendKey.isNotBlank() && sendKey.length <= 100)
        return authenticated("POST", "/messages", buildJsonObject {
            put("conversationId", pathId(chatId))
            put("content", text)
            put("idempotencyKey", sendKey)
            if (replyToId != null) put("replyTo", replyToId)
        }, expectedAccountId).getValue("message").jsonObject.required("id")
    }

    private fun authenticated(
        method: String, path: String, payload: JsonObject? = null, expectedAccountId: String? = null,
    ): JsonObject = authenticatedCall(expectedAccountId) { current ->
        request(method, path, payload, current).data
    }

    private fun <T> authenticatedCall(expectedAccountId: String?, call: (Session) -> T): T {
        val current = session ?: throw ApiFailure(401, "SIGN_IN_REQUIRED")
        if (expectedAccountId != null && current.accountId != expectedAccountId) {
            throw ApiFailure(401, "SESSION_CHANGED")
        }
        val response = try {
            call(current)
        } catch (issue: ApiFailure) {
            if (issue.status != 401 || current.refreshCookie == null) throw issue
            val updated = refresh(current)
            try { call(updated) } catch (failure: ApiFailure) {
                if (vault != null && failure.status == 401) clearIfCurrent(updated.generation)
                throw failure
            }
        }
        if (session?.generation != current.generation) throw ApiFailure(401, "SESSION_CHANGED")
        return response
    }

    @Synchronized
    private fun clearIfCurrent(generation: UUID) {
        if (session?.generation == generation) clearLocalSession()
    }

    @Synchronized
    private fun refresh(previous: Session): Session {
        val latest = session ?: throw ApiFailure(401, "SIGN_IN_REQUIRED")
        if (latest.generation != previous.generation) throw ApiFailure(401, "SESSION_CHANGED")
        if (latest !== previous) return latest
        if (vault != null) {
            val updated = rotateWithVault(previous)
            session = updated
            return updated
        }
        val result = try {
            request("POST", "/auth/refresh", auth = previous, sendCookie = true)
        } catch (issue: ApiFailure) {
            if (issue.status == 401 || issue.status == 403) {
                clearLocalSession()
            }
            throw issue
        }
        val updated = Session(previous.accountId, result.data.required("accessToken"), result.refreshCookie ?: previous.refreshCookie, previous.generation)
        session = updated
        return updated
    }

    private data class Result(val data: JsonObject, val refreshCookie: String?, val status: Int)

    private data class Multipart(val filename: String, val mime: String, val bytes: ByteArray)

    private fun openRequest(method: String, path: String, auth: Session?, sendCookie: Boolean, accept: String): HttpURLConnection {
        val url = URL(origin.scheme, origin.host, origin.port, "/api/v1$path")
        val conn = url.openConnection() as HttpURLConnection
        conn.connectTimeout = 8_000
        conn.readTimeout = 12_000
        conn.instanceFollowRedirects = false
        conn.requestMethod = method
        conn.setRequestProperty("Accept", accept)
        conn.setRequestProperty("X-Request-ID", UUID.randomUUID().toString())
        if (sendCookie) auth?.refreshCookie?.let { conn.setRequestProperty("Cookie", it) }
        else auth?.let { conn.setRequestProperty("Authorization", "Bearer ${it.accessToken}") }
        return conn
    }

    private fun responseFailure(conn: HttpURLConnection, status: Int): ApiFailure {
        val content = conn.errorStream?.use { input ->
            val bytes = ByteArrayOutputStream()
            val buffer = ByteArray(4096)
            while (true) {
                val length = input.read(buffer)
                if (length < 0) break
                if (bytes.size() + length > 64 * 1024) break
                bytes.write(buffer, 0, length)
            }
            bytes.toByteArray().toString(Charsets.UTF_8)
        }.orEmpty()
        val body = runCatching { Json.parseToJsonElement(content).jsonObject }.getOrNull()
        return ApiFailure(status, (body?.get("error") as? JsonObject)?.string("code") ?: "REQUEST_FAILED")
    }

    private fun request(
        method: String, path: String, payload: JsonObject? = null, auth: Session? = null,
        sendCookie: Boolean = false, multipart: Multipart? = null,
    ): Result {
        require(payload == null || multipart == null)
        val conn = openRequest(method, path, auth, sendCookie, "application/json")
        try {
            if (multipart != null) {
                val boundary = "Virexo-${UUID.randomUUID()}"
                val head = ("--$boundary\r\nContent-Disposition: form-data; name=\"file\"; filename=\"${multipart.filename}\"\r\n" +
                    "Content-Type: ${multipart.mime}\r\n\r\n").toByteArray(Charsets.US_ASCII)
                val tail = "\r\n--$boundary--\r\n".toByteArray(Charsets.US_ASCII)
                conn.doOutput = true
                conn.setRequestProperty("Content-Type", "multipart/form-data; boundary=$boundary")
                conn.setFixedLengthStreamingMode(head.size + multipart.bytes.size + tail.size)
                conn.outputStream.use { output ->
                    output.write(head)
                    output.write(multipart.bytes)
                    output.write(tail)
                }
            } else if (payload != null) {
                conn.doOutput = true
                conn.setRequestProperty("Content-Type", "application/json")
                conn.outputStream.use { it.write(payload.toString().toByteArray(Charsets.UTF_8)) }
            }
            val status = conn.responseCode
            val success = status in 200..299
            val stream = if (success) conn.inputStream else conn.errorStream
            val content = stream?.use { input ->
                val bytes = ByteArrayOutputStream()
                val buffer = ByteArray(8192)
                while (true) {
                    val length = input.read(buffer)
                    if (length < 0) break
                    if (bytes.size() + length > 2 * 1024 * 1024) throw ApiFailure(status, "RESPONSE_TOO_LARGE")
                    bytes.write(buffer, 0, length)
                }
                bytes.toByteArray().toString(Charsets.UTF_8)
            }.orEmpty()
            val body = runCatching { Json.parseToJsonElement(content).jsonObject }.getOrNull()
            if (!success) throw ApiFailure(status, (body?.get("error") as? JsonObject)?.string("code") ?: "REQUEST_FAILED")
            val data = if (status == 204) JsonObject(emptyMap()) else
                (body?.get("data") as? JsonObject ?: throw ApiFailure(status, "INVALID_RESPONSE"))
            val cookie = conn.headerFields.entries.firstOrNull { it.key.equals("Set-Cookie", ignoreCase = true) }
                ?.value?.map { it.substringBefore(';') }?.firstOrNull { it.startsWith("refreshToken=") && it.length > 13 }
            return Result(data, cookie, status)
        } finally {
            conn.disconnect()
        }
    }

    private fun pathId(value: String): String = value.also { require(it.matches(Regex("[a-zA-Z0-9_-]{1,128}"))) }
    private fun JsonObject.string(key: String): String? = (this[key] as? JsonPrimitive)?.contentOrNull
    private fun JsonObject.required(key: String): String = string(key) ?: throw ApiFailure(0, "INVALID_RESPONSE")
    private fun JsonObject.requiredBoolean(key: String): Boolean =
        (this[key] as? JsonPrimitive)?.takeUnless { it.isString }?.booleanOrNull ?: throw ApiFailure(0, "INVALID_RESPONSE")
    private fun JsonObject.requiredInstant(key: String): Instant = try {
        Instant.parse(required(key))
    } catch (_: DateTimeParseException) {
        throw ApiFailure(0, "INVALID_RESPONSE")
    }
    private fun JsonObject.array(key: String): JsonArray = this[key] as? JsonArray ?: throw ApiFailure(0, "INVALID_RESPONSE")
}
