# Virexo 2.0 progress

Original `main`: `b0718d00850e33c9412ad7450c45e77bd5fa13d5`. This is an incremental upgrade of the current workspace, not an import of the historical rebuild branch. Working and publishing branch: `main` only. See [remaining work](REMAINING_WORK.md) for the current detailed release gates and source/verification distinctions. Owner approved the possible Render auto-deploy from verified pushes on December 28, 2026; this is not authorization to change live data, run destructive migrations or publish Android builds.

| Phase | Status | Evidence and next gate |
| --- | --- | --- |
| 01 Web UX | PARTIALLY COMPLETE | Removed stock conversations, sample messages, invented user details and disabled stand-in actions from authenticated chat. Rebuilt shell, inbox, header, conversation details, composer, notifications and account actions around existing API contracts. Workspace slice tested locally; finish dependent screens when their APIs are implemented. See FINAL_VERIFICATION.md. |
| 02 Backend/database | PARTIALLY COMPLETE | PostgreSQL baseline and safe disposable test target verified. Real database outage and recovery verified; transaction rollback passed on synthetic data. API contract notes now match core routes. Graceful shutdown with an authenticated WebSocket verified. Shared Redis HTTP rate limits and reconnect verified across two instances. Optional Socket.IO fanout and Redis outage recovery verified across two API instances. Shared V1 socket payload fixtures and server-side validation are in place. Active direct chats have an authenticated, privacy-aware presence snapshot powered by per-device Redis leases when fanout is enabled. Shared REST error fixtures, bounded request IDs and redacted HTTP logs are in place. Distributed last-seen now uses bounded Redis activity records and was verified across two local instances; broader success-response schemas remain. |
| 03 Identity | PARTIALLY COMPLETE | Existing sign-in now preserves the original refresh expiry. Per-account session changes serialize in PostgreSQL; logout, password reset and reuse revocation cannot interleave with rotation. Privacy & Security lists and revokes refresh sessions by account. New access credentials are session-bound and explicitly revoked sessions lose HTTP and Socket.IO access. Existing unbound clients remain compatible. Opt-in email-code sign-in is wired on web and tested with an isolated mailbox and UI fixtures. Google linking and login are wired on the API and web, behind an off-by-default capability. Verified locally with test identities; secure account unlinking has now passed local API and Chromium checks. Live Google staging and live email delivery remain pending. |
| 04 Realtime chat | PARTIALLY COMPLETE | Atomic message send and same-scope retry are covered on PostgreSQL. History pagination now includes a stable timestamp/ID boundary. The web retry reuses the original attachments, reply and client key. Receipt writes cannot move backwards across simultaneous devices, and web bubbles consume live receipt updates. Receipt sharing is configurable and applies to live events, history, conversation details and sync snapshots. The active web room rejoins and refreshes recent messages after transport reconnect. Private bookmarks are staged behind API and web flags; they respect current membership even after saving. Offline replay and protected startup are tracked in Phase 05. |
| 05 Offline and sync | PARTIALLY COMPLETE | Offline text can queue from an already-open web conversation and replay in that room after connectivity returns. The account and client key stay bound to each request. A real persistent Chromium profile resumed a queued send after closing and reopening the browser. Three authenticated browser sessions agreed after the offline sender restarted; an edit and deletion made during the gap were recovered. The web workspace can replay queued messages without reopening their chat. The opt-in private draft flow saves, restores or clears unsent text across devices with conflict protection. If the shell is available, startup keeps protected routes locked through temporary API failures and restores the same route on reconnect. An opt-in anonymous shell now survives a cold offline browser launch without showing private chat content. Sign-out can keep or explicitly discard the current account’s local outbox. Optional room-scoped draft autosave rejects stale offline saves. Opt-in text-only history is available during a transient failure in an already-authorized session. Cold offline access to private conversation content is intentionally locked. |
| 06 Private media | PARTIALLY COMPLETE | Local PostgreSQL private attachments and browser previews, capture, retry, cancellation and galleries verified. Cloudinary adapter and expiry/delete worker use provider doubles. Approved Cloudinary staging, legacy public assets and device coverage remain open. |
| 07 Groups and channels | PARTIALLY COMPLETE | Community directory, channels and announcements, private invitations, bans, threads and polls verified locally on API and browser. Read-only announcement membership and live revocation covered. Open polls revalidate all loaded pages through the membership-checked API while visible and reject stale responses after writes. Open thread previews revalidate the first reply page; additional pages remain manual. Local multi-node community ban enforcement is verified, but production deployment is not. |
| 08 Android and push | PARTIALLY COMPLETE | Kotlin/JVM transport, local API authentication, outbox retry and FCM installation management verified. Android wake queue tested with a synthetic sender. Opt-in Chromium web push enrolment and revocation were tested with simulated provider behavior. Native Android build, Room/WorkManager device checks, installable APK, and live provider delivery remain open. |
| 09 Calls | PARTIALLY COMPLETE | Opt-in one-to-one WebRTC voice/video verified between two local Chromium sessions with synthetic media and isolated coturn. Native/group calling, external TURN TLS/cross-network and real-device interoperability remain open. |
| 10 Release | PARTIALLY COMPLETE | CI verifies local API/web regressions, Chromium call smoke and Kotlin/JVM transport. Firebase build preflight checks backend readiness and CORS. Production backend and release remain unverified. |

## Checkpoints on main

- `67e88118d4d866bb0103b338cd4507f8edfa804e`: Phase 01 core web workspace, passed local UI and real two-browser smoke. Main ref independently verified. Live Render and Firebase deployment not verified.
- Phase 02 PostgreSQL baseline and test safety: fresh migration applied with no drift; replay against a synthetic legacy copy used mark-applied only after zero drift and preserved the user/chat/member relationship. Six cleanup guards and five API health checks passed. Docker runtime and Redis integration are not yet verified.

- Phase 02 readiness and rollback: local PostgreSQL shutdown changed `/ready` to HTTP 503 while `/health` stayed HTTP 200. PostgreSQL restart restored HTTP 200 readiness without restarting the API. No production database or deployment changes.

- Phase 02 server lifecycle: SIGTERM closed an authenticated WebSocket and released the API/database connection with a successful process exit. See FINAL_VERIFICATION.md.

