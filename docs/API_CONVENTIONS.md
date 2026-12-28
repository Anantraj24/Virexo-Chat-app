# Virexo API & Socket.IO Conventions

## 1. REST API Conventions

### 1.1 Base URL & Versioning
All API endpoints are prefixed with the current version namespace:
`https://<api-domain>/api/v1`

### 1.2 Standard Response Envelope

#### Success Response
```json
{
  "success": true,
  "data": {},
  "error": null,
  "timestamp": "2026-12-28T08:00:00.000Z"
}
```

#### Error Response
```json
{
  "success": false,
  "data": null,
  "error": {
    "code": "INVALID_INPUT",
    "message": "Validation failed for request parameters",
    "details": [
      {
        "field": "email",
        "message": "Must be a valid email address"
      }
    ]
  }
}
```

### 1.3 Rate Limiting Standards (`express-rate-limit`)

| Endpoint Group | Window | Max Requests | Action on Exceed |
| :--- | :--- | :--- | :--- |
| `/auth/login`, `/auth/signup` | 15 minutes | 10 requests | HTTP 429 Too Many Requests |
| Message creation and media upload | 15 minutes | 10 requests (shared auth limiter) | HTTP 429 |
| `/search/*` | 1 minute | 30 requests | HTTP 429 |
| General API limiter | 5 minutes | 300 requests | HTTP 429 |

The figures above are production defaults. With no REDIS_URL, HTTP counters remain process-local. With REDIS_URL configured, API instances connected to the same Redis database share the counters, and guarded routes return 503 rather than proceeding if the store is unavailable. Socket.IO delivery has a separate optional setting, `SOCKET_REDIS_URL`. Redis events are best effort: clients reconnect and reconcile message history over HTTP. Direct-chat presence is exposed through a separate membership-scoped endpoint.

---

## 2. REST Endpoint Inventory

### 2.1 Authentication (`/auth`)
- `POST /auth/signup` - Register a new user account.
- `POST /auth/login` - Authenticate user, issue access token & HttpOnly refresh cookie.
- `POST /auth/refresh` - Rotate refresh token & issue new in-memory access token.
- `POST /auth/logout` - Clear refresh cookie & revoke active refresh token hash.
- `GET /auth/me` - Fetch authenticated user profile data.

### 2.2 Users & Profiles (`/users`)
- `GET /users/profile` - Get current user profile.
- `PATCH /users/profile` - Update profile bio, status, or display settings.
- `PATCH /users/privacy` and `PATCH /users/notifications` - Update preference groups.
- `GET /users/search?q=query` - Search users by username (Rate-limited: 30/min).

### 2.3 Conversations & Channels (`/conversations`)
- `GET /conversations` - List conversations for current user.
- `POST /conversations/direct` and `POST /conversations/group` - Create or open a DM, or create a group.
- `GET /conversations/:id` - Fetch conversation details & member list.
- `POST /conversations/:id/members` - Add member to channel (Admin only).
- `DELETE /conversations/:id/members/:userId` - Remove/kick member (Admin only).

### 2.4 Messages
- `GET /messages/conversation/:conversationId?cursor=<ISO timestamp>&limit=50` - Read history for a conversation you belong to. Limits are 1–100. Use `data.pagination.nextCursor` and `hasNextPage`.
- `POST /messages` - Persist a message. Omit optional ID fields when absent rather than sending null.
- `PUT /messages/:id` - Edit text. Only the message author can edit.
- `DELETE /messages/:id` and `DELETE /messages/:id/everyone` - Separate deletion actions.

Example body for a plain send:

```json
{"conversationId":"synthetic-conversation","content":"Hello","idempotencyKey":"synthetic-client-message-01"}
```

A new message returns HTTP 201 with `data.message`. That status acknowledges persistence, not that the recipient saw it. An identical retry may return HTTP 200 and `data.isExisting`; the current global key and timestamp-only pagination are not a final offline sync contract.

### 2.5 Media uploads
- `POST /media/upload` - Upload the multipart field `file` with bearer authentication. Private object access, validated media formats and cleanup remain separate work.

---

## 3. Socket.IO Protocol Specifications

### 3.1 Connection & Handshake
Clients connect to Socket.IO using authentication headers:
```javascript
const socket = io(API_URL, {
  auth: {
    token: accessToken // In-memory JWT
  },
  transports: ['websocket']
});
```

### 3.2 Event Inventory & Schemas

#### Client -> Server Events
- `conversation:join` - `{ conversationId: string }`
- `conversation:leave` - `{ conversationId: string }`
- `message:send` - `{ conversationId: string, content?: string, attachments?: Array }`
- `typing:start` - `{ conversationId: string }`
- `typing:stop` - `{ conversationId: string }`
- `message:read` - `{ conversationId: string, messageId: string }`
- `auth:reauthenticate` - `{ token: string }`

#### Server -> Client Events
- `message:created` - `{ message: IMessage }`
- `message:updated` - `{ message: IMessage }`
- `message:deleted` - `{ messageId: string, conversationId: string }`
- `typing:update` - `{ conversationId: string, userId: string, isTyping: boolean }`
- `presence:changed` - `{ userId: string, status: 'online' | 'offline' | 'away' }`
- `message:acknowledged` - `{ messageId: string, userId: string, readAt: Date }`

