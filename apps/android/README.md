# Virexo Android transport

This guide covers the native-compatible Kotlin/JVM transport. The separate opt-in `:app` module is a native Compose/Room client; see [Android setup](../../docs/ANDROID_SETUP.md) for its build and device status. It speaks the existing Virexo API for password and email-code sign-in, auth capability discovery, session refresh/logout and device-session management, inbox, recent messages, idempotent text sends/replies, edit/delete, read receipts, reactions, pinning and private saved messages. The application should invoke the blocking transport on a background dispatcher. A login generation prevents an old refresh or response from being reused across accounts. The default transport holds credentials only in memory. It now supports an optional trusted session vault contract and server-checked restoration; the Android app integrates the Keystore-backed adapter, compiled and linted but not device-verified.

Run the synthetic loopback tests from this directory:

```sh
./gradlew :transport:test
```

Windows: `gradlew.bat :transport:test`. These tests do not require Android SDK, a backend login, or a real account. The wrapper pins Gradle 8.13 and its distribution checksum. Use JDK 17 or 21 and approved Maven/Gradle network access. Set the normal JVM proxy arguments for restricted networks; do not disable certificate verification.

The eventual Android app must provide an explicit verified HTTPS origin for real accounts. Local HTTP is permitted only for an explicit debug loopback/emulator host. The transport never follows HTTP redirects. A retry must reuse the original message key. The SDK-free checks do not exercise the native Compose UI, persisted device outbox, Socket.IO consumption or actual FCM delivery.

## Linked devices and authentication

`authMethods()` returns the published email-code and Google capability flags, not provider credentials. `loginSessions()` validates the bounded list of device-session IDs and timestamps; its `current` flag is determined by the authenticated bearer session rather than a refresh cookie. `revokeLoginSession(id)` terminates a selected device and reports whether it was the current login. It clears this transport's in-memory credentials only after the server acknowledges current-session revocation. `logoutAll()` requests revocation of all the signed-in account's sessions and clears local credentials after acknowledgement. Session management does not send the raw refresh cookie; that cookie is still used only for refresh and ordinary logout.

The disposable backend verifier includes two independent live Socket.IO sessions and checks actual remote-device disconnection, continued access for the other account, all-device sign-out and self-revocation. The unit fixture also checks malformed session responses and that raw refresh cookies are not included in device-session requests. Compose settings screens, Keystore, process restoration and native app behavior remain separate and are not implied by Kotlin/JVM success.

### Email-code sign-in

After checking `authMethods().emailCode`, call `requestEmailCode(email)` to obtain a locally scoped attempt; a successful acknowledgement does not mean delivery occurred. Pass the returned attempt and the six-digit code entered by the user to `verifyEmailCode(attempt, code)`. A new request, password login, cancellation or sign-out invalidates the previous attempt. Wrong-code and replay errors do not replace an existing account; successful verification installs a new account generation and its own in-memory session. Call `cancelEmailCode()` when leaving that sign-in flow. The eventual Android UI must handle appropriate cooldown and errors and use explicit sign-out before switching accounts.

`npm run verify:android-transport` uses a guarded synthetic mailbox that intercepts the real provider HTTP adapter, accepts only generated `example.test` addresses and refuses non-loopback external fetch. It stores only the synthetic code in a temporary private test directory and deletes it afterward. That fixture cannot be enabled through an API route or production setting. Live email delivery, native screens and Android credential persistence are separate release gates.

## Reading older messages

`messagePage(chatId)` returns the same oldest-first page as `recentMessages(chatId)`, plus an optional paired timestamp/message-ID cursor. Pass that entire cursor to `messagePage(chatId, olderThan = cursor)` to fetch the next older page. Keep message IDs as stable keys when combining pages. This is a transport API only; it does not add a “load older” button to the unreleased Compose app.

## Durable outbox adapter contract

The JVM module contains the replay policy, **not an Android database**. The Room adapter stores each pending text/reply once using `PendingText.create`, partitions by account, returns the oldest unresolved rows (including delayed retries), and updates/deletes rows with an atomic compare-and-set against the expected record. An explicit sign-out must never send the previous account's rows under a different account. Do not log message content or persist credentials here.