- Phase 02 Redis rate-limit boundary: optional Redis shares HTTP rate limits across API instances; if configured and unreachable, guarded routes return 503 until Redis recovers. Socket fanout uses its own optional connection setting.

- Phase 02 realtime transport: cross-instance delivery and HTTP history recovery verified on disposable services. Presence stays disabled in this mode until distributed tracking is designed.

- Phase 02 socket contracts: validated incoming IDs, joined-room typing, conversation-scoped delivery receipts, and shared JSON examples for client tests. Monotonic receipt handling under races and Android execution remain unverified.

- Phase 02 presence: the active direct chat refreshes status separately from messages. A Redis outage or hidden status is represented as unknown rather than using stale stored status.

- Phase 02 REST errors: standardized transport failures and redacted private request details. Client fixtures are in packages/shared/contracts. Identity changes are not part of this checkpoint.

- Phase 03 password-session foundation: atomic refresh/revoke, unchanged refresh cutoff, independent session families and guarded password reset. No schema or provider changes.

- Phase 03 login-session controls: account-scoped list and individual revoke actions wired to web Settings. The controls initially affected refresh only; session-bound access is handled below.

- Phase 03 session-bound access: new credentials check a live family. Individual revocation drops the associated sockets while retaining other sessions. Pre-upgrade credentials and connections are not covered by immediate revocation.

- Phase 03 email-code foundation: additive challenge storage, verified-account eligibility, single-use and expiry gates, attempt limits, and opt-in delivery API. Password sign-in remains. No live sender was enabled or tested.

- Phase 03 web email-code sign-in: server capability discovery, a two-step form, cooldown feedback, and an always-available password path.

- Phase 04 message retry: the original message, audit, inbox pointer and sender receipt commit together. The new key scope is conversation plus sender; no live schema change was made.

- Phase 04 stable pagination: both cursor fields are used by web, while older clients may still use a timestamp-only cursor.

- Phase 04 web retry: one active send at a time; a failed send is shown and retried only in its original account and room. This retry remains in memory, not a durable outbox.

- Phase 04 receipt ordering: both receipt cursors advance with a single PostgreSQL update; the web listener understands the current event shape and cannot apply an older timestamp over a later one.

- Phase 04 receipt privacy: a member can hide both shared timestamps without changing their own unread state. Previously observed receipts cannot be retracted.

- Phase 04 active-room reconnect: rejoin, bounded latest-history recovery and ID reconciliation. A large gap switches to the latest window and older history remains available through pagination.

- Phase 05 text outbox foundation: committed local storage, stable client keys, a per-account cap and scoped removal/cleanup. Not connected to the composer yet.

- Phase 05 active-room offline text: composer queue, queued status, bounded replay retries and acknowledgement cleanup. Offline media and draft synchronization are outside this checkpoint.

- Phase 05 browser restart: reopened a persistent sender profile and verified the stored send key, one delivery to a second session and queue removal after acknowledgement.

- Phase 06 upload bounds: declared types must match the supported byte signatures. This is not a full format decoder, malware scanner, or private delivery implementation.

- Phase 06 private drafts: gated local storage, scope-bound preview and discard, expiry checks, and a per-account pending limit. Existing public media delivery is unchanged.

- Phase 06 local private publishing: draft claim transactions, scoped participant reads, and idempotent attachment IDs. Existing public files remain unchanged; private forwarding is unavailable.

- Phase 06 opt-in web flow: stage private uploads in the open room, send only with the original draft identity, and fetch downloads through the authenticated API. Existing public files retain legacy behavior.

- Phase 06 local storage cleanup: transactional removal on message deletion plus a dry-run-first local maintenance command. No cleanup job has been activated in production.

- Phase 06 local private previews: lazy authenticated fetch, explicitly started playback, and object URL cleanup when the preview closes. PDFs remain download-only.

- Phase 06 Cloudinary adapter: authenticated uploads, short-lived server-only retrieval, bounded reads and namespaced deletion. Not configured or wired into production routes.

- Phase 06 cloud storage persistence: checked storage descriptors and a transactionally queued deletion notice, including on draft cascades. Local APIs still accept and deliver only database-backed drafts. The provider and deletion worker are not active.

- Phase 06 cloud deletion processor: a bounded, dry-run-first batch with per-job leasing and backoff. Verified with real disposable database state and a storage double, not an installed background worker.

- Phase 06 cloud route integration: default-off cloud uploads reserve before provider I/O, then use opaque Virexo download URLs with current membership checks. Provider behavior is mocked in tests; staging verification and scheduled retention are pending.

- Phase 06 cloud expiry: bounded dry-run for abandoned cloud drafts; applying it on a disposable setup queues provider deletion while preserving active and published files. No background retention job is enabled.

- Phase 05 background text replay: separately queued rooms can drain from the signed-in inbox after reconnect or a browser restart, retaining account boundaries and original send keys.

- Phase 05 draft API: versioned text per membership, scoped reads, conflict detection and tombstones for clears. The default-off API has no web consumer in this checkpoint.

- Phase 05 web draft controls: explicitly save, restore and clear private text across devices. Conflict messages preserve text in the active composer. The server and web flags are both off by default; automatic saving is not part of this slice.

- Phase 03 Google identity adapter: uses the official SDK to verify ID tokens and checks the server nonce before returning the stable subject. No browser challenge, account linking or sign-in route is exposed in this checkpoint.

- Phase 03 Google challenge service: verifies a server-generated nonce through the identity adapter and consumes a browser proof once. Origin, purpose, expiry and optional local-account binding are tested; no route or cookie integration is enabled yet.

- Phase 03 Google login/link routes: require server-bound challenge cookies, authorize explicit existing-account linking with password reauthentication, and issue regular Virexo refresh families for linked users only. The provider is not enabled and no web sign-in is claimed in this checkpoint.

- Phase 03 Google web controls: replace no existing password or email-code behavior, appear only if the API advertises readiness, and load the official button on user action. Local tests substitute the browser SDK; the real Google console and production configuration were not modified.