---

## 4. Message Pagination Strategy

Virexo uses **Cursor-Based Pagination** anchored to the `id` of messages (cuid string format).

- **Request**: `GET /api/v1/conversations/123/messages?before=clkq7j8k90000y8q9c4i6v0j1&limit=30`
- **Database Query (Prisma)**:
  ```javascript
  prisma.message.findMany({
    where: { conversationId },
    take: limit,
    skip: beforeId ? 1 : 0,
    cursor: beforeId ? { id: beforeId } : undefined,
    orderBy: { createdAt: 'desc' }
  });
  ```
- **Rationale**: Prevents missing or duplicate messages when new real-time messages are inserted into the conversation while the user scrolls historical logs.

## V1 socket input boundaries

Reusable examples: [socket-v1.examples.json](../packages/shared/contracts/socket-v1.examples.json). The file is plain JSON so non-JavaScript client tests can load the same examples. The wire event names and successful acknowledgement shapes are unchanged. Optional rejection codes are additive.

- `conversation:join` and `conversation:leave` accept `{ "conversationId": "chat_01" }` or the legacy bare ID string. The server verifies membership before joining. An unauthorized or unknown room returns one `NOT_A_MEMBER` acknowledgement and is not joined.
- Typing and read events accept objects with a string `conversationId`. Typing is accepted only in joined rooms; its timer is cleaned up when leaving or disconnecting. A malformed typing or receipt event is ignored without mutating chat state.
- `message:delivered` also accepts an optional string `messageId`. If present, it must identify an existing, nondeleted message in that conversation. Omitting it retains the legacy conversation-level receipt.
- IDs contain 1–128 ASCII letters, digits, underscores or hyphens. `sync:receipts` retains an acknowledgement-only request: a read failure now reports `CHAT_UNAVAILABLE` instead of returning fabricated empty history. These versioned examples cover incoming realtime events only; Android and broader REST contracts are not implied.

## Direct-chat presence snapshot

`GET /api/v1/conversations/:id/presence` requires membership in a direct conversation. It returns `data.status` as `online`, `offline`, or `null`. Null means the peer has hidden their status or Redis presence is unavailable; it is not an offline signal. The response is private and not cacheable. The web app polls only the active chat. Single-instance last-seen is returned only when allowed; fanout mode omits it pending a distributed last-seen policy.

## Shared V1 REST errors

The stable fixtures are [rest-v1.errors.json](../packages/shared/contracts/rest-v1.errors.json). Handled route, parser, upload and rate-limit failures carry `success: false`, `data: null`, `error.code`, `error.message`, `timestamp` and `requestId`. Use the code and HTTP status rather than matching wording. Known validation failures may include `error.details`; unexpected internal errors do not reveal upstream exception text. Readiness checks retain their existing dependency-specific fields.

Each response has an `X-Request-ID` header. A supplied ID is preserved only when it is 1–64 characters using ASCII letters, numbers, dots, underscores or hyphens. Otherwise the server generates a new ID. HTTP logs carry operational metadata, not URLs, query strings, raw request bodies, exception messages or stack traces. This redaction covers the HTTP logging path only; it is not a claim about every provider’s logs.

## Password refresh session behavior

Login retains its existing one- or seven-day refresh lifetime, depending on Remember me. Rotation uses the earlier of the signed expiry and the stored expiry. It cannot restart that window. The cookie is replaced with the remaining lifetime after the database transaction commits.

For a given account, password session creation, rotation, logout and password reset serialize via the account row. A request reusing a revoked cookie invalidates that refresh family only. A simultaneous refresh using the same cookie is deliberately treated as reuse after the first succeeds, so that device may be asked to sign in again; a different refresh family is unaffected. A signed previous cookie can still log out its own family.

New access tokens also carry their refresh-session family ID. Older tokens from before this change keep the original compatibility behavior.

### Login-session controls

- `GET /api/v1/auth/sessions` requires an access token and lists only unexpired refresh sessions for the authenticated account. Each entry contains `id`, `rotatedAt`, `expiresAt`, and `current`. The current flag requires that the request carry its live refresh cookie. No token, token hash, IP address, device fingerprint, or user agent is returned.
- `DELETE /api/v1/auth/sessions/:id` revokes the specified account-owned refresh family. A missing or other-account ID returns 404; an invalid ID returns 400. The response is private and not cacheable. Revoking the current family clears the current cookie when present.
- The web Settings panel under Privacy & Security provides the list and individual revoke action. Revoking blocks further refresh for the selected session and denies its session-bound HTTP credentials and socket handshakes. The API also signals active session-bound sockets to disconnect without targeting other families. No browser or device name is inferred.

### Session-bound access transition

New password sign-ins, signups and refreshes issue session-bound access credentials. Protected requests, socket handshakes and inbound events for those sockets check for an unexpired refresh family owned by the signed account. Individual revoke and logout target that family. Logout-all and password reset signal all session-bound sockets for the signed account.