Use one WorkManager job per signed-in account, with a connected-network constraint. Invoke `TextOutbox(store, api::sendQueuedText).drain(accountId)` off the main thread. On recovery, retry the stored key rather than constructing a new draft. Retryable errors back off (1–60 seconds) and eventually require explicit review; authorization expiry stops a drain, and terminal rejection is not retried silently. Use transport acknowledgement, not time spent queued, as evidence that the server stored a message. In one drain, a deferred message holds later entries for its room while other rooms may progress.

The opt-in app implements a Room foreground outbox with nullable reply parent (additive v1→v2 migration), account-specific review, manual retry using the same key and explicit local deletion. The migration and Room instrumentation APK compiled but was not executed. Credential encryption, WorkManager, notification triggers, process restart and device testing are separate milestones.

## Message interactions

The SDK-free transport now provides `sendReply(accountId, chatId, parentId, text, sendKey)`, `editText(accountId, messageId, text)`, `deleteForEveryone(accountId, messageId)` and `markRead(accountId, chatId)`. Keep a reply's original parent ID and send key together; do not generate another key on a network retry. The account ID must be the composing account. These new mutation methods reject a stale account before making the request.

History includes a reply reference, edit/deletion flags and the server-filtered delivery/read status. A deleted response exposes blank content to the Kotlin client. Deleting for everyone is subject to the server's two-minute window and permissions. Mark read acknowledges the conversation's current read cursor, not a locally selected individual message. Refresh history after ambiguous edit/delete failures; do not manufacture acknowledgements. Existing outbox persistence covers plain text only. Native UI, local reply queue persistence and realtime socket consumption are still pending.

## Reactions, pins and private saved messages

Use `toggleReaction(accountId, messageId, emoji)` for an explicit toggle and `removeReaction(accountId, messageId, emoji)` to remove an existing reaction. A toggle is not an idempotent write, so refresh history following any ambiguous failure instead of automatically toggling again. The current server restricts reactions to at most two UTF-16 code units; do not silently truncate unsupported emoji. `setPinned(accountId, messageId, pinned)` uses the existing pin/unpin routes and respects server permissions.

Bookmarks are account-private and available only when the API enables `SAVED_MESSAGES_ENABLED`. `saveMessage` returns the server's saved timestamp, `removeSavedMessage` removes only the signed-in account's bookmark, and `savedPage` carries a saved-time/message-ID cursor distinct from the chat-history cursor. Treat 404 feature-disabled or inaccessible responses honestly. Reload private bookmarks after deletes or membership changes; don't keep stale content visible after an access failure. Transport calls and response parsing are tested against the actual local API, not an Android screen or a persistent device cache.

## Scoped search

`searchMessages(accountId, query, chatId, olderThan, limit)` returns a typed newest-first page of visible, non-deleted messages and a paired timestamp/ID boundary from the updated API. Keep the same account, query and conversation scope across pages. This additive API change retains the legacy timestamp-only parameter, which can skip equal-timestamp rows; new clients must send both returned cursor values. Use the updated backend before relying on the paired boundary. `searchUsers` exposes only the public identity fields needed for discovery; `searchConversations` searches membership-scoped conversation names/descriptions. The transport does not retain search results. A native screen must clear stale results after an account change or loss of access.

## Direct chat initiation

`openDirect(accountId, recipientId)` returns the existing authorized pair or a newly created conversation, with the recipient label and an explicit existing flag. The server serializes reciprocal creation requests and checks the recipient's new-chat preference. The legacy `friends` value means shared community channels (both users must belong to the same community and joined channel, with neither banned); no friendship relation exists. `none` blocks new incoming chats, not existing conversations or outgoing requests. A `DIRECT_MESSAGE_RESTRICTED` response must be shown as a permission denial, not a connection failure. Actual Android screens, local storage and individual blocking remain unverified.

## Private attachment transport

Use the opt-in private API rather than legacy public upload. `uploadPrivateDraft(accountId, chatId, filename, mimeType, bytes)` accepts one file of up to 10 MiB with a safe printable ASCII basename (native picker must normalize unsupported filenames explicitly). The server validates the file signature and returns a room-bound, owner-bound expiring draft. `readPrivateDraft` is the authenticated owner preview; `discardPrivateDraft` deletes an unclaimed ticket after server acknowledgement. For `sendPrivateMessage`, retain the exact draft list and original stable key on an ambiguous send. Do not blindly repeat the initial upload: a lost upload response can leave an unclaimed ticket until expiry/pruning. The server enforces at most three distinct tickets per message.