- Phase 05 protected startup recovery: a transport/server outage shows a locked reconnection screen. A rejected credential still goes to sign-in. Chromium verified that a protected Settings URL stayed unchanged and reopened once the real local refresh returned. No service worker or offline history was added in this checkpoint.

- Phase 05 anonymous offline shell: default-off static cache, no API or authenticated data, verified after a persistent Chromium restart. The app shows a locked screen offline and restores the same route after the real local session is revalidated.

- Phase 05 outbox on explicit sign-out: prompt only when unsent messages exist. Keep remains the safe choice; discard occurs only after server sign-out succeeds and affects only the current browser/account. No automatic refresh failure deletes queued messages.

- Phase 06 local video verification: Chromium recorded a silent canvas WebM, sent it through the private attachment flow, decoded and played it on a recipient session, then verified the downloaded bytes. No changes to provider configuration or media assets.

- Phase 06 one-shot maintenance: dry-run-first bounded expiry and due cloud deletion processing, restricted to local disposable execution. Live provider retention schedules and operational staging are still outstanding.

- Phase 05 draft autosave: optional per chat, preserving the last known revision across a disconnect. A matching draft is cleared after an acknowledged send in the active chat, not after merely queuing it. On a conflict, autosave stops without altering locally typed text.

- Phase 04 parallel retry smoke: 50 local synthetic attempts in five rooms committed exactly 25 messages and audits. Membership boundaries and room ordering held. No production load was applied.

- Phase 06 camera and upload recovery: take a camera photo only after user action; stop its track after capture or cancel. Failed uploads keep their local file for explicit retry. Verified in Chromium with a synthetic camera and local storage. General Office document support and real provider/device tests remain open.

## Resume

1. Check `git status`, `git log` and `git ls-remote origin refs/heads/main`. Never force-push or start a new branch.
2. Re-run the Phase 01 web and isolated API gates in TESTING_GUIDE.md. Read this ledger alongside the actual Git history; a commit alone does not establish a successful deploy.
3. Continue with the earliest incomplete checkpoint. Do not represent the current layout as the full release.

- Phase 05 bounded text history: opt-in IndexedDB snapshots for a still-signed-in account during a transient failure. Read-only, no attachments, no offline authentication, and cleared on explicit sign-out or a denied room request. Local key encryption is not end-to-end encryption.

- Phase 05 history race: explicit reopen and jump-to requests track in-flight updates. An older history response cannot erase a newer edit or deletion already received by the same tab.

- Phase 06 upload race: local Chromium verified cancel after server receipt, late-response isolation, and normal publishing of the next upload.

- Phase 10 web/API CI: adds an isolated PostgreSQL 16 verification workflow for main and manual runs. It uses the existing disposable-database guard, default-off provider flags, Chromium and the local gate. This workflow does not deploy; the Actions run must be verified independently after push. Android APK, live providers and calling are outside this gate.

- Phase 07 community channels: the opt-in directory lists channels only for community members. Owners create discussion or announcement rooms; members explicitly join each channel before chat access. Existing private history and posting rules apply. Standalone group invitations and direct member adds do not enroll users into these channels. The rollout still requires the additive schema and is disabled by default; no existing standalone room is reclassified.

- Phase 09 call lifecycle: a default-off direct-message API persists rings and one winning acceptance per call. Sessions without a live login cannot use it. Conversation/account boundaries, busy races, timeout and repeat dialing have focused PostgreSQL coverage. Incoming socket invitations, SDP/ICE relay, browser media, TURN and call cleanup/retention are not part of this checkpoint.

- Phase 09 signaling: the opt-in call API broadcasts scoped lifecycle changes and can recover an open call after socket reconnect. Offer, answer and ICE are relayed only to the selected authenticated login; this checkpoint does not connect browser media or TURN.

- Phase 09 browser media: behind paired API/web flags, signed-in users can start a direct voice/video call, explicitly accept or decline, mute, stop sending video, and hang up. The local Chromium journey verifies actual WebRTC video playback and a remote audio track with synthetic inputs. Cross-network relay/TURN, mobile browsers and Android calling remain open. Both flags stay off by default.

- Phase 09 optional TURN: a selected session can fetch time-limited relay credentials only while its direct call is active. The shared secret remains server-side, relay-only selection is enforced when configured, and the default flags remain off. The staging guide lists live network authorization and tests still needed.

- Phase 10 verification: the isolated GitHub check also runs the opt-in Chromium call journey and Kotlin/JVM transport against a real disposable API. This does not enable production calls, build an APK or require an Android SDK on the CI worker.

- Phase 07 private community admission: owners can issue, rotate and revoke a 24-hour invitation for an exact Virexo username. Only that account can redeem it, once. Private spaces stay unlisted until admission, and channel membership is still separate. Both community flags remain off by default. Request-based admission and durable community bans are distinct remaining work.

- Phase 08 account-scoped outbox core: Kotlin drains pending text by account, uses the same key after lost acknowledgement, pauses on sign-in loss, and distinguishes temporary retries from items that need review. This SDK-independent policy has no Room database or WorkManager binding in this checkpoint.

- Phase 07 community moderation: an owner can voluntarily ban a community member with confirmation. Membership and channel access are revoked atomically, pending invitations are invalidated, and rejoin is denied until the ban is lifted. Other conversations are untouched. A channel owner must transfer their channel first. The community feature flags remain off by default.

- Phase 10 hosting: added a Firebase predeploy gate that refuses missing, loopback or unhealthy API origins and checks credentialed web-origin access before creating the hosting bundle. This code does not change Firebase or Render configuration by itself. The currently public bundle and documented API fail the release check.

- Phase 07 channel threads: the browser can open a one-level thread on a channel message, page through its direct replies, or send a reply through the original composer. The endpoint requires enrolled channel membership and redacts deleted messages. Replies still appear in the chat timeline; nested thread trees, inline attachments, subscriptions and separate read states are outside this checkpoint.

- Phase 08 optional push registration: an opted-in Android client can enroll and revoke a Firebase Installation ID on its signed-in session. Only sealed identifiers are stored, and sign-out removes affected registrations while enabled. Kotlin and the local API work end to end with synthetic IDs. The FCM sender is an adapter with mock coverage only, not an enabled notification delivery worker.