The active disconnect uses the existing Socket.IO adapter and is best effort during transport failure; the server still rejects later HTTP requests and socket handshakes for the revoked family. Pre-upgrade access credentials without a family remain accepted until their existing JWT expiration, and previously connected, unbound sockets are not included in targeted disconnection. This checkpoint does not add a global expiration timer for idle sockets or provision Google/OTP providers.

### Optional email-code sign-in

- `GET /api/v1/auth/methods` returns `{ "emailCode": false }` in the normal data envelope unless the provider is configured and enabled. The response is not cached and exposes no provider details.
- `POST /api/v1/auth/email-code/request` takes `{ "email": "account@example.test" }` and returns the same 202 acknowledgement whether the address is eligible, unknown, unverified, or in the resend cooldown. That response does not guarantee delivery. Codes are sent only for existing active, verified accounts.
- `POST /api/v1/auth/email-code/verify` takes `{ "email": "account@example.test", "code": "012345" }`. Use a six-character string to preserve leading zeros. On success it sets the HttpOnly refresh cookie and returns a session-bound access token. Invalid, expired, used, or locked codes return the same 401 `INVALID_EMAIL_CODE`.
- A code expires in 10 minutes. A verified account gets at most one new code per minute, and each code permits five failed checks. Both routes also use the existing authentication rate limit. Codes are stored only as keyed digests. A newer challenge supersedes the previous one, and a changed password invalidates an outstanding code.
- The feature is off by default. Without explicit enablement, a separate secret and capable email-provider configuration, both routes return 503 `EMAIL_LOGIN_UNAVAILABLE`. Password login stays available. Web renders the option only after a positive capability response.

### Retrying a message send

Keep the same `idempotencyKey` and original request body on a retry. With the scoped index installed, the identity is `(conversationId, senderId, idempotencyKey)`. The first committed write returns HTTP 201. A retry returns HTTP 200 with the same stored message ID and `isExisting: true`, without another receipt, audit row, or realtime publication. New requests that omit a key remain compatible but are not deduplicated. A persisted send does not imply recipient delivery.

### Paginating message history

Continue older history with `cursor=pagination.nextCursor` and `cursorId=pagination.nextCursorId`. Pages use descending creation time and descending message ID for the query, then return messages oldest to newest within a page. The continuation is a value boundary, so it still works if the boundary row is later removed. Legacy clients may send only the timestamp; that compatibility path can skip rows with the same timestamp. A cursor ID without a timestamp returns HTTP 400.

### Shared receipt visibility

`PATCH /api/v1/users/privacy` accepts `readReceipts: "everyone"` or `"nobody"`. The private setting suppresses delivery and read events to other participants and returns null shared cursors in history, conversations, and sync. The account still retains its own delivery/read state and unread counts. This setting cannot retract timestamps a client already received. Public message payloads no longer include the internal `readBy` rows; clients should use the filtered cursors and public status.

### Local private upload drafts (development and test only)

When `PRIVATE_MEDIA_LOCAL_ENABLED=true` on a development or test API, `POST /api/v1/media/conversations/:conversationId/drafts` accepts a single multipart `file` from a current conversation member. The response contains metadata and an opaque draft ID, not bytes, a public URL or provider data. Up to three pending drafts per account are kept and they expire after 30 minutes.

The owner can download an unexpired draft from `GET /api/v1/media/drafts/:draftId/content` while still a member. The draft can be discarded with `DELETE /api/v1/media/drafts/:draftId`. Draft content is served as an attachment without caching. The owner’s expired drafts are removed on their next successful upload; this is not a scheduled cleanup. Existing public Cloudinary files remain outside this draft flow.

### Publishing private drafts (local mode)

In local private mode, send up to three owner-and-room-bound drafts via `POST /api/v1/messages` with an `idempotencyKey` and `attachments: [{ "draftId": "…" }]`. Draft claims and message creation are atomic. A valid key retry returns the original attachment ID without reclaiming a draft. Published drafts can no longer be downloaded through the draft endpoint or discarded as drafts.

The private attachment URL is an authenticated API path, not a public link: `GET /api/v1/media/attachments/:attachmentId/content`. It returns bytes only to current conversation members while the message still exists and is visible. Clients must attach their bearer credential to the request. Private attachments cannot yet be forwarded. The local database provider is gated off in production. A separate cleanup policy is needed for stored data after message deletion.

## Private conversation drafts

When `DRAFT_SYNC_ENABLED=true`, `GET /api/v1/conversations/:id/draft` returns a private, non-cacheable `data.draft` with `scope`, `revision` and `body`. Only that authenticated conversation member can read it. `PUT` takes those exact fields, with text up to 2,000 characters. A fresh membership begins at revision 0 with no text. A successful clear writes a null-body revision rather than deleting the revision history, so an old device cannot silently restore text. Conflicting writes return `409 DRAFT_CONFLICT` without another draft's content; reload before retrying. Removing membership removes its draft and invalidates the old scope. Drafts never publish a message.