History exposes only internal private attachment IDs for authenticated downloads; legacy public URLs are deliberately not downloaded by this module. `readPrivateAttachment(accountId, attachment)` constructs a fixed same-origin route, never follows redirects, validates the supported media category and declared byte length, and returns at most 10 MiB. Refresh after an expired access token is scoped to the same login. A caller must discard content after account switch or access revocation; no persistent media cache is provided. The transfer is a bounded in-memory blocking operation, not an Android picker, streaming player, upload progress UI, in-flight cancellation or offline attachment outbox. Do not claim those features or actual Cloudinary delivery based on JVM tests.

## Group management

`createGroup`, `groupDetails`, `addGroupMembers`, `assignGroupRole`, `removeGroupMember`, `transferGroupOwnership` and `leaveGroup` take the current account ID and return server-validated group/member state or a confirmed acknowledgement. The role resource supports both existing PATCH and an additive PUT route for clients using the JVM HTTP transport. Group creation is not idempotent; refresh the inbox before repeating an ambiguous create, rather than blindly creating another group. Repeat role replacement is a no-op when the member already has the requested role. For a removed or departed member, clear the room and re-fetch the inbox. The server serializes ordinary group ownership/leave/membership writes with invitation acceptance; a group owner is promoted deterministically on ordinary owner leave, or must transfer first in a community channel. Direct conversations cannot be left through a group endpoint. This is not a native group UI or complete community transport; actual device synchronization remains unverified.

## Communities and channels

The opt-in community routes are exposed as account-bound `communities`, `communityDetails`, `createCommunity`, `joinPublicCommunity`, `communityChannels`, `createCommunityChannel`, `joinCommunityChannel`, `communityInvites`, `issueCommunityInvite`, `revokeCommunityInvite`, `acceptCommunityInvite`, `communityMembers`, `banCommunityMember` and `unbanCommunityMember`. Use returned cursors unchanged and replace account-private lists on a new login. A private community requires its own exact-account invitation; joining a community does not automatically enroll the client in a channel. A ban removes channel memberships, and unbanning does not restore them. The server enforces owner roles and announcement restrictions. Treat unavailable/disabled 404 as a real error, not a successful empty directory.

Issuance returns an opaque code object, not a data class that includes the code in generated text output. Keep codes out of logs, storage and automatic forwarding; the invitation list contains metadata only. New community/channel creation and invitation issuance must not be automatically repeated after ambiguous network errors; refresh server state or explicitly rotate an invitation instead. This is verified JVM transport without native screens, push, offline cache, or physical-device evidence.

## Optional protected session recovery

Supply a trusted `SessionVault` implementation only when its backing store performs authenticated encryption and durable atomic replacement/clearing. Never serialize `VaultSession` into logs, UI state, plaintext files or normal preferences. Use one transport instance per vault; a second instance is only safe after the first has stopped accessing it (for example, process recreation). The app uses one process-scoped transport and Keystore-backed vault, with a server-verified startup/retry or explicit local forget. No credentials or account content are shown before a confirmed matching identity.

`restoreSession()` starts with no active identity; it checks the exact origin, validates bounded credential headers, and requests `/auth/me`. Only a server-confirmed matching account becomes active. A pre-rotation transient service/network failure leaves the protected record locked for retry; no offline identity or cached content is exposed. A 401 allows one rotating refresh except an account mismatch. The old stored refresh record is durably cleared before sending a rotation, and the replacement cookie must be present and different. An ambiguous refresh outcome requires new sign-in rather than replay of the old cookie. Confirmed current-session revocation, logout-all and local sign-out clear the vault. Explicit `forgetSession()` clears locally and does not claim remote revocation.

Storage failure fails closed; a data-protection error is not a successful sign-out or restore. The app offers a locked retry/forget path. `resumeSession()` also revalidates the same-process active account during activity recreation. Local transport tests use memory-only test doubles, not actual Android Keystore. The Android adapter compiles and uses AES-256/GCM, generated non-exportable Android KeyStore keys, bounded authenticated decryption, a no-backup private AtomicFile and durable ciphertext readback/key removal. Instrumentation APK compiled; actual storage encryption, tamper rejection, app lifecycle, Room/cache isolation and physical device testing remain separate.