- Phase 07 channel polls: community members create distinct choices where posting is allowed, cast/change one vote each and see aggregate counts without a voter list. The author or a channel manager can close a poll. Results refresh on demand. Existing community flags remain off by default.

- Phase 08 optional push worker: committed direct messages can enqueue one generic wake per eligible installation. A bounded worker claims jobs atomically, checks the message and authenticated session before sending, and retries temporary errors without dropping newer jobs. The queue and dispatcher are off by default; a staged provider and real device must still be verified.

- Phase 08 browser push: the opt-in Chromium subscription registry stores opaque session-bound values and responds without exposing subscription keys or endpoints. Disposable API tests verify access, logout and concurrency. Browser settings and delivery remain unimplemented at this checkpoint.

- Phase 08 browser push: a separately scoped website service worker and an explicit enable/revoke action now use the session registry. Generic, bounded direct-message wakes are dispatched only by a staging-configured operator command. No real browser provider/device receipt, native APK or production deployment has been verified.

- Phase 10 web performance: the authenticated layout and search dialog load separately. Public sign-in no longer needs the workspace and search chunks. Protected route/session checks remain in place.

- Phase 07 thread refresh: two Chromium sessions on disposable PostgreSQL verified a second account can see a new direct reply without reopening or refreshing its thread. Manual pagination remains available. This checkpoint is local; it was not deployed.

- Phase 09 blocked playback recovery: the call dialog provides a manual media playback control after browser rejection. Two local Chromium profiles exchanged synthetic WebRTC audio/video after the recipient retried a simulated autoplay rejection. No cross-network or physical device claim.

- Dec 30 saved-message refresh: visible dialog revalidates its loaded pages and removes deleted or inaccessible items. Three web regressions passed for remote deletion from a loaded page, denied access after the tab became visible, and stale response fencing after removal. Lint and production web build passed. Native parity and full multi-device verification remain separate.

### Channel poll pagination refresh
- The open poll dialog now re-reads all loaded pages from current server cursors. The UI replaces the window only after every page arrives; it retains no partial response if the request is superseded or access is denied.
- Three local component regressions cover older tally and closure updates, denial on a later page, and a late response racing a vote. The refresh remains foreground-only HTTP polling, not WebSocket delivery or native Android coverage.

### Main verification and native history contract
- GitHub Actions run [52597955288](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52597955288) passed at `0dfafcc`: 285 API tests passed (one optional Redis case skipped), 100 web tests passed including the older-poll regressions, and browser and Kotlin transport checks passed.
- Separately, Redis 7.4.12 and disposable PostgreSQL exercised two local API processes. All four focused tests passed, covering cross-instance fan-out, Redis outage and recovery, and rate-limit readiness. This did not test a deployed Redis service.
- The Kotlin transport now reads older messages using the server’s paired timestamp and message-ID cursor. The real local API regression walked two one-message pages to the end without dropping or repeating a row. Native UI integration, Android SDK build and device checks remain separate.

### Cross-client transport verification
- GitHub Actions run [52602690484](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52602690484) passed at `1cb9648`, including the Kotlin history check, 285 API tests (one optional Redis case skipped) and 100 web tests.
- The SDK-free verifier now opens a distinct same-account Socket.IO session and a peer account session. Both saw exactly one copy of each of two retried Kotlin sends, in order with matching IDs, against a disposable PostgreSQL database. Targeted lint and all six Kotlin tests passed. This exercises three client sessions, not the Android APK or a rendered web browser.

### Older channel poll browser verification
- Two Chromium poll journeys passed with the real local API and disposable PostgreSQL. The new test creates 21 polls, opens an older result with More polls, closes it from a second account, and verifies that the open member dialog disables voting without a page reload or duplicate row.
- The three-session Kotlin and Socket.IO verifier separately passed hosted CI in [52605255275](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52605255275). Neither check builds the native Android app or uses production.

### Five-room local beta workload
- Hosted browser CI passed at `3119271` ([run 52608300306](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52608300306)).
- The opt-in five-room benchmark exercised 20, 50 and 100 connected clients, concurrent text writes, a reconnect burst and post-reconnect delivery. It verified 75 database writes and 850 in-room Socket.IO deliveries with no missing, duplicated or cross-room events. The original serial mode was rerun successfully. See [the report](docs/PERFORMANCE_REPORT.md) for test limits and resource measurements. This is not production capacity evidence.

### Community moderation across Redis-connected instances
- GitHub’s [web/API workflow](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52611801900) passed at `1445f8b`. The five-room benchmark was verified separately on the development machine, not by that workflow.
- The optional two-instance Redis regression now includes a community ban on instance A while the member is connected to instance B. The remote client received a channel revocation, got no subsequent channel messages without requiring the client to rejoin the channel, and continued receiving its unrelated direct conversation. The remote history request returned 403. Both focused test files passed (four tests total) with local Redis 7.4.12 and disposable PostgreSQL; no production services were exercised.

### Current evidence index
- Main `0f725fa` passed [GitHub Actions run 52615484862](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52615484862). This workflow skipped the optional Redis lane; the real local two-node moderation check passed separately. See [REMAINING_WORK.md](REMAINING_WORK.md) for outstanding phase-level acceptance gates.

### Google account disconnection
- The prior docs-only checkpoint `02f9a870` passed [hosted CI run 52618725463](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52618725463).
- Privacy & Security now displays actual account linkage. Disconnecting requires an active bound session and the current usable password; it remains available when Google sign-in is disabled. PostgreSQL account locking rechecks the password hash and session within the unlink transaction. Outstanding link challenge rows are cleared; a subsequently presented Google identity cannot sign in until explicitly linked again. Already-established login sessions remain active and can be revoked separately.
- Local disposable PostgreSQL: 34 focused password, Google challenge, account and route tests passed, including a concurrent unlink/sign-in case and a blocked unlink that loses its session/password during reset. Six focused web tests passed; three independent Chromium contexts exercised link, login, rejected disconnection, successful disconnection, retained session and subsequent password login using the guarded Google fixture. Lint, API generation and web build passed. No real Google request, deployment or native app build.

