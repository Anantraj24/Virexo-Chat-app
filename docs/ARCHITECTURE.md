# Virexo architecture

Virexo is an npm-workspaces monorepo. `apps/web` is a responsive React/Vite client, `apps/api` is an Express and Socket.IO server, and `packages/shared` holds wire schemas and event names. Prisma and PostgreSQL are the source of truth for accounts, conversations and messages. The default local flow uses a single API server. The optional Redis adapter is separate from the optional shared HTTP rate-limit store.

## Identity and sessions

Password sign-in gives the web client an in-memory access token and a path-scoped, HttpOnly refresh cookie. The production cookie is Secure and SameSite=None for the currently supported cross-origin setup; the local cookie uses SameSite=Lax. Allowed web origins are explicit through `CLIENT_URL`. Refresh token hashes are stored as session records, not in the user row. Rotation retains the original expiry; a reused token revokes its family. Authenticated session-management routes can revoke other sessions or all sessions. The socket server ties new connections to the session and enforces revocation.

Two alternative methods are off by default. Email code uses a short-lived challenge and verified email delivery when enabled. Google verifies a provider token and a one-use browser-bound challenge; it does not match an existing Virexo account by email alone. Linking requires an authenticated session and the current Virexo password. Both methods use the existing session machinery. A provider failure does not make password sign-in succeed or bypass verification.

## Messages, sync and offline data

- Send writes a message and its audit record in PostgreSQL before the result is acknowledged. A client send key is scoped to the sender and conversation, so retry does not create a second message. `message:new` is a realtime notification, not the only source of history.
- The web client reconciles events against scoped history, with stable timestamp/ID pagination and protection against late responses overwriting edits and deletions. Acknowledged send, delivery and read are separate states. Presence and receipt visibility are enforced by the server.
- Direct-chat presence uses an authenticated membership-scoped, no-store snapshot. With Redis fanout enabled, per-device leases renew every 12 seconds and expire after 36 seconds. Redis-clock timestamps retain the latest confirmed heartbeat/disconnect and completed offline period for up to 30 days. Closing one device cannot mark another live device offline. If a process dies before notifying Redis, the last confirmed heartbeat is approximate; expiry or Redis data loss may remove history. Neither an outage nor unknown state invents a timestamp. Online and last-seen privacy switches are independent. Search/public profiles never pretend a stale database flag is distributed presence; message/notification actor objects do not contain it. The web chat header refreshes approximately every 15 seconds and only labels explicit online snapshots Online.
- The IndexedDB text outbox is account-scoped and keeps the original send keys on replay. At sign-out the user can keep or discard that account's unsent text in this browser. Optional versioned drafts sync between devices and reject stale writes.
- An optional anonymous cold-start shell caches only static app assets. An independently opt-in, bounded text cache can show recent saved text in an already authenticated session when a room request is temporarily unavailable. It holds no credentials or attachments, is scoped by account and room, expires after 12 hours, and is cleared on explicit sign-out or verified access denial. The browser's local encryption is not end-to-end encryption and does not protect against a compromised device or same-origin code.

## Private attachments

The private upload route checks room membership, allowed bytes, file size, and sender ownership. The server creates an expiring, unpublished draft, claims it when the message is committed, and authorizes room access again at download. In development and test it can store the bytes in disposable PostgreSQL. The optional real Cloudinary integration proxies authorized delivery instead of exposing a permanent public URL. Old public URLs are not automatically made private.

The shared-files view pages only committed private attachments. It excludes abandoned drafts and deleted messages. Preview is limited to supported images, video and audio; supported PDFs download. Cancellation after server receipt can leave an unpublished draft for expiry cleanup, never a published attachment.

## Deployment and confidence

The current checkout is a partially verified implementation, not a production attestation. Use [TESTING_GUIDE.md](../TESTING_GUIDE.md) for setup, [FINAL_VERIFICATION.md](../FINAL_VERIFICATION.md) for evidence, and [MANUAL_TASKS.md](../MANUAL_TASKS.md) for provider staging. Do not assume that legacy hosting descriptions or local success imply a healthy live deploy.

### Direct-chat admission and concurrent privacy saves

New direct-chat requests lock the two user rows in deterministic order using PostgreSQL `FOR NO KEY UPDATE`; this also orders new setup against the recipient's privacy changes. An existing direct pair is returned only if its stored type and two members match the caller/recipient. A new request checks the recipient's active account and the current privacy setting. Shared-channel admission requires membership in the same community and joined channel for both people and excludes community bans; the membership rows are read under key-share locks. The persisted `friends` setting retains its old wire value but is labeled shared community channels in the UI, since no friendship model exists. The `none` preference prevents new incoming conversations and does not remove already-authorized ones. Partial privacy updates merge under the user row lock rather than overwrite another concurrent partial change. These are admission rules, not an individual block feature or a guarantee of a live production deployment.