### Password recovery and account email
- The secure Google disconnect checkpoint `dc1b9f5` passed [hosted CI run 52621571748](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52621571748): 289 API tests (one optional Redis skipped), 104 web tests, 39 Chromium journeys across the five lanes, Kotlin transport build passed.
- Recovery issues a random 60-minute, hashed token under an account-row lock, with a 60-second account cooldown. The acknowledgement is generic for unknown, suspended, throttled and eligible accounts; live delivery is not implied. Only the canonical configured client origin is used in account emails. Private delivery avoids logging token URLs, recipients and provider errors containing secrets, and resets are not issued in production console mode. Failed delivery clears only the matching token; reset is forbidden for a suspended account.
- The isolated mailbox test consumes the received link exactly once even with concurrent requests, revokes both existing sessions of that account, preserves another account, and verifies the new password. Actual Brevo HTTP adapter contract uses mocked fetch; no live email.
- 63 distinct focused API cases and 34 web cases passed across the final regression passes. A mobile Chromium journey on a migrated disposable database requests a link, uses a seeded synthetic token (console mail intentionally does not expose raw tokens), resets the password, checks account-isolated session revocation and signs into the mobile inbox. The existing Google linkage browser journey also passed again. The hosted E2E lane now includes mobile recovery. Account deletion and real provider verification remain open.

### Distributed last-seen and scoped presence
- Password recovery main checkpoint `50052c3` passed [hosted CI run 52625231894](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52625231894): 300 API tests (one optional Redis case skipped), 108 web tests, 40 Chromium journeys and Kotlin transport.
- Redis-clock per-device leases now retain a bounded last-confirmed activity record. Two local API instances proved that closing one of two sockets leaves the peer online; final disconnect records a timestamp, and a reconnect leaves the last completed offline period intact. Independently toggled privacy flags and unrelated account denial passed. A deliberately accelerated lease expiry retained the actual previous heartbeat, not the time of late cleanup; Redis restart with no retained state returned no timestamp.
- All 34 scoped API tests across eight files passed with local Redis 7.4.12 and disposable PostgreSQL. Seven focused web tests passed, including the online-versus-recent-time distinction. The rendered two-browser single-instance presence journey passed through the real 15-second refresh, peer disconnect and privacy change. Lint, Prisma generation and production Vite build passed. No managed Redis deployment, physical device or production data was exercised.

### Kotlin linked-device transport
- Main `184bd48` passed [hosted CI run 52627770296](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52627770296): 304 API tests (one optional Redis test skipped), 111 web tests, 41 Chromium journeys and Kotlin transport.
- Session list now marks the verified bound bearer family as current even without a refresh cookie. A mismatched same-account cookie cannot label the wrong login as current; revoke acknowledgement identifies self-revocation without clearing a different browser's cookie.
- Added typed Kotlin authentication capability discovery, linked-device session listing with response validation, individual remote/self revocation and all-device logout. The module does not send refresh cookies to these management endpoints and clears its in-memory session upon confirmed self/all-device logout.
- Local 24 targeted API cases passed. Seven Kotlin/JVM tests passed, including the real disposable backend and two live Socket.IO sessions: Kotlin remote revocation disconnected the selected same-account client, preserved the peer and still delivered the previous two retried messages exactly once. All-device sign-out expired another Kotlin login; self-revocation prevented further calls. Native UI, Keystore, Android SDK and physical-device builds remain unverified.

### Kotlin email-code authentication
- Main linked-device checkpoint `cf6dde8` passed [hosted CI 52629557725](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52629557725): 305 API tests (one optional Redis case skipped), 111 web tests, 41 Chromium journeys and Kotlin transport.
- SDK-free Kotlin transport now requests email codes and verifies the attempt-bound code using ordinary server routes. New password login, replacement attempt, cancellation or sign-out invalidates the local pending handle; stale handles never submit a code. An invalid/consumed code does not overwrite another account's session.
- A guarded, disposable-loopback-only mailbox intercepts the real Brevo HTTP adapter, refuses external fetch and unrelated recipients, and removes temporary captured synthetic codes. The real local API issues and consumes the code; the Kotlin test checks unverified peer rejection, wrong/old code rejection, successful verified-account login, account isolation and OTP session sign-out. No actual email or provider account is used. Native screens, Keystore, process restoration and Android SDK remain unverified.

### Kotlin replies, edit/delete and read state
- Prior OTP checkpoint `46bbf3c` passed [hosted CI 52631696711](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52631696711).
- Extended the existing Kotlin transport without altering web/API routes. Account-bound reply sends reuse a stable idempotency key, and history includes reply references, edit/delete flags and server-filtered read state. Explicit edit/delete/read mutations use the authenticated account and check the response.
- Local disposable PostgreSQL/API tests: all eight Kotlin tests (none skipped), two mailbox safety guards, and 25 focused API tests across message operations, references, retries and receipt privacy passed; lint passed. A same-account and peer live socket each received three logical messages once despite retries, then exactly one matching edit and delete event. Peer history showed the edit and empty deleted content; same-room peer sender-only mutation attempts were denied, a stale composing account was rejected before the request, mark-read propagated and a deleted parent could not be replied to. No native app UI, persistent reply outbox, or device build is claimed.

### Kotlin reactions, pinning and private bookmarks
- Prior Kotlin reply/edit/delete/read checkpoint `6933f53` passed [hosted CI 52634493085](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52634493085).
- Added account-bound reaction toggle and removal, pin/unpin, private bookmark save/remove and typed saved-time/ID paging. History exposes reaction state and pins; deleted messages suppress these data in Kotlin. Toggle requests must not be automatically replayed after ambiguous network failure.
- Local isolated verification: eight Kotlin/JVM tests (zero skips), two mailbox guards, 19 API operation/bookmark tests and lint passed. Two live sockets received the exact four reaction and two pin events in order; a third unrelated account could neither react, pin nor save the private message. The pinner permission, deleted-message rejection, stable duplicate-save timestamp, two saved pages, wrong-account rejection, peer-private list, removal from a second same-account login and exclusion of globally deleted bookmarks all passed. No native app build or provider operation took place.

### Scoped Kotlin search and receipt privacy
- Main bookmark/reaction checkpoint `8ba05a2` passed [hosted CI 52636555855](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52636555855).
- Typed account-bound Kotlin message, user and conversation search now uses actual API routes. Added backward-compatible paired timestamp/message-ID search pagination with an accurate terminal cursor. Fixed a separate discovered response leak: conversation search now masks other members' private receipt timestamps and allowlists the nested public profile.
- Final disposable local run: eight Kotlin tests, two mailbox guards and all prior socket assertions passed. Three-result message paging, wrong-account rejection, URL-encoded text, deleted-message exclusion, membership scope and private group search across members versus an outsider passed. Twelve API tests across search, conversations and receipt privacy passed, including tied timestamps, date-range preservation and private/own receipt visibility. API Prisma generation, Vite build and lint passed. Native UI/APK and live providers remain unverified.

### Direct-chat admission and Kotlin creation
- Main scoped-search checkpoint `d8283a8` passed [hosted CI 52639287896](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52639287896).
- Fixed a release-relevant privacy gap: the new-chat setting is now enforced at the existing API, with deterministic user-row locking for concurrent reciprocal creation and against preference writes. The stored legacy `friends` value checks actual shared joined community channels, membership and bans; an ordinary sender-created group is insufficient. Existing authorized pairs remain accessible. Partial privacy updates merge under row lock. The web setting describes new-chat scope and selecting a recipient now uses a keyboard-operable button.
- All 20 focused API tests passed in four files, including six new cases (none/existing/outgoing, shared channel and stale/banned membership, three concurrent reciprocal requests, committed concurrent privacy change, suspended/missing/self recipients, simultaneous partial settings writes). Two real Chromium settings journeys passed, including 390×844 recipient preference restriction and a separate sender browser denied, then successful retry after the receiver reopened admission. Prisma and production Vite builds and lint passed.
- The final Kotlin verifier passed eight tests, two mailbox guards and existing live socket assertions: reopen an existing direct pair, reject a protected unrelated account and stale composing account, then allow an outgoing chat from that protected account and reuse it. No Android UI/APK or real provider test occurred.

### Account-bound Kotlin private media transport
- Direct-chat privacy checkpoint `6d93b7d` passed [hosted CI 52642032249](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52642032249).
- Added bounded in-memory multipart upload with validated metadata and account-scoped expiring drafts, exact private preview/discard, stable-key claim, history metadata and fixed-path authenticated download. Legacy external attachment URLs are not fetched. The same login-generation/refresh guard covers JSON and media requests, redirects are disabled and returned length and media category are checked.
- Final disposable verifier: nine Kotlin/JVM tests, two mailbox guards and all existing live-socket assertions passed. Owner uploaded a synthetic PNG, previewed exact bytes, discarded a ticket, sent another draft and retried with one logical message/attachment ID. Peer downloaded exact bytes; wrong account, forged ticket, unrelated outsider, invalid file type signature, oversize and deleted attachment were rejected. Two sockets each saw four logical creates once and two ordered deletions. Mock loopback download checked one refresh, redirect never followed, mismatch and invalid identifier rejected. Fifteen focused API tests in three files and lint passed.
- Initial event expectation was in the opposite order to the two explicit deletion operations; corrected expected ordering (both event identities/scopes and counts remain asserted). Added HTTP boundary test initially failed Kotlin type inference for a nullable header list; corrected the test type and reran the complete harness. No Android UI, streaming, upload progress/in-flight cancellation, persistent media queue, APK or live Cloudinary test.

### Group lifecycle and Kotlin group management
- Main private media checkpoint `3453cbf` passed [hosted CI 52644209429](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52644209429).
- Kotlin now supports regular group creation, member/role snapshots, additions, role replacement, another member's removal, ownership transfer and explicit leave. An additive PUT alias preserves PATCH compatibility for role replacement. The server rechecks membership/ownership under a conversation lock, serializes lifecycle and group-invite operations, suppresses repeat-role side effects, prevents direct-pair leave/transfer and keeps one owner during concurrent transfers/owner leave.
- Final local verification: 25 focused API tests in six files (five new lifecycle cases and conversation/moderation/invitation/community/ban regressions), nine Kotlin/JVM tests, two mailbox guards, previous live sockets and two rendered Chromium journeys passed. The Kotlin owner added and promoted a moderator, wrong account/regular member/outsider were denied, moderator could remove a regular member not an owner, removed member lost history, transfer and automatic promotion on leave worked, the last ordinary-group departure removed the group, and direct leave was rejected. Concurrent pairwise ownership transfer and leave plus duplicate additions were tested.
- Chromium checked revoked group and community channel access, with a separate direct chat remaining live. First browser attempt omitted opt-in flags and matching local CORS origin, so the community returned 404 and the web shell couldn't reach the API; corrected harness flags to the repository chat-products verification environment and reran both tests successfully without altering assertions. Lint, Prisma generation and production Vite build passed. No Android app build or actual device UI.

### Kotlin community directory, admission and moderation
- Group lifecycle baseline `715c47a` passed [hosted CI 52646395672](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52646395672).
- Added account-bound typed directory paging, public/private community creation and details, public join, channel listing/creation/enrollment, exact-account private invitation listing/issue/revoke/acceptance and owner-only member/ban lists with ban/unban. The code-bearing issuance object avoids generated secret text; protected APIs retain their actual scopes and disabled behavior.
- Final local verifier: ten Kotlin/JVM tests (zero skipped), two mailbox guard tests and prior independent socket assertions passed. Real disposable API tested two directory pages, private invisibility, wrong-account denial, separate channel join, member and outsider permissions, announcement-only posting, ban blocking rejoin and history while direct access remained available, unban without membership restoration, wrong-recipient/revoked/replayed invite and private channel access. Loopback protocol fixture rejected a disabled endpoint and malformed private row. All 18 focused API community/invite/ban/thread/poll tests and lint passed. No native app build, UI or live provider checks.

### Hosted CI directory fixture repair and native build lane
- Hosted run [52647824177](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52647824177) on `cd89c5a` passed web/API/Chromium steps but failed the Kotlin integration at the directory-page assertion. Earlier lanes populate the shared disposable database with public spaces, while the local Kotlin-only verifier had implicitly expected an empty directory.
- The verifier now deliberately seeds prior public and unrelated private communities, snapshots the actual prior public IDs, traverses every returned one-item page and verifies exact owner/outsider visibility, no duplicate IDs and terminal cursor. All ten Kotlin tests, both mailbox guards and prior socket assertions passed locally in this populated database; lint passed. Hosted retry is pending.
- Recovered the candidate from `df10ae0`; generated an isolated CI patch against the exact current Android settings. It adds the app source, explicit 35.0.0 build tools and AndroidX/SDK auto-download guard, preserving the latest transport. Verified the patch applies to fresh main, reviewed source and scanned for embedded service/signing secrets. Default app source and default SDK-free Gradle build remain unchanged. The GitHub workflow prechecks existing SDK files and license, applies the candidate only in its disposable checkout, attempts debug build/lint/unit/instrumentation APK compilation, and logs hash/size only. No license acceptance, APK publication or paid runner. Actual native result pending.

### Hosted native build memory retry
- Main `2036af9`: [regular CI 52650158410](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52650158410) passed every job step, including the previously failing populated-directory Kotlin test. [Native CI 52650158398](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52650158398) passed installed JDK/SDK/license and patch checks, resolved dependencies, and reached resource compilation and Kotlin stubs. D8 failed at `:app:mergeExtDexDebug` with Java heap exhaustion; no APK/lint/instrumentation success is claimed. The candidate patch is unchanged. Retry with a 3 GiB heap and two workers; split APK assembly from lint/test compilation, logging checksum and bytes immediately after assembly. No SDK installation, new terms, paid runner, artifact upload or runtime changes. Retry pending.

### Integrate verified native Compose/Room app
- Main `e8608de` passed [web/API/Chromium/SDK-free Kotlin CI 52651637299](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52651637299) and [native CI 52651637249](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52651637249). Actual debug assembly produced 10,792,169 bytes, SHA-256 `cf63aef86100d1298e9617b9c6c8f691b91672214c6024676b2ff11b85d46262`; Android lint passed; instrumentation APK compiled and exists. App JVM unit-test task reported NO-SOURCE, no device/Room instrumentation runtime. Existing SDK licenses checked without accepting new terms.
- Applied the exact verified patch to fresh main; reverse compatibility check confirms the same source. Integrated opt-in `:app` module, kept all newer transport code and default SDK-free lane unchanged, removed our obsolete patch, switched hosted lane to direct compile with preinstalled SDK guard and bounded heap. YAML/shell checks, diff/credential scan and SDK-free regression passed. Real disposable PostgreSQL Kotlin verifier: 10 JVM tests, 0 failures/errors/skips, two synthetic mailbox guards and prior live-socket assertions. Native CI on integrated main must repeat the build. No APK artifact upload, production data or service changes. Next implement native session restoration and device-level checks; this is a basic native client, not feature parity or release readiness.

### Native integration confirmed; staged auth UI verification
- Main `535069d` passed [native CI 52653488496](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52653488496) (debug APK 10,792,169 bytes, SHA-256 `bd7a49b044c146913e07429f9a3e26eaa0085a6a88e445e8d88266a177c16650`, lint, instrumentation APK compilation; app unit task NO-SOURCE; no device execution) and [web/API CI 52653488525](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52653488525), including local Kotlin transport and browser lanes.
- Native email-code and linked-device UI changes are staged as a reviewed patch, not active app code: capability check, password fallback, normalized email, six ASCII digits, monotonic resend cooldown, generic provider acknowledgement, cancellation and invalid/expired code state. Linked sign-in list, current-device identification, explicit remote/all-device sign-out confirmation, actual server acknowledgement, and revalidation reuse verified transport contracts. No Google SDK, Keystore persistence, live email, native device test or APK publication added.
- Pure Kotlin input policy test sources ran in an isolated SDK-free JVM project: 3 passed, zero errors/failures/skips. The separate hosted candidate lane verifies exact base/patch, real debug assembly, Android lint, the three real app unit tests and test APK compilation; additionally reports existing emulator/system image/KVM availability without installing anything. Native candidate CI pending. Existing integrated app runtime is unchanged.

### Native email-code and linked-device UI integration
- Main `5caca5e` passed [candidate native CI 52655145513](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52655145513): debug APK 10,824,937 bytes, SHA-256 `812ea5a0b51fd313cf962e69c5fa1fa6b97356227186485788b4791c5d3e4bef`, lint, three actual app unit tests and instrumentation APK compilation. [Web/API/Chromium/Kotlin CI 52655145523](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52655145523) also passed. Hosted runner lacked accessible KVM and preinstalled system images; no instrumentation execution or APK artifact publication.
- Exact candidate patch applied to fresh main, reverse compatibility check passed. Integrated five app source/build/test files; removed the obsolete verification-only patch/workflow and retained a normal native CI guard that fails if auth input tests are absent or skipped. Source diff, secret scan, YAML and shell checks passed. Local disposable PostgreSQL Kotlin/Socket.IO verifier: 10 tests, zero errors/failures/skips, two mailbox guards, prior socket assertions and lint passed. Native full app runtime and real email delivery not verified. Repeat CI pending for integrated commit. Next complete secure persisted account restoration and native message feature/UI parity.

### Session recovery contract and real API recreation
- Main `a27dc85` passed [integrated native CI 52657216678](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52657216678): APK 10,824,937 bytes, SHA-256 `014354eb91b8f5d741a259642239595533a1e67ea31c47ede934daa1b4319dcb`, Android lint, three app input tests and instrumentation APK compilation. [Regular CI 52657216647](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52657216647) passed.
- Optional SDK-free trusted vault interface: origin and bounded-header checks, server-confirmed account before identity activation, transient read failure keeps locked record, old durable refresh record clears before rotation, requires a new cookie, invalid/uncertain rotation fails closed, current-device revocation and local/all-session logout clear appropriately. No plaintext persistence, generated secret-bearing string representations or Android vault adapter; default memory-only caller unchanged. One active transport per vault required.
- Local isolated PostgreSQL and Kotlin/Socket.IO verifier passed 16 JVM tests, zero failures/errors/skips (six new recovery suites/cases), two mailbox safety guards and prior socket assertions; lint passed. Verified origin/header rejection without HTTP, revoked/mismatched account denial, transient 503 locked restore and rotation, active-request rotation and logout failure behavior, uncertain refresh/missing replacement rejection, clear/write failure guards, redacted record, and actual real API recreation preserving the same session ID with remote revocation and separate active login. Test-only memory vault never stores credentials on disk. No Android Keystore, device runtime, real provider or production operations. Next add encrypted Android adapter and locked startup UI with hosted pre-integration compilation.

### Android Keystore and locked startup candidate
- Main `e53d2ce` passed [integrated native CI 52658775664](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52658775664): APK 10,824,937 bytes (SHA-256 `df97faff0b3314f34b2e0f7602617b8bb030a0e90a9a4183975bc774c8209b7c`), lint, three app input tests and instrumentation APK compilation. [Regular CI 52658775759](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52658775759) also passed every step, including the real disposable API Kotlin vault regression.
- Keystore adapter and app restoration changes have been staged as an isolated source patch for hosted compilation, not shipped app runtime. The adapter uses AES-256/GCM with Android Keystore-backed generated keys, authenticated encryption, bounded binary decoding, private no-backup storage, atomic ciphertext replacement/readback and key removal/checked deletion. App startup uses one process-scoped transport/Room store, server-verified locked recovery, explicit retry or local forget (no claim of remote logout), and fails closed on storage errors. Offline queued text remains account-scoped and intentionally survives local forgetting; explicit sign-out behavior is distinct.
- The added `resumeSession()` revalidates an existing in-memory account on activity recreation and refreshes only after 401, preserving generation and vault guards. Local disposable PostgreSQL verifier passed 17 Kotlin tests (seven vault cases), zero failures/errors/skips, two mailbox guards and prior sockets/lint. The new same-process case checks server revalidation/rotation and mismatched account clearing.
- New Android instrumentation test covers encrypted file replacement/reopen, absence of fixture plaintext, tamper rejection and clearing; it is source only pending hosted compilation and actual Android execution. The staged CI checks exact base/patch hashes, native build/lint/three existing app unit tests, instrumentation APK compilation and six SDK-free protocol fixtures (one disposable API case explicitly skipped in that isolated lane; it passed locally). No emulator/device, actual Keystore or live provider claims, no credential exposure or publication.

### Integrate build-verified Android protected session recovery
- Main `ee8ec40` passed [isolated Keystore CI 52661090384](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52661090384): APK 10,841,321 bytes (SHA-256 `f73828be022baacb9f444d567ebf7a80b2eb85ef940f1776d51153d4b28038cd`), lint, three app input tests, instrumentation APK compilation and six vault protocol fixtures (only disposable API case skipped in that lane, locally verified). [Regular CI 52661090395](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52661090395) passed.
- Applied the exact patch to fresh main and reverse compatibility check passed. Integrated six tested source/test files and removed the obsolete isolated patch/workflow, leaving normal native CI and SDK-free transport gate intact. Local real disposable PostgreSQL Kotlin/Socket.IO verifier: 17 tests, zero failures/errors/skips, two mailbox guards, socket assertions and lint passed. Diff, secret scan, workflow YAML/shell checks passed. App-level Keystore adapter, locked retry/forget and same-process revalidation code compile; no actual Android device encryption, sign-in, tamper/reopen, instrumentation runtime or APK delivery verified. Integration CI pending.
- Prepared next local queued reply/review and additive Room migration candidate separately; source not shipped yet. Its transport replay tests passed against real local API; Android compile and migration runtime remain to be verified.

### Staged recoverable queued replies and queue review
- Main `abd07d6` passed [integrated native CI 52663581156](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52663581156): 10,841,321-byte debug APK (SHA-256 `d4f9004d129b9e8afad2503284f7f87ed74e761d14189efc70b4f21fe43843e9`), lint, three app input tests, instrumentation APK compilation. [Regular CI 52663581122](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52663581122) passed every step. Device execution remains unverified.
- The next native checkpoint remains an isolated patch, not active runtime. It preserves a reply's parent ID and stable idempotency key through queue retry, adds an additive Room 1->2 nullable replyToId migration (no destructive fallback), maintains account-scoped pending/review records, displays count/status and real reply previews, and supports retry of the same queued message or confirmed local-only removal. No server-copy deletion, no duplicate send or successful delivery is assumed. Styled labels expose actual receipt/edit metadata.
- Local disposable PostgreSQL Kotlin verifier ran 17 JVM tests, zero failures/errors/skips, two mailbox guards, exact socket assertions and lint. The existing local reply case now sends through queued transport, retries twice via the same key and parent and proves the same server ID/reply link; the retry-policy test confirms parent and key preservation across deferral, and rejects invalid parent IDs. No extra message or fake receipt.
- New Android instrumentation source creates a version-1 synthetic SQLite table, migrates through actual Room, checks legacy text/key with nullable parent, review/explicit retry preserving parent, account-isolated retry/discard and cleanup. It has not executed on a device. The temporary build lane applies a reviewed patch with exact eight base hashes, validates native assembly/lint/three app input tests, compiles instrumentation APK and runs three SDK-free queue policy fixtures. All patch/YAML/bash checks passed; actual candidate runtime build pending. No external provider or production data touched.

### Integrate build-verified queue review and reply replay
- Main `7288201` passed [isolated native CI 52664610773](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52664610773): APK 10,857,705 bytes, checksum `6b8169d380cda794595a09ade607ca2b45c65c3667c79431c59798125c648018`, lint, three app input tests, instrumentation APK compilation and three queue/reply JVM policy tests. [Regular CI 52664610844](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52664610844) passed.
- Applied exact patch to fresh main and reverse check passed. Integrated eight app/transport/test files, removed only obsolete candidate workflow/patch. Stable queued reply key and parent, account-bound retry/review and local-only discard, additive nullable Room migration. Final local disposable PostgreSQL API/Socket.IO verifier: 17 Kotlin tests with zero failures/errors/skips, two mailbox guards and prior socket assertions; lint succeeded. Diff, secret scan and workflow syntax checks passed. Room migration and rendered native interactions still require device execution; no APK uploaded/released, no production data.
- Next history/edit/read candidate prepared locally against exact queue source and base hash compatibility checked; 17 real local Kotlin tests and two pure history-policy tests passed. Android compilation pending, not shipped yet.
