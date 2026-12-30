# Verification ledger

**PARTIALLY COMPLETE — not production-qualified.** The latest verified feature baseline is [5d1b487b7dba016ea8f9088da69d2427c0b4f8d0](https://github.com/Anantraj24/Virexo-Chat-app/commit/5d1b487b7dba016ea8f9088da69d2427c0b4f8d0), with [web/API CI](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52814810019) and [native Android CI](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52814810020) green. See the [current release acceptance review](docs/RELEASE_READINESS.md), and the final entry below for exact test counts. The following historical entries document earlier checkpoints, not the current feature baseline.

## Initial web workspace checkpoint

- Original main: b0718d00850e33c9412ad7450c45e77bd5fa13d5.
- Clean npm install (Node 24), Prisma Client generation, repository lint, web build and 68 web unit tests passed locally. The unmodified baseline had 62 web passes and one Button timeout under contention; the same Button assertions passed in the subsequent controlled run. The bundle-size warning remains.
- The responsive workspace suite checks the browser rendering contract with isolated API fixtures. It does not prove real messaging or provider integration.
- No production migrations, manual Firebase publication or Android build were performed. The documented Render health endpoint responded 404 during baseline checking; no live health claim.
- Eight Chromium layout scenarios passed across 360×800, 390×844, 768×1024 and 1440×900 in both themes. Inbox → thread → details → Back, notification panel, long mixed-script message, and no document overflow were checked. No physical device test.
- A separate real browser smoke used two Chromium profiles, Express, Socket.IO and a disposable PostgreSQL database. The first run found HTTP 400 for a plain send with null reply ID; after the payload fix, the send returned 201, the other browser received one copy, and the sender reloaded to one stored message using refreshed cookies. No mail/Cloudinary/production services used.
- After the live-send repair, 9 targeted web regression checks, the repository lint and the final production web build passed. The earlier full API run was not green: 115 passed, 10 failed (timeouts and one resulting duplicate-fixture response), with a socket teardown timeout. The workspace checkpoint does not modify API runtime files; API baseline repair is the next checkpoint.

## Phase 02 database/test slice

- Applying the baseline to blank isolated PostgreSQL succeeded. Migration status was current and Prisma diff reported no drift. On a separate synthetic legacy database, schema comparison found no drift, mark-applied changed migration metadata only, and the same user, conversation and membership IDs remained joined.
- Cleanup guard and health suite: 11 passed. Socket suite with corrected connection waiting and cleanup: 6 passed. Auth suite in isolation with a 30-second integration budget: 15 passed, no assertions changed.
- Full API run with the default five-second per-test budget: 127 passed, 4 failed across auth and user tests; timeouts and a resulting missing-cookie fixture failure. A controlled full rerun with a 30-second integration budget is separate from the default run.
- Compose template and one-command launcher are supplied for local use. Docker/Redis runtime and a full run of the launcher have not been verified. The launcher's refusal to use an unspecified target was verified. No schema or settings changed in production.

## PostgreSQL readiness and rollback checkpoint

- Started the API with disposable loopback PostgreSQL and the baseline migration. Before interruption `/ready` returned 200. After stopping PostgreSQL it returned 503 while `/health` stayed 200. Restarting PostgreSQL restored 200 readiness without restarting the API.
- A real transaction regression inserted a synthetic conversation and membership, forced an abort, then verified that both writes rolled back and the existing test user remained.
- This is a PostgreSQL check, not a Redis test. The live Render health and readiness endpoints returned 404 before this checkpoint was pushed. No live database was accessed.
- At this checkpoint, repository lint, Prisma Client generation, production web build and 13 readiness/health/test-safety checks passed. The transaction regression passed in its own real PostgreSQL run. The web bundle-size warning remains.
- The default API run passed 133/134 and timed out in one message-pinning test at Vitest's five-second limit. A separate run against fresh disposable PostgreSQL with `npm run test -w apps/api -- --testTimeout=30000 --hookTimeout=30000 --maxWorkers=1` passed all 134; no assertions changed. The web suite passed 70/70 with one worker and the same test/hook time budget. These are local results, not a GitHub Actions or production deployment check.

## Server lifecycle checkpoint

- Disposable loopback PostgreSQL was migrated, then the test launched the actual API, confirmed readiness, connected an authenticated WebSocket and sent SIGTERM. The process exited successfully with transport and database cleanup logged, without hitting the forced shutdown deadline.
- Repository lint, Prisma generation and 14 targeted checks across lifecycle, socket, health and readiness passed. The web source was not changed. The full suites were last run at the previous checkpoint; Redis and the live Render deployment remain unverified.

## Shared HTTP rate-limit checkpoint

- With real disposable PostgreSQL and Redis, two production-mode local API processes shared the same 10-request authentication quota: five requests to each exhausted it, then both returned 429.
- Stopping Redis made both readiness endpoints and guarded login requests return 503 while liveness stayed 200. Restarting Redis restored both processes without restarting either API. The test Redis instance was nonpersistent; it did not test quota retention across Redis restarts.
- Repository lint, Prisma Client generation, three rate-limit configuration tests and 14 API lifecycle/socket/health/readiness regression checks passed locally. No production settings changed. This does not add or verify cross-instance Socket.IO fanout or distributed presence.

## Cross-instance Socket.IO checkpoint

- A real test started two API processes on fresh disposable PostgreSQL with optional Redis transport. Both stayed live but unready with Redis initially absent. After Redis started, a message written on one API reached an authenticated WebSocket on the other.
- Stopping Redis closed the socket and made readiness return 503. A message sent during the outage still persisted in PostgreSQL. After restarting Redis, a fresh connection could fetch that message in history and receive new live events without replacing either API process.
- A member removed through one API could not rejoin from the other and received no subsequent conversation message in the test. Suspended accounts are now rejected during the Socket.IO handshake, and the prior regression no longer treats a successful connection as a pass.
- Presence updates are disabled when using distributed fanout; tested real-time delivery is not durable, exactly-once, or a production capacity result. No hosting or production credentials changed.
- Lint, Prisma generation and all 18 targeted tests passed in the final run, with real disposable PostgreSQL and Redis. The full web and API suites were last run at earlier checkpoints.

## Shared V1 socket contract checkpoint

- The server accepts the existing web payload shapes and legacy room ID strings for join and leave. Contract fixture tests cover bounded IDs, optional delivery IDs and explicit validation errors.
- Real Socket.IO tests verified invalid events do not interrupt a valid session, typing does not emit before joining, and leaving clears the typing indicator. PostgreSQL confirmed an explicit delivery receipt cannot move the cursor for a nonexistent message or a message belonging to another conversation.
- Lint, Prisma generation, the production web build and 35 targeted tests passed locally, including the two-node Redis recovery test. No Android client was run, and no production settings changed.

## Direct-chat presence checkpoint

- Real Redis and PostgreSQL: the same peer connected to two API processes and remained online after one connection closed. Closing the last connection made the peer offline.
- The test also verified that hiding online status returned a null snapshot, and a Redis outage returned null while PostgreSQL chat history remained available. The snapshot became valid again after Redis restarted and the peer reconnected.
- Per-device leases expire after 36 seconds without renewal. The integration run verified normal disconnect and Redis restart, not a timed hard-kill expiry run. Distributed last-seen, group presence and production settings were not changed.
- Lint, Prisma generation, 22 targeted API tests and all 70 web unit tests passed. No browser interaction or live Render deployment was verified by this run.

## REST error contract checkpoint

- Supertest exercised normal malformed JSON, oversized JSON and unapproved origins against the actual API, checked request-ID replacement and verified private request values did not appear in 404 responses or HTTP request logs.
- Isolated Express fixtures verified internal exceptions become a generic 500, unique-record conflicts keep a stable 409, and the Redis rate-limit dependency continues to fail closed with 503. The test inputs were synthetic.
- The existing password-account and refresh suite passed as a regression check; this checkpoint does not implement new login methods, device sessions or refresh-rotation changes.
- Repository lint, Prisma Client generation, the production web build and all 38 targeted API tests passed against a disposable PostgreSQL database. This run did not retest cross-instance Redis messaging or change production configuration.

## Password-session foundation checkpoint

- Local PostgreSQL tests confirmed a one-day login keeps its original expiration through rotation and a refresh cannot outlive an expired stored session.
- Parallel requests using one test cookie produced one successful rotation and one reuse rejection; the affected refresh family was revoked, while a separate login for the same account could still refresh. A signed previous cookie successfully logged out only its own family.
- The API rejected new password sign-in and refresh for an account marked suspended. Existing access tokens and already-connected sockets are not instantly revoked by this checkpoint. No provider credentials, production data or migration changes were involved.
- Lint and Prisma Client generation passed. The combined API run passed 66 checks (20 auth, 12 email/reset, 15 authorization, 8 REST contract and 11 token utilities) and hit the existing 15-second timeout in the shutdown regression. The unchanged shutdown test passed in isolation in 12.5 seconds against fresh disposable PostgreSQL. The combined run was not fully green.

## Login-session controls checkpoint

- Local PostgreSQL tests listed only the authenticated account’s unexpired refresh families. The matching live cookie identified this browser; other-account cookies did not identify a current session. The response returned only scoped identifiers and timestamps, not credentials or hashes.
- Individual revocation blocked the selected family from refreshing and did not affect the other signed-in family. A separate account could not list or revoke the owner’s session.
- The settings panel is under Privacy & Security. No database schema or production configuration changed. This is refresh revocation only: access credentials and live sockets are not automatically terminated by this checkpoint.
- Repository lint, Prisma Client generation, 31 targeted API checks and all 72 web unit tests passed locally. The web tests include rendering the current session, revoking a different session, and retry after a load failure. No physical-device browse-through was performed.

## Session-bound HTTP and socket access checkpoint

- Actual password sign-in and refresh now issue an access credential scoped to the same refresh family. In local PostgreSQL tests, revoking a selected login caused its existing bearer request to return 401, while the other login continued to use the API.
- In a two-process Redis Socket.IO test, revocation sent on one API disconnected the selected socket on the other. The other login stayed connected and could still call the API. Revoked credentials could not initiate a new socket connection.
- Cross-server socket disconnection remains best effort when the transport is unavailable; HTTP and socket authentication still verify the stored family. Existing unbound credentials retain their original expiry and previously connected unbound sockets are not targeted. No production configuration, schema or third-party login providers changed.
- Repository lint, Prisma Client generation, and all 50 targeted API and Socket.IO tests passed, including the real disposable Redis/PostgreSQL cross-node test. There were no frontend code changes or physical-device tests in this checkpoint.

## Email-code sign-in checkpoint

- Applied the additive migration to a fresh disposable PostgreSQL database and to a disposable copy of the previous schema. Both matched the current Prisma schema without drift. The previous-schema run preserved its existing synthetic user record.
- Six synthetic mailbox tests verified disabled-provider behavior, a generic response for existing and unknown addresses, cooldown, expiration, the five-attempt limit, only one successful concurrent redemption, and invalidation after a password change. A successful redemption created a working access and refresh session.
- Repository lint, Prisma generation and all 49 targeted API tests passed, including the existing password and reset regressions. No live sender was activated or used, no production migration was run, and the feature is still disabled by default. Email-code UI and live delivery remain unverified.

## Web email-code sign-in checkpoint

- Capability is returned without configuration or cached responses; older or unreachable APIs leave the normal password form available. A rejected code retains the selected email and does not start session refresh. The resend countdown is UI feedback; the API still enforces its independent cooldown and attempt limit.
- Passed: 27 PostgreSQL-backed authentication tests, including the 7 email-code tests, and 75 web tests, including password fallback, provider failure, and a corrected code with a leading zero.
- Live provider delivery and browser-to-provider sign-in were not tested. Production settings and databases were untouched.

## Message retry transaction checkpoint

- Passed: 21 PostgreSQL-backed message tests. Three concurrent submissions of one stable key persisted exactly one message and audit; replay returned the original ID. The same key in different caller/room scopes produced separate messages.
- Fresh and synthetic prior-schema migration checks had zero Prisma drift. The legacy message kept its original IDs, text and send key. No production database was accessed or migrated.
- Repository lint, Prisma generation and whitespace checks passed. No frontend code changed. Browser retry, stable pagination and concurrent receipt ordering remain separate gates.

## Stable message history checkpoint

- Passed: eight PostgreSQL-backed message tests, including five equal-timestamp rows paged with a deleted boundary and compatibility for timestamp-only clients. Five focused web tests passed, including preservation of both continuation fields. No schema change was needed for this checkpoint.
- The web continuation merges already-loaded IDs and ignores a successful response after switching to a different conversation. Browser multi-session reconnect, scoped outbox, and receipt ordering are still open.

## Web retry payload checkpoint

- Seven focused web tests passed, including reusing the original reply ID, attachment and send key, preserving a newer draft, and rejecting a retry in another room.
- Failure retries are still in memory. Browser restart and reconnect must be verified with the future persistent outbox. No backend, production setting or database schema changed in this checkpoint.

## Receipt ordering and live web status checkpoint

- Passed: 34 focused API tests with disposable PostgreSQL, and seven focused web tests. An older delivery update and concurrent read do not replace a newer delivery timestamp. Outgoing message status updates in the web view without fetching history again.
- Lint, Prisma generation and web build passed. No schema, production database or provider was changed. Reconnect gap recovery and receipt privacy in stored snapshots are separate gates.

## Shared receipt privacy checkpoint

- Passed: 21 API tests on disposable PostgreSQL and all 80 web tests. The new privacy test turns sharing off, checks history, jump-to-message, conversation detail/list and reconnect snapshots from another member, then verifies the owner still sees their own read state and can turn sharing back on.
- The web control is under Privacy & Security. Live network/provider tests and physical-device verification remain open. No production data, provider or schema changes were made.

## Active-room transport reconnect checkpoint

- Passed: all 83 web tests, lint, web build, and one real two-browser-context Chromium test backed by a disposable PostgreSQL API. While the receiver’s socket was cut, the sender sent a message that appeared once on reconnection without a page reload. A later message arrived live and an unrelated account’s history request returned 403.
- The first browser run timed out waiting for the receiver’s composer in the shared test environment. The rerun waited for the receiver’s chat to render and verified the sender composer, actual live delivery, reconnection request and exact message counts. The test does not verify browser restart, credential expiry or a durable offline outbox.

## IndexedDB text outbox foundation

- Passed one Chromium test using real IndexedDB. Messages survived reload, identical client keys were isolated across accounts, the room filter stayed scoped, clearing one account preserved the other, and attachment payloads were rejected.
- The storage helper is not connected to sending or logout yet. This checkpoint does not verify background replay, retry backoff or Android Room.

## Offline text in the active web conversation

- Passed 83 web tests after correcting a null-scope regression. A real two-browser Chromium test verified that a text sent while offline stayed local, then delivered after reconnect. The test deliberately lost the first HTTP response after the server committed the message; retry reused its client key and the database-backed history showed exactly one message.
- This flow requires a signed-in browser and an already-open room. It is not cold-start offline access, background synchronization of all rooms, or native Android support. Attachments and voice notes still require a connection.

## Offline text after browser restart

- Passed one real Chromium restart test with a persistent synthetic sender profile and a separate authenticated recipient. The sender truly closed, retained the message and original key in IndexedDB, then replayed after opening the room. The recipient saw one bubble; the server history had one row and the successful acknowledgement removed the pending record.
- This checkpoint only adds a regression test and docs; the previous web build is unchanged. It did not test a forced browser crash, mobile Safari, Android or production.

## Three-session offline reconciliation

- Passed one Chromium regression across three sessions: one offline sender process was closed and restarted, a second login for the same sender stayed online, and a second account sent, edited and deleted messages during the gap. The reopened sender loaded the edit and deletion marker, all three sessions displayed the queued text once, and API history contained one row for that send key.
- Lint and diff checks passed. This checkpoint only changed the test and documentation. It does not cover offline cold launch, background replay across rooms, Android or live deployment.

## Attachment ingress checkpoint

- Passed 14 targeted API/error tests on disposable PostgreSQL, API build, and lint. A valid PNG reached the local test storage adapter; the API rejected a text file labeled PNG and an unrelated multipart field.
- Byte checks are a coarse type signal, not full decoding or malware scanning. Cloudinary credentials were absent; no live upload, private download authorization, or attachment cleanup was verified.

## Private upload drafts (local only)

- Passed 17 PostgreSQL-backed API tests, including owner-only draft download, revocation on lost conversation membership, expiry, discard, concurrent quota and a disabled-by-default endpoint. Lint and Prisma generation passed.
- The additive migration showed zero Prisma drift on a fresh database and on synthetic pre-existing schema/data. The legacy attachment retained its original URL, size, filename and message link.
- Drafts are not sent chat attachments yet. No cloud provider, production data, production schema or live media delivery was used.

## Local private attachment publish and delivery

- Passed 28 API tests with disposable PostgreSQL, with zero schema drift. Verified all-or-nothing claims, one attachment ID on a concurrent retry, authorized bytes for a participant, and denial after membership removal or message deletion.
- With both private media migrations omitted and private media disabled, ten legacy message and media API tests also passed. Lint and Prisma generation passed.
- This uses the local development/test provider only. Published attachment browser integration, storage cleanup, and production Cloudinary delivery are separate gates.

## Private attachment web flow (opt-in local mode)

- Passed all 83 web tests, lint, production web build, and one browser integration using two authenticated Chromium sessions and disposable PostgreSQL. The sender picked a synthetic PNG, published its private draft, and the recipient downloaded the same bytes and filename from the authenticated API.
- The legacy upload path remains the default. Cloudinary/private production storage, private inline playback, permanent storage cleanup and mobile device testing were not verified.

## Local private file cleanup

- Passed 31 API tests on disposable PostgreSQL, plus API build and lint. Deleting a message removed its local private file bytes in the same transaction. A bounded prune retained linked attachments and active drafts while clearing synthetic expired and orphaned records. The local CLI dry-run completed without deleting anything.
- No schema changes, production cleanup, scheduled retention, or Cloudinary deletion verification in this checkpoint.

## Private browser previews and recorded voice note

- Passed an opt-in two-browser Chromium test: decoded a private PNG preview, closed it, and downloaded identical bytes; recorded synthetic microphone audio with the browser, published its private draft, and opened and played it in the recipient’s chat. No user microphone, live provider, or external media asset was used.
- Audio and image preview behavior was verified locally. Video controls are present but were not exercised with a video file. PDFs remain download-only. Cloudinary and production delivery remain unverified.

## Private Cloudinary storage adapter

- Three isolated adapter tests passed, plus repository lint and the API build. Tests used SDK and fetch doubles to check authenticated upload, bounded server-side delivery, deletion, and failure handling.
- The adapter is not wired into routes. No Cloudinary credentials, provider network calls, production migrations, or deployment verification were involved.

## Private cloud storage migration

- Fresh disposable PostgreSQL migration completed with no Prisma schema drift. A separate pre-migration fixture retained its original file bytes.
- Seventeen tests passed across private attachment, private draft, media API and provider adapter suites. The new cases cover invalid storage shapes, unavailable pending uploads, rollback-safe deletion recording and a deletion delay for incomplete uploads. API lint and build passed.
- Existing routes still use local bytes when enabled. No worker, live Cloudinary calls, production migration or deployment was verified.

## Private cloud deletion processor

- Twenty-one media, private upload, adapter and deletion-queue tests passed. Four queue tests used disposable PostgreSQL with a storage double: no calls in dry-run mode, one successful claim across competing workers, delayed retry after provider failure, and no deletion when a draft still references the key.
- API lint and build passed. No recurring job, CLI for live deletion, production database activity, or provider calls were enabled.

## Opt-in private cloud routes
- 31 targeted API tests across seven suites passed, including REST error regressions, along with API lint and build.

- Provider-double integration on disposable PostgreSQL verified a committed reservation before upload, publication without revealing provider coordinates, scoped byte delivery, and revocation during an in-progress provider read. An uncertain upload result returned a sanitized 503 and left a deletion job instead of a publishable draft.
- With synthetic settings, the installed Cloudinary SDK generated the expected authenticated URL paths offline. No real Cloudinary transfer, worker registration, production database operation or live deployment was verified. Cloud storage remains off by default.

## Abandoned private cloud drafts

- Thirty-two targeted API tests passed; API lint and build passed. The expiry test checked that an abandoned cloud upload entered the deletion queue, while an active draft and a published attachment were preserved.
- The local CLI dry run returned without deletion. A separate invocation with production mode and synthetic cloud settings refused to run even against a disposable loopback database. No live cleanup or provider call was performed.

## Outbox replay from the inbox

- All 86 web tests, targeted lint, and the production Vite build passed. The three new hook tests cover reconnect, account switching, and continued replay when another conversation is denied. Vite still warns about the main chunk exceeding 500 kB uncompressed.
- Two live local Chromium scenarios passed with disposable PostgreSQL: a lost response retried with the same key, and a persistent browser profile delivered queued text from the reopened inbox before anyone opened the original chat. The latter verified exactly one server record, recipient delivery, and converged edit/deletion history across three sessions. No cold offline launch or live deployment was tested.

## Private conversation draft API

- Forty-four targeted API tests passed across ten suites; API lint and build passed. Two independently authenticated sessions shared their own saved draft while another member had a separate draft and a nonmember was denied.
- Simultaneous writes accepted one revision; stale writes and old membership scopes were rejected. A clear kept a tombstone revision. Removal of membership erased its draft. Malformed writes were rejected without publishing a message.
- Fresh disposable PostgreSQL migration completed with no Prisma schema drift. No live migration or deployment was performed. The API remains off by default and no web controls are claimed in this checkpoint.

## Private draft controls in the browser

- One real Chromium scenario with disposable PostgreSQL passed: two signed-in sessions for the same account shared a draft, a stale save preserved the current composer, and another conversation member could not see it. Clearing the synced draft did not erase unsent local text.
- Targeted lint passed. All 86 existing web tests passed in a limited-worker rerun after a timeout in an unrelated email-code test when Chromium ran concurrently. The new controls are off by default and require explicit save/load actions; automatic saving, cold offline launch, and live deployments were not tested.
- Production web builds passed both with draft sync off and with the draft controls included.

## Google identity verification boundary

- Seven targeted API tests passed, including four Google adapter cases. An ephemeral synthetic RSA fixture passed through the pinned Google SDK with an injected certificate fetch, and a token for a different audience was rejected. Nonce mismatches and invalid responses returned sanitized errors. API lint and build passed.
- No requests to Google, account linking, browser challenge, sign-in route, live credentials or deployment were used.

## Single-use Google challenges

- Seventy-five targeted API tests passed in 14 suites, plus API lint, build and disposable PostgreSQL migration without schema drift. Four challenge tests covered concurrent consumption, binding to origin/purpose/account/proof, expiry before and during verification, and bounded expiry cleanup.
- Only synthetic inputs were used. No Google request, browser cookie, sign-in endpoint, production migration or deployment was exercised.

## Opt-in Google API flow

- Eighty-one targeted API tests in 16 suites passed, along with targeted lint, API build and a fresh disposable migration without schema drift. Six new tests checked account link authorization, separate browser login using an HttpOnly proof, one-time use, missing proofs, independent account ownership, suspension, and not linking or creating accounts based on email.
- The official SDK adapter was exercised with a signed synthetic fixture; the route tests supplied a provider double and made no live Google request. The flag is off by default, and no live credentials, production migrations, or deployment were used.

## Web Google account linking and sign-in

- All 88 web tests passed, along with targeted lint and a production Vite build. The web suite verified user-initiated SDK loading, binding the server nonce, and aborting when the local account changes.
- A real Chromium run verified linking from Settings, signing in from a second browser, and refreshing the resulting Virexo session. It used synthetic Google browser and server providers, real loopback API routes and disposable PostgreSQL. No request to Google or production deployment was performed.

## Protected startup recovery

- Nine targeted web tests, targeted lint and the production Vite build passed. One Chromium case with the real local API temporarily cut refresh at startup, did not show protected controls, and restored the original Settings route after reconnect. Definitive auth rejection retained the normal sign-in path in the web tests.
- This test loaded the static frontend. It does not demonstrate a fully offline browser launch, cached chat history or a deployed production service.

## Anonymous offline app shell

- All 92 web tests, targeted lint and production builds with the option on and off passed. The off build emitted no service worker. The opt-in build applies a two-mebibyte static asset limit.
- One real persistent Chromium test loaded a production preview while signed in, closed the browser, reopened the same profile offline, and loaded a locked Settings URL without showing protected controls. Cache inspection found only the anonymous index and static build assets. On reconnect it revalidated the session against the local API and restored Settings.
- No cached API results, tokens or private history are used by this worker. This is not a test of a live deployment or physical device.

## Explicit sign-out and the local outbox

- All 92 web tests, targeted lint and the production Vite build passed. A Chromium case used a real browser IndexedDB and disposable PostgreSQL to test cancel, failed logout, keep-and-sign-out and discard-and-sign-out. A second account’s queue remained intact. The discarded text had not been delivered to the server.
- The discard option only affects this browser, after a successful explicit logout. An automatic session failure or failed logout does not clear queued messages.

## Private video verification

- The existing local Chromium private-attachment scenario passed again with a generated silent canvas WebM. It used disposable PostgreSQL and two real browser sessions. The sender staged and published the clip; the recipient decoded its 96-pixel video track, played it, closed the preview and downloaded identical bytes. Image and synthetic voice-note checks passed in the same browser scenario.
- This is a test-only change. No external media, release artifact, real Cloudinary account, physical Android device or live deployment was used.

## Nonproduction private cloud maintenance entry point

- Thirty-four targeted API tests in eight suites passed, with API lint and build. On disposable PostgreSQL, the maintenance service previewed both steps without touching storage, refused apply without a provider before changing any rows, and retired then drained a due synthetic deletion job using a storage double.
- The CLI dry-run returned zero deletions. It refused apply without storage configuration and refused production mode even when aimed at a disposable database. No scheduled worker, live storage, or production data was touched.

## Optional autosave and acknowledged-send cleanup

- All 92 web tests and targeted lint passed, and the opt-in production Vite build passed. Two real Chromium scenarios passed with disposable PostgreSQL: manual cross-device draft save/restore and optional autosave with acknowledged-send clearing plus a conflicting offline edit.
- The older device kept its typed text and stopped autosave when the server revision changed. An empty composer did not clear the remote draft by itself. No live deployment or offline chat-history cache was used.

## Default browser smoke suite repaired

- Four real Chromium checks passed against a local API and disposable PostgreSQL: registration and inbox, password login and Settings, invalid registration, and Settings sign-out with a protected-route redirect.
- The default smoke config scopes itself to these onboarding cases. Workspace, reconnect, provider and offline cases keep their dedicated configurations. The local test API rejects non-disposable databases and clears provider configuration before initialization.

## Parallel room retry smoke

- Forty-two targeted API tests passed, including a concurrent smoke across five independent rooms and ten synthetic members. Fifty overlapping send attempts produced 25 messages and 25 audit records. Recipients retrieved the correct room’s messages in order, and a different room’s account could not read them.
- This was a bounded functional check against disposable PostgreSQL. It is not a production capacity or throughput benchmark.

## Camera and attachment retry

- All 92 web tests, targeted lint, and the production Vite build passed. One real Chromium test with synthetic camera input and disposable PostgreSQL passed: capture staged a JPEG no larger than 1,280 pixels per side, disposed the camera track, retained a failed upload for retry, and delivered the decoded private preview after retry.
- The same test simulated denied camera access and confirmed the ordinary attachment picker remained available. No physical camera, personal image, live provider or deployment was used.

## Fresh install and broad local regression

A clean lockfile install (`npm ci --ignore-scripts`, 1,210 packages) and production build passed. The local full verifier passed lint, all migrations, and 222 API tests (one optional Redis-binary case skipped). The unconstrained web runner initially timed out one Google UI test on this machine; a two-worker run on the same clean install then passed all 92 tests and the web build, without changing assertions or timeouts.

### Phase 05: bounded private text fallback
The opt-in reconnection test uses Chromium, a disposable PostgreSQL database and the real local auth/socket server. It verifies text saved from a live authorized response, an injected transport failure, read-only recovery, removal on a simulated HTTP 403, a working error-state retry and clearing on sign-out. This is local verification, not evidence of production deployment.

### Phase 06: cross-history shared files
Local API cases cover stable pagination, private-only results, drafts, lost membership, deleted messages and input validation. A 390px touch-enabled Chromium context verified category filters, preview, byte-identical download and Escape dismissal against real disposable PostgreSQL and a generated synthetic PNG. This is not physical-device or live-provider verification.

### Phase 04: private bookmarks
The API regression cases cover disabled flags, account isolation, duplicate saves, deleted messages, lost membership and tied page boundaries. The browser case covers save and remove from a real signed-in inbox, a second account with a separate list, a chat deep link and Escape focus restoration. Both surfaces are off by default.

### Phase 05: late history responses
Chromium used a disposable database and a real authenticated chat to pause an old history response while receiving a newer edit and deletion over Socket.IO. Releasing the original response did not restore either old text. The existing private-cache recovery case also passed. Explicit same-room reloads now use a generation guard; out-of-order legacy delivery events cannot downgrade a read marker.

### Phase 06: upload cancellation after server receipt
A real local Chromium uploader removed a photo after the API created its private draft but before the browser got the response. The late response did not reattach it. The recipient could not fetch the unpublished draft; a subsequent photo sent normally and was the only attachment in persisted chat history. The cancelled, unclaimed server draft remains subject to the tested expiry cleanup.

### Phase 03–06 local regression
The local PostgreSQL run passed 228 API tests; one optional Redis-binary test was skipped. The web run hit one five-second timeout under the default runner. The worker limit had been in Vite's configuration, but this repository's separate Vitest configuration takes precedence. Moving the limit into the active Vitest configuration passed all 92 web tests without changing a test, assertion, or timeout. Providers remain unverified outside isolated fixtures.

Using the corrected configuration, the production Vite build passed, the workspace Chromium suite passed 10/10, and the real local onboarding/session suite passed 4/4. Workspace coverage includes inbox and details at four viewport widths in light and dark themes, outbox recovery, and actual IndexedDB text-cache storage. Separately opted-in Chromium cases verified private bookmarks, media gallery, offline recovery, out-of-order history protection, and upload cancellation. These are separate local gates; none proves a production deploy or live provider readiness.

### Phase 06: upload bounds and progress
The private-draft API rejected a mismatched image MIME and a file larger than 10 MiB without persisting either draft. Eleven private-upload, attachment and gallery API tests passed against disposable PostgreSQL. The upload progress component now uses an indeterminate native progress indicator when the byte total is unavailable. Two unit checks, targeted lint, a Vite build, and Chromium's camera-denial/retry and late-response cancellation journeys passed. This is not verification against live Cloudinary.

### Phase 07: account-bound group invitation API
The additive migration matches the Prisma schema and the existing private-upload upgrade fixture survived unchanged. Fourteen API tests passed on disposable PostgreSQL. These cover owner/admin issuance, non-manager denial, recipient binding, private group isolation, rotation, expiry, revocation, former admin denial and concurrent single-use acceptance. The recipient joins as a member and can see the same group history as a directly added member. The API flag is off by default; this is not a browser, real notification or production verification.

### Phase 07: group invitation web journey
Chromium and disposable PostgreSQL verified an owner inviting an exact username, a different account being refused, and the named account joining and opening the resulting group. The code stays out of the page URL. The web flag is off by default and must match the API flag. The web form does not send notifications or emails. Earlier codes can be invalidated by rotating them; a directory of outstanding invites is not implemented.

### Phase 07: active-group revocation
Two local Chromium journeys passed against disposable PostgreSQL. The new removal journey proved that a connected, removed member left the active group view, lost that sidebar entry and could no longer read history. The owner could still send, and the removed socket did not receive that later message. This did not exercise a multi-node Redis relay or a browser that was offline when removed.

### Phase 07: explicit group moderator role
A group owner can assign moderator, admin or member. Moderators can remove ordinary members only; they cannot edit group details, remove managers or peers, issue invites or assign roles. Removal and assignment recheck locked membership records in PostgreSQL. Fifteen affected API cases, two Chromium journeys, lint and the production Vite build passed. Persistent moderation audit, bans, and broader policy are not implemented by this checkpoint.

### Phase 07: minimal moderation audit
Successful cross-user removals and changed role assignments now record the action, room, actor, target and before/after role in the same database transaction. Denials and repeated no-op assignments add no record. Deleted accounts detach from audit events; deleting the room removes its events. Ten affected API tests passed, including account detachment. The additive migration matched Prisma and preserved the existing attachment fixture. Audit records are not exposed to clients in this checkpoint.

### Phase 07: conversation boundaries for replies and forwards
Reply references now require a visible message in the current conversation; forwarding requires access to both conversations, and message creation plus inbox update commit together. The web client sends the API's expected destination field. Nineteen API tests passed, and Chromium verified forwarding from one authorized conversation to another through the web UI. No live data was used.

### Phase 07: group announcement mode
Existing groups default to normal chat. Their owner can switch to announcements; only owners and admins can create or forward new posts while it is on. Members retain authorized read access. Eleven affected API tests passed on disposable PostgreSQL; the additive change matched Prisma. Chromium verified a live posting-rule switch, a member losing and regaining the composer, and the owner posting in the restricted mode. A separate forward regression and the web build also passed. This is not community discovery or a standalone channel hierarchy.

### Phase 08: Kotlin transport checkpoint
A Gradle 8.13 Kotlin/JVM build passed three tests (none skipped). Two synthetic HTTP tests cover origin policy, refresh rotation, logout and stable retry keys. A separate test used a real local Virexo API and disposable PostgreSQL for sign-in, inbox, idempotent text send, history and sign-out. This is not a Compose build, emulator, APK, Socket.IO, offline persistence or FCM check. See apps/android/README.md.

### Phase 07: community directory and public membership
A signed-in user can create a private or public space. Private entries are absent from other users’ discovery, details and join responses. Public membership is idempotent under concurrent joins. Twelve API tests passed on disposable PostgreSQL; a real Chromium journey created and joined a public space while keeping a private entry out of the other account’s list. The accessible modal and web build passed. API and web flags remain off by default. This checkpoint does not create community channels or private join approval workflows.

## Integrated default-mode regression (d646aeb)

- Passed locally against disposable PostgreSQL: 238 API tests, 94 web tests, 14 Chromium cases (10 fixture-backed layouts and 4 real API onboarding/settings), and 2 verification environment guard tests. One optional Redis test was skipped. Prisma generation/migrations, lint and the Vite production build completed.
- The default-mode gate does not replace opt-in feature checks. The community directory was separately tested with the API and web flags enabled. This is not proof of a live deployment, Android APK, push delivery, calls or external media.

## Community channel checkpoint

- The additive PostgreSQL migration matched the Prisma schema and preserved a synthetic pre-existing private attachment. Passed 16 focused PostgreSQL API tests and a real Chromium flow with three synthetic sign-ins: owner creates an announcement channel and posts, enrolled reader joins and receives one live message, and an outsider sees no private community or channel list. Repository lint and Vite build passed.
- This does not implement private community admission, durable community bans or deletion, channel-specific invitations, replies as threads or polls. Removing a participant from an open channel does not prohibit them from rejoining if they still belong to the community. There is no community-membership revocation UI. Provider/production migration and device testing are separate.

- GitHub Actions [run 52363169482](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52363169482) succeeded for the preceding CI commit f42e6cad20cb0fd562db3685212ec7c7212f38d1. That run does not establish a result for this later channel commit or its opt-in UI.

## Direct call lifecycle

- The preceding community channel commit f7ffb0fe51c42f1f3cf362cbce5d1b18ef74d13b passed [GitHub CI run 52364006509](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52364006509).
- Passed locally: fresh SQL migration, zero Prisma schema drift, preservation of a synthetic existing attachment during schema upgrade, Prisma generation, lint, and 32 PostgreSQL-backed API tests (6 call lifecycle plus authentication and community regressions). Simultaneous starts across overlapping conversations produced one ringing call; concurrent login acceptance selected one session. The tests exercise metadata/state, not a WebRTC connection.
- No call buttons are enabled. Signaling, media, TURN, missed-call delivery, revocation during media, disposal of ended call metadata, APK and production rollout remain separate.

## One-to-one signaling

- Passed locally: 14 PostgreSQL-backed tests including actual Socket.IO connections for a caller, callee, second callee login and unrelated account. Lifecycle notice, open-call readback, selected-session offer/answer/ICE relay after reconnect, oversized-message rejection, and logout/hangup refusal were exercised. Payloads were synthetic SDP/ICE; this did not exercise media.
- Prisma schema matched, lint and production Vite build passed. No production configuration, credentials, feature activation, browser media or real TURN connectivity were verified.

## Local browser call checkpoint

- Chromium opened real authenticated sessions, exchanged WebRTC offer/answer/ICE through the local app and played received video frames in both profiles with live audio tracks. A third account saw no ring, incoming media was not acquired until acceptance, mute/camera controls disabled their tracks, and hangup stopped both local tracks on each participant. The devices were synthetic.
- The initial run signaled successfully but gathered no ICE candidates in a cloud environment without interface enumeration. The same media assertions passed in the explicit test-only Chromium loopback mode. This proves a single-host local media path, not standard production network compatibility, audible audio quality, NAT traversal or vendor/device support.
- Lint and production builds with calls disabled and enabled passed. No TURN service, provider, production migration or production feature flag was changed.

## TURN relay checkpoint

- The preceding browser-call commit 965a438ef3f7082defbf06e2f6b01acfecba8e5b passed [GitHub CI run 52366987608](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52366987608).
- In a disposable setup, two Chromium profiles completed the media journey through a real local coturn server. WebRTC statistics proved the selected local and remote candidate types were both relay. The same test passed again with no TURN configuration, preserving the earlier direct local path. Cameras and microphones were synthetic, and the relay ran on loopback only.
- API tests cover temporary credential format, no raw secret in the response, selected-session and active-state boundaries, and bounded per-account configuration requests. Hosted/public TURN, TLS/NAT, long calls, mobile and production rollout were not verified.

## Repeatable browser and Kotlin verification

- The separate `verify:calls` command passed the two-profile Chromium media journey against real local HTTP, Socket.IO and disposable PostgreSQL. Provider credentials were excluded by the verification environment guard.
- `verify:android-transport` passed three JVM tests with no skips. One test used two synthetic accounts and the real local API to verify login, inbox, same-key send retry, stored history, and logout. This command does not compile a Compose APK or verify Room, WorkManager, Android sockets or push.
- The guarded workflow, its new scripts and the verification environment fixtures passed static validation. Hosted execution must be checked on this exact commit before reporting the new workflow as green.

- Hosted run [52369887662](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52369887662) stopped before the new browser and Kotlin stages because lint flagged undeclared Node globals in the Kotlin harness. The follow-up uses explicit Node imports and global references. The original lint failure was not an APK or transport failure; the follow-up hosted result remains to be checked.

## Private community admission

- Passed 12 focused PostgreSQL API tests including hidden private spaces, an outsider with a valid code, expiry, rotation, revocation, atomic concurrent acceptance and channel enrollment. The migration had no Prisma drift and preserved pre-existing synthetic attachment bytes.
- Passed a three-profile Chromium journey with owner, intended recipient and outsider. The outsider could not join or see the private community; the intended account redeemed the same code and saw the community. Lint and the community-enabled web build passed locally. The raw code is returned once on creation and is not stored in the database or put in the URL.
- No private-community admission is enabled by default. Users share their own code; automatic notices, private join requests, community-level member removal and bans, and production qualification are not part of this checkpoint.

## Kotlin outbox policy checkpoint

- On the exact base with private community admission, the isolated Kotlin verifier passed six tests without skips. The real local API accepted the account's queued transmission once under a repeated key, rejected a queued item for a different account before sending it, preserved stored history, and logged out. Unit cases cover retry keys, backoff, account scope, same-room ordering and conditional acknowledgement.
- The preceding admission checkpoint passed 255 backend tests (one optional Redis test skipped), 94 web tests, 14 default Chromium cases and the opt-in Chromium media journey locally. A separate Chromium test verified private invitation delivery to the intended recipient only. These checks do not establish a deployed build.
- No durable Android storage, WorkManager integration, native UI/device build, notifications, APK or production database was involved.

## Community bans and active access

- Passed 16 focused PostgreSQL API tests, additive migration drift check and synthetic legacy attachment preservation. Concurrent join/ban could not leave behind community or channel membership. A rejected ban of a channel owner left access intact until ownership can be transferred.
- Passed local Chromium against actual Socket.IO: owner confirmation removed the connected member's active channel and sidebar entry; rejoin was refused while banned; lifting a ban did not silently restore channel access. Enabled Vite build and repository lint passed.
- This checkpoint does not verify distributed revocation across multiple API nodes, device notification, production migration or release.

- Integrated local regression at this checkpoint: 259 API tests passed (one optional Redis test skipped), 94 web tests, 14 default Chromium cases, lint and Vite build. The preceding Kotlin outbox commit 07f543a6381fcf7b945e899aed10a7cc8fd054e1 passed [hosted CI](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52373839029).

## Public hosting preflight

- Read-only public observations: Firebase homepage returned HTTP 200 and its published client bundled the localhost URL for both REST and Socket.IO. The documented Render API returned HTTP 404 for liveness and readiness. No public sign-in, deployment, provider activation or migration was attempted.
- Local gate tests reject missing, loopback, unauthenticated origin-policy, missing or unready service configurations. The Firebase hook only checks and builds before any deliberate hosting deploy. See docs/hosting-release.md for staging confirmation.

## Channel thread view

- Passed 18 focused PostgreSQL API tests, including same-channel membership, pagination through identical timestamps, direct-vs-nested replies, and redaction of deleted content. Prisma reported no schema drift and pre-existing synthetic attachment bytes were unchanged.
- A real Chromium browser opened a channel thread, showed the direct reply but not another root or nested reply, sent a new reply through the normal composer, reopened the thread and found the stored result. The first browser run rejected an invalid test username during fixture creation; the username was corrected and the full flow was rerun without dropping assertions.
- Lint and the community-enabled Vite build passed. The thread view uses explicit refresh, not a separate realtime subscription. No production migration or release was performed.

- On the exact hosting-guard base, integrated local regression passed 261 API tests (one optional Redis skip), 94 web tests, 14 default Chromium cases, lint and Vite build. The previous hosting guard commit 5113049c601702a4f61e05fd1f52169c2bd6a6d9 passed [hosted CI](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52376429968).

## Push installation registration

- Passed 45 PostgreSQL API and transport-contract tests, including concurrent registration, isolation across accounts and logins, encryption scope, leaf-session logout, malformed/disabled config and the synthetic FCM contract. Migration diff matched and old synthetic private attachment bytes were preserved.
- The Kotlin verification passed with a real local API: upload a synthetic installation identifier, read just the registration state, explicitly revoke it and confirm absence. Unit checks exercise the FCM request shape without reaching Google or producing notifications.
- The initial API run exposed misconfigured push/relay returning generic 500s; explicit safe 503 contracts were added and the suites passed without weakening assertions. Default-off flags stay off outside the guarded test runner.
- No live Firebase project, credentials, delivery worker, installable APK, Android permission or real notification was verified. See docs/push-staging.md.

## Channel polls

- Local opt-in tests passed: 21 focused API cases across community checks, including one-vote-per-member concurrency, announcement posting restrictions, cross-poll option rejection and closing. The additive schema matched Prisma and synthetic private attachment bytes were preserved.
- Two actual Chromium accounts tested owner creation in an announcement channel, member voting, count refresh and owner closure. Repository lint and the enabled Vite build passed locally. Votes are stored for uniqueness; member-facing results do not expose a voter list.
- The poll dialog refreshes on request rather than using a separate realtime feed. No production changes or deployment followed this local check.

## Android wake queue

- Passed 53 focused PostgreSQL and contract tests, deliberate absence of live provider credentials, migration alignment, and preservation of the synthetic pre-existing attachment. Five tests cover real message enqueue, concurrent worker claims, read suppression, revoked sessions, backoff/pruning and an incoming message superseding a leased wake. Lint passed and the disabled dispatcher exited without sending.
- The initial test found a missing runtime import on the direct-chat path; the import was restored and the original 201 assertion plus retry regressions passed. Tests use a synthetic sender, not Firebase or an Android device.
- The worker receives generic wake data without chat contents. It is separate from the API startup and requires explicit staging configuration. Provider acceptance is not device receipt. Existing optional local verification strips provider flags and secrets.

## Phase 6–10 integrated browser gate

- The direct-message Android wake-queue checkpoint c1199277009626410c085958e85e3b24e4683e03 passed 278 API tests with one optional Redis case skipped, 94 web tests, 14 default Chromium tests, repository lint and the Vite build. These ran locally; queue delivery used a fake sender.
- The new `npm run verify:chat-products` lane ran against a fresh disposable PostgreSQL instance using tracked migrations. The first run found a selector that matched both a community title and the newer action buttons. The locator now checks the exact title for the owner; the outsider exclusion assertion still rejects any matching visible text. All **21 Chromium cases** passed on rerun with all test assertions present, covering private media, offline resume, community discovery, invitations, moderation, polls and threads.
- The local environment guard passed both tests, including rejecting non-disposable databases and overriding inherited private-media and provider flags. No outside storage provider, Web Push provider, device, or production deployment was used for the new lane. The hosted result must be checked on the resulting commit.

## Browser push subscription registry

- Verified 14 focused PostgreSQL tests across browser/Android registration and Android queue. Browser cases cover default-off gating, expired and unsupported subscriptions, public-key validation, opaque account/session-bound storage, concurrent account ownership, redacted reads and revocation on actual logout.
- The browser seal cannot be opened as an Android installation even using the same test key. The additive migration matched Prisma, and pre-existing synthetic attachment bytes were preserved.
- Registration does not request a browser permission, deliver a notification or activate a provider. Browser UI and delivery queue are a separate checkpoint.

## Browser wake delivery and Settings

- The opt-in browser dispatcher and its shared Android regression suite passed 17 focused PostgreSQL and provider-contract tests. Tests include actual committed message enqueue, duplicate-claim protection, excluded or expired browser registrations, and standards-compatible encrypted request generation without network delivery.
- Seven worker/permission contracts and a real Chromium Settings journey passed with synthetic browser permission and subscription operations. The journey verified no permission request on load, explicit consent, distinct worker scope, enrollment through API/DB, registration after reload, and revocation. Early runs found a duplicate bell/tab locator, missing provider APIs in packaged Chromium and a duplicate Axios response unwrap. All were corrected; the original enrollment and revoke assertions passed.
- The disabled dispatcher exited without sending. The enabled web bundle included its dedicated worker, and the new migration matched Prisma while preserving legacy test data. No VAPID provider, browser notification receipt, physical Android device or production deployment was exercised.

## Public entry and on-demand workspace search

- A production Vite build on the previous public-entry layout emitted a 628.91 kB entry script (200.90 kB gzip). The route-split build emitted 366.33 kB (119.77 kB gzip), about 40% lower gzip transfer for that script. These are build artifact sizes, not field performance measurements.
- The production preview sign-in page rendered in Chromium without requesting the authenticated layout, chat or search chunks. The sign-in API was represented by the anonymous local test fixture. An authenticated Chromium workspace journey separately opened search, checked focus, closed by Escape, and reopened using the keyboard shortcut.
- The workspace and search features are still included in separate chunks. This does not guarantee production caching, offline startup, a particular page load time, or an APK.

## Dec 30 continuation evidence (IST)

- Main baseline `0f725fa73deb28ec56ed646d6af6572abd5265ed` passed [hosted run 52615484862](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52615484862): 285 API tests, one optional Redis test skipped; 100 web tests, 11 workspace, 4 E2E, 1 local call, 22 chat-products, 1 browser push Chromium cases; Kotlin transport Gradle success. No native SDK build ran.
- Local Redis 7.4.12 and disposable PostgreSQL: four focused tests passed; includes the two-instance community ban while an unrelated direct message still reached the connected member. Hosted CI skipped this optional binary-dependent test.
- The [five-room workload](docs/PERFORMANCE_REPORT.md) checked all 75 accepted writes and 850 expected deliveries with no observed missing, duplicate or cross-room deliveries; the serial mode also passed. These are local short-run checks, not a production capacity guarantee.
- Recovered web checkpoints, saved-message and poll refresh changes, and SDK-free Kotlin history and cross-client tests are on main. The Compose/Room checkpoint was recovered outside main, but the app Gradle tasks could not complete and no APK or device check exists. No deployment was published.
- See [remaining work](REMAINING_WORK.md) for the current release checklist.

## Google disconnection (local)
- The docs-only `02f9a870` checkpoint passed hosted [run 52618725463](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52618725463).
- 34 targeted API tests passed against migrated disposable PostgreSQL. Unauthenticated requests, wrong passwords, unusable local password, revoked session and an unlink racing with password/session reset were rejected. Duplicate unlink is idempotent; another account's link survives; newly attempting Google login after unlink is denied. Concurrent Google sign-in may complete before unlink, and established sessions remain valid as documented.
- Six focused web unit tests passed (including invalid status and stale account handling). The extended Google fixture Chromium journey passed across three contexts, exercising a working password after Google was disconnected. API generation, web production build and lint passed. The browser fixture is manual local verification, not a hosted Google provider or Android test.

## Password recovery and account email safety (local)
- 63 distinct focused API cases passed across seven files over the final regression passes, including canonical links, token hashing, same public response payload regardless of eligibility (timestamps vary), per-account cooldown, concurrent single use, prior-session revocation, unrelated account isolation, suspended account denial, late failed delivery cleanup, and production console suppression. The real Brevo adapter was tested with isolated fetch for bounded timeout/private delivery and sanitized failure logs; no actual email service was contacted.
- 34 focused web tests passed across recovery, API recovery, validation, Button and Google suites. Wrong network/rate-limit responses now show retry feedback rather than an invented sent confirmation. Repaired an existing fullWidth prop warning in the shared Button. Password confirmation and server rejection remain visible.
- The first API test run caught a timestamp comparison in the new test; corrected the comparison to validate the common response shape and dynamic timestamp. Two bcrypt-heavy integration cases timed out under the runner’s five-second default, including on a serial rerun. Split the long cases into independent scenario-focused tests preserving the security assertions and default timeout. The first mobile browser run failed on a navigation race and desktop-only heading; added explicit HTTP sign-in verification, waited for the login route and checked the real mobile inbox instead. The rerun passed at 390 × 844. The browser uses a seeded token for a disposable account; the API mailbox run separately exercises an actually generated token. The existing synthetic Google Chromium linkage/disconnection journey also passed after the changes. API generation, lint and production web build passed. No physical device, live sender or production test.

## Distributed last-seen and privacy (local)
- The prior main `50052c3` CI passed [run 52625231894](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52625231894): 300 API tests, one optional Redis case skipped; 108 web tests, 40 Chromium cases, Kotlin transport. No Android app build.
- Final local suite: 34 API cases passed across eight files, including the previously optional actual Redis binary lane. Two logical API instances shared the same disposable Redis and PostgreSQL. Clean final-device disconnect, a surviving device, expiry fallback, independent online/last-seen permissions, unauthorized direct snapshot denial, Redis restart and existing moderation/session checks passed. The harness accelerated the lease-key expiry intentionally; it did not wait the full 36 seconds or simulate any production process crash.
- Raw presence is no longer in nested message/search/notification actors. Public profile/search use explicit fields and fail closed on malformed flags or a distributed outage. Seven web cases and the real two-context browser presence journey passed (single-instance API, no mocked API), observing Online, Last seen just now, and then hidden status. The browser journey waits for the actual refresh interval and is included in default CI. Production build, API generation and lint passed.
- Redis history retention is limited to 30 days; lost data is unknown. Abrupt loss can only retain the last observed heartbeat, not a guaranteed disconnect time. Real managed Redis, actual production and physical devices remain unverified.

## Kotlin device-session transport (local)
- Distributed-presence main checkpoint `184bd48` passed [hosted run 52627770296](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52627770296): 304 API tests, one optional Redis case skipped; 111 web tests, 41 Chromium cases and SDK-free Kotlin transport.
- 24 targeted API tests passed in disposable PostgreSQL, including a bound bearer without a cookie, a conflicting same-account cookie, account isolation and targeted/self revocation.
- All seven SDK-free Gradle tests passed without skips. The loopback protocol fixture rejects malformed session data and mismatched revoke acknowledgement; no raw refresh cookie is passed to device management. Against the actual local API, Kotlin listed its own session, rejected another account's session ID, revoked the same-account Socket.IO client, preserved the peer, revoked all its own sessions and then self-revoked a fresh login. Prior idempotent messages remained exactly-once across both independent live clients. This is transport verification only, not a native Android app, APK or physical-device test.
- Eight focused web session/recovery/Google-account tests, repository lint, Prisma client generation and production web build passed. No live credentials, provider changes or production data were used.

## Kotlin email-code sign-in (local)
- Main `cf6dde8` passed [hosted CI 52629557725](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52629557725): 305 API cases, one optional Redis skipped; 111 web cases, 41 Chromium journeys and Kotlin transport.
- 31 targeted API cases passed against disposable PostgreSQL, including existing email-code capability, expiry and attempt enforcement, password and device-session regressions. The two mailbox-boundary Node tests passed, preventing non-test/non-disposable targets and non-fixture addresses, external fetch and leftover captured files.
- The Kotlin fixture exercises real OTP issuance/verification against the local API with a synthetic mailbox at the real provider adapter boundary. It verifies a rejected other-account code, stale/cancelled attempt, wrong code, consumed-code replay, successful login, preservation of an existing session after failed verification, and sign-out removing the OTP session. The harness verifies the consumed challenge and that no challenge was issued for the unverified peer. Real provider delivery and any Android UI/APK are not verified.
- The final exact verifier run passed all eight Kotlin/JVM tests with zero skips, both mailbox guard tests, actual Socket.IO regression and the database checks above. The email attempt is an opaque reference; a forged or replaced handle is rejected before any request. Repository lint passed. Only SDK-free Kotlin and the verification harness changed; no web/Android app build was claimed.

## Kotlin message interactions (local)
- OTP baseline `46bbf3c` passed [hosted CI 52631696711](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52631696711).
- `verify:android-transport`: eight JVM tests passed, zero skipped; both synthetic mailbox guards passed. The disposable DB contains exactly three logical messages despite retries. Two independently authenticated Socket.IO sessions (same account and peer) received each of the three creates exactly once, plus one matching edit and one delete event. REST history checks show the peer's read acknowledgement, reply reference, edited text and blank deleted content; wrong-account actions, unauthorized peer edits/deletes and replies to deleted parents are rejected.
- Five focused API files (message operations, references, retries, receipts and receipt visibility): 25 tests passed. Repository ESLint and SDK-free Gradle compilation/test passed. No server or web runtime code changed, and no Compose/Room/Android app build, UI or physical-device check ran. Native offline reply replay remains open.

## Kotlin reactions, pins and saved messages (local)
- Main `6933f53` passed [hosted CI 52634493085](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52634493085) before this checkpoint.
- All eight Kotlin/JVM tests (no skips) and two synthetic mailbox guards passed. Both independent live Socket.IO clients received four reaction changes and two pin changes in exact order. A real unrelated third account received 403 for reacting/pinning and 404 for saving the private message. Two authenticated accounts tested pinner-only unpin, independent bookmarks, de-duplication of a save, paired-cursor paging, exclusion after deletion and removal observed by a second same-account login. Old messaging/session/OTP assertions remained intact.
- API operation and private bookmark suites: 19 passed in two files, including feature default-off, same-time pagination and saved-item exclusion after membership removal. Lint and SDK-free Gradle compilation/test passed. No web/API runtime changed, no Android UI, APK or physical device was verified, and the server's reaction toggle is not a network-retry-safe operation. Do not imply native cache or membership-driven UI refresh from transport evidence.

## Scoped search and receipt privacy (local)
- Main `8ba05a2` passed [hosted CI 52636555855](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52636555855).
- Five search API tests (including tied timestamp page boundaries, outsider/deleted/filter exclusion, private receipt masking) plus conversation and receipt visibility regressions: 12 passed in three files. The earlier unused-variable lint warning was resolved with an explicit public-field allowlist, and the final API tests and isolated Kotlin harness were rerun.
- All eight Kotlin/JVM tests (no skips), two synthetic mailbox guards and two independent socket-session regression checks passed against disposable PostgreSQL/API. Kotlin read three messages in separate pages, checked no-result encoded search, found a private group only as a member and public user identity, rejected stale account search, and excluded deleted messages. An unrelated third account could not find private group or message content by global or scoped search.
- Repository lint, Prisma generation and production web build passed. The additive paired cursor supports timestamp-only legacy callers but only paired callers avoid tied-timestamp skips. No Android app or UI was compiled and no public deployment was verified.

## Direct-chat admission and privacy updates (local)
- Search baseline `d8283a8` passed [hosted CI 52639287896](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52639287896).
- Four API files, 20 tests passed. New privacy cases cover opt-out versus existing/outgoing chats, shared joined channel (not ordinary group), stale/missing community or channel membership, ban exclusion, reciprocal creation under one pair ID, concurrent privacy restriction, suspended/nonexistent/self recipient, and concurrent partial writes. No schema migration was required.
- Two real local Chromium tests passed: existing settings/sign-out plus separate sender/recipient contexts, mobile settings at 390×844, real PATCH acknowledgement and sender denial followed by real success after preference change. No page errors. Production Vite build, Prisma generation and repo lint passed.
- Final exact Kotlin/JVM run: eight tests, zero skips, two guarded mailbox tests and prior two independent socket-session assertions passed. Verified same-pair reopen, protected account denial, wrong composing-account rejection, and allowed outgoing create/retry; no native app/UI, Android SDK/APK, physical device, or deployed service verification. Existing direct chats intentionally remain accessible; no friendship or individual blocking system was introduced.

## Native-compatible private media (local)
- The direct-chat privacy main checkpoint `6d93b7d` passed [hosted CI 52642032249](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52642032249).
- Fifteen tests passed across private upload, private attachment and media API suites (including server scope, expiry, duplicate claim, membership removal and cleanup). Repo lint passed; web/API runtime unchanged.
- Final exact local SDK-free Gradle/Node verifier passed all nine JVM tests without skips, two mailbox guards and the actual loopback PostgreSQL/API and independent socket assertions. Synthetic PNG upload, bytes owner preview, unclaimed discard, forged and cross-account draft refusal, magic-byte mismatch, local oversize denial, stable retry of claimed ticket, peer-only download, outsider/deleted-message denial and blank deleted media history were exercised. Both live sockets saw four logical creations exactly once, including the media send, and the media/reply deletions in the actual operation order. A separate protocol fixture verified expired-token refresh and no redirect follow, MIME/size mismatch and invalid path rejection.
- First harness socket expectation listed the two explicit deletions in reverse operation order; it failed as designed, the order was corrected without dropping event assertions. Newly added unit fixture then had a compile-time nullability inference mismatch; supplied the explicit header-list type and reran the full harness successfully. This is transport evidence only. In-memory bounded transfers are not streaming, Android UI, live provider delivery, background uploads, physical device permissions, cancellation/progress or APK verification.

## Serialized group lifecycle and Kotlin management (local)
- Prior main `3453cbf` passed [hosted CI 52644209429](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52644209429).
- Six focused API suites passed all 25 tests. New fixtures enforce a single owner on competing transfers, owner leave versus transfer, concurrent final leaves, direct-pair preservation, duplicate member additions and PUT role permissions/audit idempotency. Existing invitation, role, ban and conversation suites passed. The server rejects new group members that are suspended; no schema migration was needed.
- Nine SDK-free Kotlin/JVM tests, two mailbox guards and the independent socket regression harness passed with no skips. Actual synthetic group create, add, role assignment, outsider/wrong-account/role denial, removal and history denial, transfer, new owner leave/promotion, last member leave/deletion, and direct leave denial passed.
- Two Chromium cases passed on the final code with the real local chat-products flags: community moderation and ordinary group removal closes the removed member's active chat while their direct chat still receives a message. The first attempt omitted local feature/CORS configuration (404 and connection lock); corrected runner configuration and verified without weakening assertions. Lint, Prisma generation and production web build passed. No native UI/APK, Android realtime consumption, production data or external service was exercised.

## Native-compatible community and channel transport (local)
- Group lifecycle main baseline `715c47a` passed [hosted CI 52646395672](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52646395672).
- Five API suites passed all 18 tests for community discovery, channel admission, owner-only scoped invitations, bans, threads and polls. Repository lint and final SDK-free Gradle compilation passed; no API/web runtime changed.
- Ten JVM tests passed without skips, both mailbox guards and previous live socket checks passed. A real local owner, peer and outsider exercise private/public directory paging, separate enrollment, posting permission, ban/rejoin, revoked channel access with direct chat still readable, unban without restoration, invite ownership/revocation/single use and private channel enrollment. The separate disabled-protocol test rejects 404 as unavailable and excludes a malformed private result without membership; it rejects a stale account before another request. No native UI or APK, physical device, persistent device cache, or external provider verified.

## CI directory fixture correction and isolated native verification (local)
- Hosted [52647824177](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52647824177) failed the Kotlin directory page assertion in `LocalBackendTest.kt:219` after all preceding web/API/Chromium stages succeeded. The hosted disposable DB already contained prior public communities; the local verifier had assumed two total visible spaces. The corrected harness seeds a populated directory, snapshots all prior public IDs from the disposable database, and checks complete one-row pagination against the exact expected sets for owner and outsider, including absence of prior private spaces, cursor boundaries and no duplicates. The full local verifier passed ten JVM tests with zero skips, two mailbox guards and the independent socket assertions. Repo lint passed.
- The isolated native candidate patch is derived from recovered source `df10ae0`, adds only the candidate app and opt-in settings including preinstalled Build Tools 35.0.0 and SDK download disabled. Applied in a temporary fresh checkout; patch hash/base and workflow YAML/shell syntax verified. The actual hosted lane uses the standard public-repository runner with installed SDK/JDK and existing license checks. Native compilation, lint, unit and instrumentation APK tasks are **pending**, not passed. No SDK installation, terms acceptance, release publishing or artifact upload.

## Hosted native build memory retry
- Main `2036af9`: [regular CI 52650158410](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52650158410) passed every job step, including the previously failing populated-directory Kotlin test. [Native CI 52650158398](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52650158398) passed installed JDK/SDK/license and patch checks, resolved dependencies, and reached resource compilation and Kotlin stubs. D8 failed at `:app:mergeExtDexDebug` with Java heap exhaustion; no APK/lint/instrumentation success is claimed. The candidate patch is unchanged. Retry with a 3 GiB heap and two workers; split APK assembly from lint/test compilation, logging checksum and bytes immediately after assembly. No SDK installation, new terms, paid runner, artifact upload or runtime changes. Retry pending.

## Integrate verified native Compose/Room app
- Main `e8608de` passed [web/API/Chromium/SDK-free Kotlin CI 52651637299](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52651637299) and [native CI 52651637249](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52651637249). Actual debug assembly produced 10,792,169 bytes, SHA-256 `cf63aef86100d1298e9617b9c6c8f691b91672214c6024676b2ff11b85d46262`; Android lint passed; instrumentation APK compiled and exists. App JVM unit-test task reported NO-SOURCE, no device/Room instrumentation runtime. Existing SDK licenses checked without accepting new terms.
- Applied the exact verified patch to fresh main; reverse compatibility check confirms the same source. Integrated opt-in `:app` module, kept all newer transport code and default SDK-free lane unchanged, removed our obsolete patch, switched hosted lane to direct compile with preinstalled SDK guard and bounded heap. YAML/shell checks, diff/credential scan and SDK-free regression passed. Real disposable PostgreSQL Kotlin verifier: 10 JVM tests, 0 failures/errors/skips, two synthetic mailbox guards and prior live-socket assertions. Native CI on integrated main must repeat the build. No APK artifact upload, production data or service changes. Next implement native session restoration and device-level checks; this is a basic native client, not feature parity or release readiness.

## Native integration confirmed; staged auth UI verification
- Main `535069d` passed [native CI 52653488496](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52653488496) (debug APK 10,792,169 bytes, SHA-256 `bd7a49b044c146913e07429f9a3e26eaa0085a6a88e445e8d88266a177c16650`, lint, instrumentation APK compilation; app unit task NO-SOURCE; no device execution) and [web/API CI 52653488525](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52653488525), including local Kotlin transport and browser lanes.
- Native email-code and linked-device UI changes are staged as a reviewed patch, not active app code: capability check, password fallback, normalized email, six ASCII digits, monotonic resend cooldown, generic provider acknowledgement, cancellation and invalid/expired code state. Linked sign-in list, current-device identification, explicit remote/all-device sign-out confirmation, actual server acknowledgement, and revalidation reuse verified transport contracts. No Google SDK, Keystore persistence, live email, native device test or APK publication added.
- Pure Kotlin input policy test sources ran in an isolated SDK-free JVM project: 3 passed, zero errors/failures/skips. The separate hosted candidate lane verifies exact base/patch, real debug assembly, Android lint, the three real app unit tests and test APK compilation; additionally reports existing emulator/system image/KVM availability without installing anything. Native candidate CI pending. Existing integrated app runtime is unchanged.

## Native email-code and linked-device UI integration
- Main `5caca5e` passed [candidate native CI 52655145513](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52655145513): debug APK 10,824,937 bytes, SHA-256 `812ea5a0b51fd313cf962e69c5fa1fa6b97356227186485788b4791c5d3e4bef`, lint, three actual app unit tests and instrumentation APK compilation. [Web/API/Chromium/Kotlin CI 52655145523](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52655145523) also passed. Hosted runner lacked accessible KVM and preinstalled system images; no instrumentation execution or APK artifact publication.
- Exact candidate patch applied to fresh main, reverse compatibility check passed. Integrated five app source/build/test files; removed the obsolete verification-only patch/workflow and retained a normal native CI guard that fails if auth input tests are absent or skipped. Source diff, secret scan, YAML and shell checks passed. Local disposable PostgreSQL Kotlin/Socket.IO verifier: 10 tests, zero errors/failures/skips, two mailbox guards, prior socket assertions and lint passed. Native full app runtime and real email delivery not verified. Repeat CI pending for integrated commit. Next complete secure persisted account restoration and native message feature/UI parity.

## Session recovery contract and real API recreation
- Main `a27dc85` passed [integrated native CI 52657216678](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52657216678): APK 10,824,937 bytes, SHA-256 `014354eb91b8f5d741a259642239595533a1e67ea31c47ede934daa1b4319dcb`, Android lint, three app input tests and instrumentation APK compilation. [Regular CI 52657216647](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52657216647) passed.
- Optional SDK-free trusted vault interface: origin and bounded-header checks, server-confirmed account before identity activation, transient read failure keeps locked record, old durable refresh record clears before rotation, requires a new cookie, invalid/uncertain rotation fails closed, current-device revocation and local/all-session logout clear appropriately. No plaintext persistence, generated secret-bearing string representations or Android vault adapter; default memory-only caller unchanged. One active transport per vault required.
- Local isolated PostgreSQL and Kotlin/Socket.IO verifier passed 16 JVM tests, zero failures/errors/skips (six new recovery suites/cases), two mailbox safety guards and prior socket assertions; lint passed. Verified origin/header rejection without HTTP, revoked/mismatched account denial, transient 503 locked restore and rotation, active-request rotation and logout failure behavior, uncertain refresh/missing replacement rejection, clear/write failure guards, redacted record, and actual real API recreation preserving the same session ID with remote revocation and separate active login. Test-only memory vault never stores credentials on disk. No Android Keystore, device runtime, real provider or production operations. Next add encrypted Android adapter and locked startup UI with hosted pre-integration compilation.

## Android Keystore and locked startup candidate
- Main `e53d2ce` passed [integrated native CI 52658775664](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52658775664): APK 10,824,937 bytes (SHA-256 `df97faff0b3314f34b2e0f7602617b8bb030a0e90a9a4183975bc774c8209b7c`), lint, three app input tests and instrumentation APK compilation. [Regular CI 52658775759](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52658775759) also passed every step, including the real disposable API Kotlin vault regression.
- Keystore adapter and app restoration changes have been staged as an isolated source patch for hosted compilation, not shipped app runtime. The adapter uses AES-256/GCM with Android Keystore-backed generated keys, authenticated encryption, bounded binary decoding, private no-backup storage, atomic ciphertext replacement/readback and key removal/checked deletion. App startup uses one process-scoped transport/Room store, server-verified locked recovery, explicit retry or local forget (no claim of remote logout), and fails closed on storage errors. Offline queued text remains account-scoped and intentionally survives local forgetting; explicit sign-out behavior is distinct.
- The added `resumeSession()` revalidates an existing in-memory account on activity recreation and refreshes only after 401, preserving generation and vault guards. Local disposable PostgreSQL verifier passed 17 Kotlin tests (seven vault cases), zero failures/errors/skips, two mailbox guards and prior sockets/lint. The new same-process case checks server revalidation/rotation and mismatched account clearing.
- New Android instrumentation test covers encrypted file replacement/reopen, absence of fixture plaintext, tamper rejection and clearing; it is source only pending hosted compilation and actual Android execution. The staged CI checks exact base/patch hashes, native build/lint/three existing app unit tests, instrumentation APK compilation and six SDK-free protocol fixtures (one disposable API case explicitly skipped in that isolated lane; it passed locally). No emulator/device, actual Keystore or live provider claims, no credential exposure or publication.

## Integrate build-verified Android protected session recovery
- Main `ee8ec40` passed [isolated Keystore CI 52661090384](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52661090384): APK 10,841,321 bytes (SHA-256 `f73828be022baacb9f444d567ebf7a80b2eb85ef940f1776d51153d4b28038cd`), lint, three app input tests, instrumentation APK compilation and six vault protocol fixtures (only disposable API case skipped in that lane, locally verified). [Regular CI 52661090395](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52661090395) passed.
- Applied the exact patch to fresh main and reverse compatibility check passed. Integrated six tested source/test files and removed the obsolete isolated patch/workflow, leaving normal native CI and SDK-free transport gate intact. Local real disposable PostgreSQL Kotlin/Socket.IO verifier: 17 tests, zero failures/errors/skips, two mailbox guards, socket assertions and lint passed. Diff, secret scan, workflow YAML/shell checks passed. App-level Keystore adapter, locked retry/forget and same-process revalidation code compile; no actual Android device encryption, sign-in, tamper/reopen, instrumentation runtime or APK delivery verified. Integration CI pending.
- Prepared next local queued reply/review and additive Room migration candidate separately; source not shipped yet. Its transport replay tests passed against real local API; Android compile and migration runtime remain to be verified.

## Staged recoverable queued replies and queue review
- Main `abd07d6` passed [integrated native CI 52663581156](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52663581156): 10,841,321-byte debug APK (SHA-256 `d4f9004d129b9e8afad2503284f7f87ed74e761d14189efc70b4f21fe43843e9`), lint, three app input tests, instrumentation APK compilation. [Regular CI 52663581122](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52663581122) passed every step. Device execution remains unverified.
- The next native checkpoint remains an isolated patch, not active runtime. It preserves a reply's parent ID and stable idempotency key through queue retry, adds an additive Room 1->2 nullable replyToId migration (no destructive fallback), maintains account-scoped pending/review records, displays count/status and real reply previews, and supports retry of the same queued message or confirmed local-only removal. No server-copy deletion, no duplicate send or successful delivery is assumed. Styled labels expose actual receipt/edit metadata.
- Local disposable PostgreSQL Kotlin verifier ran 17 JVM tests, zero failures/errors/skips, two mailbox guards, exact socket assertions and lint. The existing local reply case now sends through queued transport, retries twice via the same key and parent and proves the same server ID/reply link; the retry-policy test confirms parent and key preservation across deferral, and rejects invalid parent IDs. No extra message or fake receipt.
- New Android instrumentation source creates a version-1 synthetic SQLite table, migrates through actual Room, checks legacy text/key with nullable parent, review/explicit retry preserving parent, account-isolated retry/discard and cleanup. It has not executed on a device. The temporary build lane applies a reviewed patch with exact eight base hashes, validates native assembly/lint/three app input tests, compiles instrumentation APK and runs three SDK-free queue policy fixtures. All patch/YAML/bash checks passed; actual candidate runtime build pending. No external provider or production data touched.

## Integrate build-verified queue review and reply replay
- Main `7288201` passed [isolated native CI 52664610773](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52664610773): APK 10,857,705 bytes, checksum `6b8169d380cda794595a09ade607ca2b45c65c3667c79431c59798125c648018`, lint, three app input tests, instrumentation APK compilation and three queue/reply JVM policy tests. [Regular CI 52664610844](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52664610844) passed.
- Applied exact patch to fresh main and reverse check passed. Integrated eight app/transport/test files, removed only obsolete candidate workflow/patch. Stable queued reply key and parent, account-bound retry/review and local-only discard, additive nullable Room migration. Final local disposable PostgreSQL API/Socket.IO verifier: 17 Kotlin tests with zero failures/errors/skips, two mailbox guards and prior socket assertions; lint succeeded. Diff, secret scan and workflow syntax checks passed. Room migration and rendered native interactions still require device execution; no APK uploaded/released, no production data.
- Next history/edit/read candidate prepared locally against exact queue source and base hash compatibility checked; 17 real local Kotlin tests and two pure history-policy tests passed. Android compilation pending, not shipped yet.

## Staged native conversation history and message controls
- Main `3bd990a` passed [integrated native CI 52665675393](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52665675393): APK 10,857,705 bytes (SHA-256 `b528236e1a4c20f7d9ed8e963062b47cfb0d5bee327f23d6ccf29a24a5626a18`), lint, three app input tests and instrumentation APK compilation. [Regular CI 52665675390](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52665675390) passed every step. Device runtime remains unverified.
- Candidate source is isolated, not shipped. Account-bound history requests preserve timestamp/ID boundaries, validate page size and duplicate IDs, real sender/time/unread metadata, correct direct partner labels and role-derived announcement posting permission via current member details. A fresh latest-page refresh replaces older stale pages and reply previews; earlier-page prepending rejects overlap and stalled cursors. Native explicit mark-read, edit and delete-for-everyone confirmations use real API mutations and permission checks; denied operations revalidate membership or clear inaccessible content. Chat bubbles use role-aware alignment, actual sender and receipt metadata and latest-page positioning.
- Real local disposable PostgreSQL Kotlin verifier passed 17 tests (zero failures/errors/skips), two synthetic mailbox guards, exact independent socket assertions and lint. Checks cover actual direct peer label, message sender/time/unread, wrong-account history denial, owner/member announcement posting access, existing reply and message mutation behavior. Two pure Kotlin HistoryWindow unit tests passed in an isolated SDK-free copy, rejecting duplicate/stale pages.
- Exact candidate patch and six file base compatibility checked; hosted verification lane will compile native debug/lint/test APK and require the two actual app history tests plus three auth input tests. Native UI and device execution remain unverified; no external service or production data used.

## Integrate build-verified native conversation history and message controls
- Main `45832e5` passed [isolated history CI 52666619899](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52666619899): debug APK 10,890,473 bytes (SHA-256 `4c2bac3b70cadce3d97c5b855ec6ebfd0b00f96d274c421ff67f072afcae3d24`), lint, three actual auth and two history-window app unit tests, instrumentation APK compilation. [Regular CI 52666619957](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52666619957) passed every step.
- Exact reviewed patch applied to fresh main, reverse compatibility check passed. Removed only the obsolete patch and isolated workflow; normal Android CI now requires the history-window tests. Native history pagination, real timestamps/unread counts, explicit mark-read and edit/delete are build-verified. Device interactions and instrumentation execution remain unverified. Integrated CI pending.
- Final integrated local disposable PostgreSQL/Socket.IO transport verification passed 17 Kotlin tests, zero failures/errors/skips, two synthetic mailbox guards and lint. Workflow YAML/shell and staged diff/secret checks passed.

## Stage native people directory and direct/group chat creation
- Integrated native history build [52668843140](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52668843140) passed at main `aac0cf7`: APK 10,890,473 bytes (SHA-256 `3f70979f0117eda96c1ece066634f3402554eb0b0ab19659627f4227981e55ef`), lint, three auth and two history app unit tests, instrumentation APK compilation. Device execution remains unverified.
- Isolated candidate adds real authenticated user lookup, direct conversation reuse/creation and group creation with selected members, name and optional description. Selection remains bounded, deduplicated and account-scoped. Group creation is explicitly confirmed; an uncertain result requires an inbox refresh instead of blindly repeating a non-idempotent request. No fake contacts or success responses.
- Two history-window and three people-selection source tests passed in the local SDK-free JVM fixture. Existing API transport tests cover the actual direct/group API. Exact patch checked against fresh main, reverse-checked and removed from runtime source; CI validates base hashes, patch digest, native assembly, lint, actual app unit tests and instrumentation APK compilation. Android UI runtime and device tests remain unverified. No app publication or external provider changes.
- Integrated history checkpoint [regular CI 52668843108](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52668843108) passed every step.

## Integrate build-verified native people directory and group creation
- Main `f3f4cb8` passed [native candidate CI 52670205155](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52670205155): APK 10,923,241 bytes (SHA-256 `73358954c72aa27dcc090fde84cdb3b87dc01276c0dca04c56f86528bbf6dcde`), lint, three auth, two history and three people-selection app unit tests, instrumentation APK compilation. [Regular CI 52670205084](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52670205084) passed every step.
- Applied the exact patch to fresh main, reverse compatibility verified, removed only the obsolete isolated workflow/patch and added actual people-selection test guard to normal native CI. Account-bound search and direct/group creation UI now build-verified; ambiguous group creation requires refresh before retry. Actual Android interaction and device testing remain unverified. Integrated CI pending.
- Final integrated isolated PostgreSQL and Socket.IO verifier passed 17 Kotlin tests, zero failures/errors/skips, two synthetic mailbox guards and lint. YAML/shell and staged diff/secret scan passed.

## Stage native foreground realtime transport and reconnect
- Integrated people directory native CI [52671663493](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52671663493) passed: APK 10,923,241 bytes (SHA-256 `406bee6757be2a246e1239e26aa4370032e91d45467cddcd465917775624fbf5`), lint, three auth, two history and three people-selection actual app tests, instrumentation APK compilation. Device execution remains unverified.
- Isolated candidate uses compatible Socket.IO Java client 2.1.2 and OkHttp 4.12.0; validates a fresh bearer session against the same origin and account, uses guarded connection generations, joins rooms, sends typing and delivery acknowledgments, and closes revoked sessions. Android foreground integration revalidates REST history on events, reconnects with bounded backoff and new bearer, deduplicates delivery acknowledgments, drains the due outbox, and clears memberships/account state when access is revoked. Connection status is real, not a fake indicator.
- Real local disposable PostgreSQL/Socket.IO transport verification passed 18 Kotlin tests with zero failures/errors/skips; three live Kotlin socket clients verified authorized room join and outsider denial, typing start/stop, exact stable-key replay (one message event per recipient), delivered receipt, explicit disconnect, missed-history recovery, fresh reconnect, access revocation and session revocation. Two synthetic mailbox guards, exact independent socket checks and lint also passed. Native UI execution remains untested; local JVM clients are not Android device evidence.
- Patch compatibility, exact base hashes, YAML/bash parsing and review passed. Candidate workflow checks native debug build/lint, actual app unit tests and instrumentation APK compilation in the disposable runner. No production data, provider credentials, device runtime or app publication.
- Integrated people-directory [regular CI 52671664036](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52671664036) passed every step.

## Integrate build-verified native foreground realtime connection
- Main `c483c6c` [isolated native CI 52672752983](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52672752983) passed APK 11,538,542 bytes (SHA-256 `2939978b194f7ac433a986693ce7daa2b9818e4c601f0af6b704bf7755b57475`), lint, three auth, two history, three people app unit tests and instrumentation APK compilation. [Regular CI 52672753160](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52672753160) passed all steps.
- Integrated exact reviewed patch, reverse check passed; removed only obsolete isolated workflow and patch, added guard to normal Android build workflow. Foreground lifecycle, actual Socket.IO transport, account/session guards, reconnect backoff, missed-history reconciliation, room invalidation, typing and delivery acknowledgments are now native build-verified. No actual Android device or public-network runtime claims. Integrated CI pending.
- Final integrated disposable PostgreSQL/Socket.IO verifier passed 18 real Kotlin tests, zero failures/errors/skips, two mailbox guards and exact independent socket assertions/lint. The three-client live transport reconnect/revocation case ran; no actual Android runtime was executed. Workflow YAML/bash and staged diff/secret checks passed.

## Native private attachment candidate
- Realtime integrated [native CI 52674655284](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52674655284) and [regular CI 52674655306](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52674655306) passed. Debug APK SHA-256 f37b9c9cae4ab6e9e2c9b6409ee6120918c3aba87778eb46a029f76777f2e6fa was measured in runner; no APK publication or device execution.
- Isolated attachment source patch bf7a4671c8a739b5d0c6ab4939982b64eb3c7b7fb813634f9b0a243140d9106b passes exact source compatibility and 13 SDK-free policy tests, including eight new media tests; Android CI pending. No native runtime or live provider claim.

## Integrated Android private attachments
- Isolated [native CI 52676706040](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52676706040), APK 11,554,926 bytes SHA-256 5cba499e8868a6fb922967ff3397150a855a2b5e244f03964817d2c95a85b3f1, lint, 16 actual app unit tests and compiled instrumentation APK passed. [Regular CI 52676706065](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52676706065) passed all steps. Applied the exact candidate source, verified reverse compatibility, removed obsolete candidate files and added normal CI guards. Integrated CI and physical-device tests remain pending. APK was not published or delivered.
- Integrated local 18 actual Kotlin tests, two synthetic mailbox guards and lint passed; zero failures/errors/skips in Kotlin reports.

## Native message tools candidate
- Integrated private media [Android CI 52678177309](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52678177309), APK SHA-256 a61cb0399be7c9e466139a134606c1d4f429deae6b1b66970da83ac4025f8204, lint, 16 actual app unit tests and instrumentation APK compilation, plus [regular CI 52678177396](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52678177396) passed.
- Exact isolated reaction, pin, bookmark and search source patch 94ce155a279e54efa7ced240c18777d4dce8c63ff7a1c27ad2550fe2152e26c4 passes forward/reverse compatibility, 18 local integration tests and 17 SDK-free app policy tests. Native build pending; no physical-device or real provider claim.

## Integrated Android message tools
- Isolated [native CI 52679222687](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52679222687) passed APK 11,604,078 bytes SHA-256 b5ef29ecca97065ffab9e9ce42e30c10049d864aca1bb5c501d8019442849f80, lint, 20 actual app unit tests and compiled instrumentation APK. [Regular CI 52679222604](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52679222604) passed all steps. Exact reviewed source integrated; no published/delivered APK or Android device execution.
- Integrated local regression: 18 actual Kotlin/Socket.IO tests passed, zero failures/errors/skips; two mailbox guards and lint passed.

## Account-scoped authenticated operation rate limits
- Exact reviewed patch 02656258b7b451862e0f6c61aab7691ec2cc128fcf25ee9ff3a4ba4bd63ef16f integrated after 30 targeted disposable database tests, four repeated focused tests, lint and generated client import. Full local suite interrupted; integrated CI pending. Account buckets separate normal actions from auth quota and keep Redis failure closed. Global 300 requests/5 minutes/IP remains a shared-NAT constraint; no live load claim.

## Native community tools candidate
- Account-rate correction [regular CI 52682954582](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52682954582) passed on main fcbb8ec. Shared-NAT staging capacity remains unverified.
- Exact isolated native community patch 74bbd16619539a583ffda1d94df3b439b2ce77aa219f092ee40695eb5f5fcf77 passes 18 local real disposable Kotlin/Socket.IO tests including 26 replies and 21 polls, 25 SDK-free app policy tests, forward/reverse source compatibility, workflow YAML/bash syntax and diff review. Android candidate build/policy execution pending. No provider or physical device evidence.

## Integrated native community and channel tools
- [Isolated Android CI 52684667034](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52684667034): APK 11,767,918 bytes SHA-256 7ccfe989c2f278eacd2645d34285beaaffa1797c6bbaafe113029d105fed5b2f, lint, 28 app tests and instrumented APK compilation passed. [Regular CI 52684667033](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52684667033) passed; exact integrated source passed 18 local Kotlin tests, two mailbox guards and lint. No native physical-device operation or APK publication.

## Native background text work candidate
- Integrated [community Android CI 52687093858](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52687093858) and [regular CI 52687093865](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52687093865) passed; APK SHA-256 c7201dc00f4ac02c549c23f6b0cb6ce6251f4173f524a6e714cff363ad0f5c88. No device run.
- Isolated patch 90b849e6b16475306b0a1c831d92a93986280c9291818d38701724c9395eafe1 passes 19 actual local integration/unit tests and exact patch compatibility. The WorkManager Android build and instrumentation compilation are pending, not evidence of a device reboot or background send.

## Integrated WorkManager text queue
- [Isolated native build 52688883728](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52688883728) passed assembly, lint, 28 app unit tests and instrumentation compilation; APK 12,065,379 bytes SHA-256 71cf1541eae78da52b6ed1fe149beb34267793335b303a726c9c5a71c2d3c542. [Regular CI 52688883615](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52688883615) passed all checks. This is compile/test evidence, not real background execution, reboot recovery, or device delivery.
- Exact integrated local disposable database/socket verification: 19 Kotlin tests passed with zero failures/errors/skips, two mailbox fixtures and lint passed.

- Integrated WorkManager [native CI 52690564484](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52690564484) passed at 0a0956d: 12,065,379-byte debug APK SHA-256 03376f98957022652f6d66374c13bb567a9a43c15fd8584a722a013a466ddf9f, lint, 28 app unit tests and instrumentation compilation. No device run.

## Native Google backend
- Exact server patch 1343f55313939a04f5437beca7e342b824754c08bdce5ee9e3a2409cb88460ae passed 22/22 targeted disposable PostgreSQL tests (4 files) on the fresh base with a local `--testTimeout=20000`. Two prior 21/22 reruns had independent 5-second runner timeouts in existing browser/linkage race tests, without an assertion failure. No test assertions or default CI budget modified; target lint passed. Provider verification was simulated in tests, not live Google sign-in.

- Integrated WorkManager [regular CI 52690564477](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52690564477) passed all steps. The isolated Google backend fixture tests use synthetic identity verification; a live OAuth flow remains unverified.

## Integrated native Google candidate
- Backend [regular CI 52691722770](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52691722770) passed at 9f63b67. Native candidate [Android CI 52693562192](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52693562192) passed debug assembly, lint, 28 app unit checks, and instrumentation APK compilation. APK 14,221,965 bytes SHA-256 9c6464c635f4254c7bd85695ac804682e03da9e09bd3ae6b256154852cbc6c1c. [Regular CI 52693562107](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52693562107) passed. No genuine Google account, physical device or Android credential picker tested.
- Exact integrated source disposable local transport: 20 Kotlin tests passed with zero failures/errors/skips, two mailbox guards and lint; no actual Android device or Google provider.

- Integrated Google native [Android CI 52694846205](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52694846205) passed at d925a79: APK 14,221,965 bytes, SHA-256 4a78508dab87c53f0fecbdc0ebf2b64d50e23ae165013716685ade984c35695a; lint, 28 app tests and instrumentation APK compilation passed. No OAuth/device testing.

## Native push backend
- Fresh-base 21/21 targeted real disposable PostgreSQL and mocked-provider tests across six files passed; targeted lint passed. The FCM HTTP payload test confirms generic data-only delivery parameters, not a live notification or actual device token. Both registration routes use separate account-limited mutation buckets; no new external services enabled.

- Integrated native Google [regular CI 52694846253](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52694846253) passed all steps. Native FCM isolated candidate exact source passed 20 actual Kotlin tests and two guards/lint; actual SDK build and delivery still pending.

## Native FCM client
- Backend [regular CI 52696967960](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52696967960) passed at 08bfa14. Isolated native [52698217771](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52698217771) passed debug assembly, lint, 30 app unit checks and instrumentation APK compilation; APK 15,160,061 bytes SHA-256 8f4e310a3b769bb4a237d3c81f81ba4cd7a91dc0e102c030251ffefe7857359d. [Regular CI 52698217682](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52698217682) passed. No actual provider delivery, Android permission interaction or foreground/background device behavior.
- Exact integrated local rerun: 20 Kotlin tests, zero failures/errors/skips, two mailbox guards and lint. First attempt encountered a bootstrap timeout before Kotlin ran; unchanged rerun passed. No provider/device proof.

- Native encrypted history candidate exact fresh main local transport 20/20 Kotlin tests, zero failures/errors/skips, two mailbox guards and lint. Prepare-only app policy 29 tests passed; actual Android SDK build and device encryption/runtime still pending.

## Integrated encrypted native history
- FCM integrated Android and regular CI 52700685960 / 52700685983 passed.
- Isolated Android CI 52701920176 assembled a 15,176,445-byte APK (SHA-256 f38ed00bae0348411b8a833665276ff399af3aee76d43fbaa72ec5ce02c20eb5), lint, 32 guarded app unit checks, instrumentation APK compilation; regular 52701920214 passed. Exact fresh integrated patch passed 20 actual disposable Kotlin tests, zero errors/failures/skips, and two mailbox guards/lint. No real Android instrumentation, encryption runtime or provider proof.

- Integrated history main CI 52703105185 / 52703105190 green (15,176,445-byte debug APK SHA-256 4f1c8033a9bf55ff58d17fc97a1e682d82764fbe2b7bbc83533b6b4c3fa8b0ba); native runtime and real Keystore remain unverified.
- Direct-call candidate exact fresh disposable local Kotlin 21/21 tests, zero fails/errors/skips, two mailbox guards and lint. Actual REST/socket signaling exercised; no real Android peer media, physical camera/microphone/audio routing, separate-device relay or background call verification. Isolated Android build pending.

## Native foreground one-to-one voice/video
- Isolated Android 52704364366 passed actual debug APK assembly, lint, 34 guarded app tests and instrumentation APK compilation (63,736,026-byte debug APK SHA-256 04efe2ca4acfdd70379b49dda2bdda9facba5e787cff97886fbf8c13fa36f928). Regular 52704364192 passed. Exact fresh integrated source passed 21 actual Kotlin transport tests and two mailbox guards/lint. The new test exchanged synthetic SDP/ICE via the real local Socket.IO/API and verified selected device authorization. No Android camera/microphone/media transmission or physical-device/TURN/background testing has been performed.

- Synced-draft isolated candidate fresh exact source 22/22 actual Kotlin transport tests, zero errors/failures/skips, two mailbox guards and targeted lint. Same-account sessions and peer isolation, optimistic version conflicts, retry and clear tested on disposable backend. Native app UI/SDK build pending; autosave and offline draft recovery not claimed.

## Native synchronized drafts
- Integrated direct-call Android and regular CI 52705484440 / 52705484419 green (63,736,026-byte APK SHA-256 42cdfa999ef31f3c5dad563f73937cd157625c5a841c3adb8182805cf7a92a8b).
- Isolated Android 52707500411 passed debug assembly, lint, 34 guarded app unit checks, and instrumentation APK compilation (63,736,026 bytes, SHA-256 c99d173367c8d760af7d07cbf369f6306e470fba2252ea7535190a2c5bd22ef1); regular 52707500444 passed. Exact integrated local transport suite passed 22/22 including three-session draft isolation, version conflict and retry/clear; two mailbox guards and lint. No actual Android UI/device or offline draft recovery proof.

- Native profile/privacy isolated candidate exact fresh base: 23/23 actual Kotlin transport tests, zero errors/fails/skips, two mailbox guards and lint. Authenticated identity fields, privacy update, same-account session, collision and cross-account isolation checked via real local API. Actual Compose UI build pending; device behaviour and additional settings parity not verified.

## Native profile and privacy
- Integrated draft Android and regular CI 52709008617 / 52709008630 passed (63,736,026-byte APK SHA-256 7b86c40dc1ccfe7ede2703bb8d6e603429fa91f82490bfef3f1cefc3a9c02984).
- Isolated native profile 52710953361 passed debug assembly, lint, 34 guarded app unit checks and instrumentation APK compilation (63,768,794 bytes SHA-256 5aab690c66859fd59be145e03a06d204fac624e2bb856bdbcaa53b53672380de); regular 52710953369 passed. Exact integrated local actual 23/23 Kotlin tests, two guard tests/lint. Same-account reads, field updates, duplicate username and wrong-account rejection verified against real isolated API; native physical UI not run.

## Private call history endpoint
Fresh local disposable PostgreSQL two-suite regression 11/11 passed (directCalls and callSignals), targeted lint passed; exact reviewed patch and unchanged API dependency/schema base confirmed. Bounded participant-only history, timeline/cursor ordering, timeout and wrong-account denial checked. No production data, live calls or device UI tested.

- Integrated profile Android/regular CI 52712150077 / 52712150092 passed (63,768,794-byte debug APK SHA-256 b30089b50804b42345917bc1c7f70109045c9fb179f320bf2a61f25aff8d135d).
- Native call-history candidate exact fresh local 23/23 real Kotlin transport tests, zero errors/fails/skips, two mailbox guards and lint. The history checks use actual disposable API/PostgreSQL and selected-session signaling with synthetic SDP/ICE; no physical Android calls or UI execution. Isolated Android build pending.

## Native private call history
- Backend regular CI 52714065100 passed. Isolated native Android 52715222798 passed actual APK assembly, lint, 34 guarded app unit checks and instrumentation APK compilation (63,785,178 bytes SHA-256 1f1412aaf466a58b50367dec77fa9133d4dd55b881bdd75d721addab86db79f6); regular 52715222934 passed. Exact integrated local 23/23 Kotlin transport tests and two guards/lint. Participant history after synthetic SDP/ICE signaling/hangup and outsider denial verified; no physical UI, actual transmitted native media or production provider proof.

## Browser notification preference
Fresh local 10/10 targeted real disposable PostgreSQL webPushWake/pushWakeQueue tests and lint passed for explicit disabled preference, invalid/legacy preference and existing Android/direct notification isolation. Generic wake remains opt-in and provider transport stays synthetic in tests. A real browser/device/provider delivery test remains open.

## Native upload progress and cancellation candidate
Integrated native history Android/regular CI 52717107659 / 52717107695 passed (63,785,178-byte APK SHA-256 d48c6f0453fc4d4821f98b63f5e32aeff52e492ee250c54177503d7021f92a8f). Exact candidate patch passed fresh forward/reverse/cmp, 24 real Kotlin transport tests (zero failures/errors/skips), two mailbox guards and targeted lint. Loopback byte progress and cancellation plus authenticated private upload/read/send exercised; candidate Android SDK build and actual device interaction remain pending.

## Integrated native upload progress and cancellation
Isolated Android 52719910654 and regular 52719910766 passed; actual debug APK 63,785,178 bytes SHA-256 c0242380abc23da2a69c507377eb264112008ed75368f20938e7f2e423a63249, lint, 34 guarded app unit checks and instrumentation APK compiled. Fresh integrated exact source local transport 24/24, zero failures/errors/skips, two mailbox guards and lint. Native device upload/cancel and persistent media queue remain unverified.

## Camera and web history candidate verification
Native camera exact candidate passed forward/reverse/byte checks on the integrated upload source; actual camera and Android runtime are not tested. Web private history exact candidate passed four targeted jsdom tests, targeted lint and production build. Local Chromium launch failed before assertions because the executable was missing; the pinned browser download was blocked. The dedicated hosted job will exercise the existing synthetic-media Chromium flow and both participants' private history, outsider empty history. Neither candidate is runtime-integrated by this checkpoint.
Fresh camera candidate: 24/24 real Kotlin transport tests (zero failures/errors/skips), two guards and lint. Integrated upload Android CI 52721179881 passed 63,785,178-byte APK assembly SHA-256 1bd2a7294d8055c3786f4ef9a9ce1ab165bb3a42b3dd98f4d1b95e64b0cc002f, lint, app unit guard checks and instrumentation compilation.

## Integrated native camera capture
Isolated Android 52722443033 passed actual SDK debug assembly (63,802,104-byte APK SHA-256 e906f649c999b5e0e65bb101986b77550a58c420ca3e49a492fd963e7f056aec), lint, 34 guarded app unit checks and instrumentation APK compilation; regular 52722443232 passed. Exact integrated local transport 24/24 tests, zero failures/errors/skips, two mailbox guards and lint. FileProvider/camera instrumentation compiled, not run; no physical photo capture, permission, lifecycle or media transmission claim.

## Isolated web history candidate
Hosted 52722443022 passed 324 API tests (one skipped), 115 web tests including four new call history checks, 11 workspace and seven browser tests, and one Chromium synthetic call with participant history and outsider isolation. Actual web candidate integration and a fresh integrated CI run are separate.

## Integrated web private call history
Isolated hosted candidate 52722443022 passed full API/web tests, workspace/browser smoke and real synthetic-media Chromium call with both participants' history and unrelated-account isolation. Exact fresh source patch passed four targeted web regressions, targeted lint and production build. Integrated hosted CI pending. No production call history, physical media, or network relay claims.

## Native private playback candidate
Integrated camera Android/regular CI 52724482984 / 52724482983 passed (63,802,104-byte APK SHA-256 1aaedefb110b2ed51a997647c7db73d2507e45522f2f7718ceedfeb1aee510d1). Native private audio/video candidate passed exact base apply/reverse/file comparisons, 24/24 real Kotlin transport regressions (zero errors/fails/skips), two mailbox guards and lint. Actual Android SDK build pending; MediaDataSource, audio focus, video surface and lifecycle behavior require Android device testing.

## Integrated native private audio/video playback
Isolated Android 52728373247 passed debug assembly (63,818,488-byte APK SHA-256 b1aef079f8497107b44fbf60f017c536cad911c36b6eca3c98fb100b8f5cb1d3), lint, 34 guarded app unit checks and instrumentation APK compilation. Exact integrated local actual transport 24/24 zero failures/errors/skips, two mailbox guards and targeted lint. Android decoder, audio focus, video rendering and source lifecycle still need actual device/emulator tests. Integrated hosted CI pending.

## Report-target privacy and web dialog
Fresh exact combined source passed 14 real disposable PostgreSQL tests (report scope, existing admin and account rate budgets), including outsider and revoked-member same-not-found denial, malformed target and four concurrent pending report requests yielding one stored report; three jsdom dialog tests, targeted lint and web build passed. Browser smoke now exercises a synthetic participant report and acknowledgement; hosted browser run pending. No production reports modified or submitted.

## Native voice recording candidate
Fresh exact five-file candidate applied/reversed/byte-compared and passed 24/24 actual Kotlin transport tests, zero failures/errors/skips, two synthetic mailbox guards and targeted lint. Two earlier SDK-free WAV unit checks verify format/header and bounds. Actual SDK candidate and device microphone/foreground capture remain separate.

## Integrated native foreground voice recording
Isolated Android 52732707856 passed native debug assembly (63,834,872-byte APK SHA-256 4abc26f7bdd50526b0f80d2c29777bde75ad49ad7441f32022257256cc0985bf), lint, 36 guarded app unit checks including two WAV format/bounds checks, and instrumentation APK compilation. Regular 52732707819 passed. Exact integrated local Kotlin transport 24/24, zero failures/errors/skips, two mailbox guards and lint. No physical or emulator microphone/capture/playback/permission lifecycle testing. Integrated hosted CI pending.

## New notification recipient scope
Fresh 14/14 real disposable PostgreSQL tests and targeted lint passed on exact integrated patch, including existing notification and presence/privacy cases. New mention preference, active membership, current target and serialized duplicate behavior exercised; no actual external push provider, old-notification cleanup or per-conversation muting test.
- Broader reaction regression on the initial unpublished notification candidate exposed a 40P01 cleanup lock race (16/17). Corrected lock strength to preserve foreign-key compatibility and awaited tracked asynchronous work before disposable test teardown. Added cross-account concurrency regression; expanded real PostgreSQL suite 31/31 passed without changing assertions. Corrected source supersedes the unshipped first candidate.

## Native-compatible forwarding API
Fresh exact source on corrected notification base passed 17/17 real disposable PostgreSQL messageOperations/messageReferences tests and targeted lint. Stable retry, source edit mismatch, key conflict, recipient membership checks and canonical text forwarding checked; earlier fixture cleanup deadlock diagnosed/fixed without weakening assertions. No production forwarding or native UI runtime tested.

## Native canonical text forwarding candidate
Integrated voice Android/regular CI 52734963520 / 52734963760 passed (63,834,872-byte APK SHA-256 492b4a99e3e10aec405d6eb3869056ff3cdabca2c4bc379523f44b6951bc685b). Exact seven-file candidate passed fresh apply/reverse/cmp and 25/25 actual disposable Kotlin transport tests, zero failures/errors/skips, two guards and lint. Canonical text, stable retry ID and source-scope/changed-source denial tested; actual native SDK candidate and device GUI pending.

## Native text forwarding integration
Isolated Android 52739131954 and regular 52739131932 passed. APK 63,851,256 bytes SHA-256 a51b8fb7dcdb5acf823685e0ef01b1a34d1dc0e16a9a98b2113b53973195e341; 38 guarded app unit checks, lint and instrumentation APK compilation. Fresh integrated local disposable API/Kotlin 25/25, no failures/errors/skips, two guards and lint. Actual Android GUI, restart behavior and physical cross-device interaction are not verified; integrated CI pending.

## Personal report status API and web
Integrated native forwarding CI 52740734291 and 52740734247 passed (APK SHA-256 ab8a8c0c4eed1655945609f93603752576beced867f43be56513c48d31de92ff, 63,851,256 bytes), 38 guarded app unit tests, lint and instrumentation compilation; device execution not performed. New personal report history: 15/15 actual disposable PostgreSQL tests, two UI tests, targeted lint and production build passed. Actual hosted Chromium status/outsider isolation and regular full CI pending; no production report data accessed.

## Native report candidate
Exact nine source files applied and byte-compared in fresh disposable checkout; 26/26 real local transport tests passed with no failures/errors/skips, plus two mailbox guards and lint. Earlier two pure app draft scope fixtures passed. Actual Android compile, UI/device operation and integrated CI not yet verified.

### Native report candidate correction
Initial isolated Android 52743467329 assembled APK but failed unit-test annotation compilation because the app uses JUnit 4 rather than kotlin.test. Regular 52743467312 passed. Corrected only test imports; identical assertions pass with real disposable Kotlin transport (28/28 including the two JUnit fixtures), guards and lint. Corrected hosted Android build/lint/test/instrumentation still pending; initial attempt is not a successful Android verification.

### Native private reporting integration
Corrected isolated Android 52746314602 and regular 52746314690 passed; APK 63,867,640 bytes SHA-256 87251f7b2f4547692a99b14c52e55d0a805f1408c97d3c21e54414bde395ced7, 40 guarded app tests, lint and compiled instrumentation APK. Fresh integrated local real transport 26/26, no failures/errors/skips, two guards and targeted lint. Actual Android UI/device execution, moderation and integrated hosted CI remain separate.

## Historical notification visibility
Fresh exact nine-file integration tested with disposable PostgreSQL: 35/35 real API tests, 10/10 targeted web state and UI tests, targeted lint including updated E2E, and production build passed. API list/count/read mutations checked for deleted targets, membership removal/rejoin, equal-timestamp page boundaries and invalid inputs. Web tested stale response and account switch, generic desktop preview, duplicate event and permission denial. Real hosted Chromium group-mention/reread revocation regression pending. No actual external notification delivery or production data access.

## Native signup and password recovery candidate
Integrated native report Android 52749231321 and regular 52749231338 passed. APK 63,867,640 bytes SHA-256 2779857e746a0c139a2636ed4d554e3111f58aaa23f048f345a332cb3ff374cb. Native account-access candidate: nine exact source/script files applied and reverse-checked; fresh disposable API/Kotlin checks 28/28 with three synthetic mailbox guard checks and targeted lint. Synthetic signup and single-use reset checked against two prior sessions, old credential denied and new sign-in successful. No external email provider, real account or device UI tested; isolated SDK verification pending.

## Account candidate regular CI correction
Isolated native Android 52752597327 passed (63,884,024-byte debug APK, SHA-256 7a30122b2765bfb0832ee205d68719413c447e6d4cbb0ca963289aaf1caaa05d, 40 guarded unit checks, lint and compiled test APK). Regular 52752597362 failed two 768px workspace mock-based cases. The fixture omitted the validated notification list fields; add the real response shape and explicitly await successful loading, with failure-state absence and original assertions intact. Targeted lint/workspace-config test discovery passed, fresh hosted browser CI required. No physical Android testing.

## Native signup and recovery integration
Corrected regular 52753894357 passed, including workspace browser checks. Isolated Android 52752597327 compiled the identical candidate, lint/tests/instrumentation APK passing (40 guarded app checks). Fresh integrated 28/28 real local API/Kotlin checks, three mailbox guard tests and targeted lint passed. Successful synthetic signup and reset invalidating two old sessions are not evidence of real provider delivery or physical device use. Integrated hosted CI pending.

## Native shared media gallery candidate
Integrated signup/recovery Android 52755538194 and web/API 52755538169 both passed; actual Android APK 63,884,024 bytes SHA-256 608badf8ec5b4b27beba7c46b5929725a140e0fc36559b825bb63795215726b0 and 40 guarded app tests. Shared media candidate exact source applied/reverse-checked and byte-compared across seven files; fresh real disposable local transport 29/29 passed and earlier two pure JUnit state fixtures passed. Filtered pages, authorized byte access, deletion/membership denial verified on synthetic API. Actual SDK and physical UI/file-export testing remain separate.

## Native shared media gallery integration
Isolated Android 52757083137 and regular 52757083007 passed; 63,900,408-byte APK SHA-256 7c119aa35e2aae376c43bb9feae41a1ff7945ae5c15a72c6a3fea2d68ab90b0e, 42 guarded app unit checks, lint and instrumentation APK compilation. Fresh exact integrated disposable Kotlin/API 29/29, three synthetic mailbox guards and lint passed. Authenticated byte retrieval, filters, paging and authorization denial tested; actual native document export, UI and provider delivery not tested. Integrated hosted CI pending.

## Private upload concurrency
Deterministic same-account/room upload-versus-message regression reproduced HTTP 500 with the prior locking; original five tests had one failure. Corrected lock strength without changing validation or request behavior; same assertions 5/5 passed, fresh actual integrated source 31/31 real disposable PostgreSQL tests across six suites and targeted lint passed. This proves the exercised local lock ordering, not live cloud-provider capacity. Hosted CI pending.

## Private conversation notification mute
Gallery integrated Android 52758702338 and regular 52758702315 both passed. The new mute migration and scoped endpoints passed 49/49 actual PostgreSQL regressions and 2/2 web checks on the exact upload-lock-fixed tree; targeted lint and production build passed. Independent previous-schema migration fixture preserved existing synthetic messages and membership; absent mute defaults off, duplicate relation and cascade tested. New real browser scenario is included for hosted CI. No production schema change, real provider delivery or physical device testing was performed.

## Native conversation mute candidate
Exact guard/apply/reverse and five source-file byte comparisons passed; 30/30 fresh local real Kotlin transport checks, zero failures/errors/skips, three mailbox guards and lint. Actual SDK assembly, lint, unit and instrumentation compilation are pending isolated CI. Native UI/device and provider delivery remain unverified.

## Optimistic message action regression
Regular native mute stage 52765873541 failed the real bookmark scenario with a missing success message; 22 other Chromium checks passed. Corrected unit fixture reproduced the sending-row action defect with original code, then all 9 focused web tests passed after preventing actions until confirmation. Enhanced real browser test explicitly holds the message POST; lint, test discovery and production build passed. Full CI rerun pending.

## Native conversation mute integration
Isolated Android 52765873463 succeeded (63,916,792-byte APK SHA-256 a7ac633edcd1ac09ef3f5e0fb77d529f02dcaebbf08d5e1da6ab94717fdd3a71); 42 guarded app unit checks, lint and instrumentation APK compilation. Fresh exact integrated Kotlin transport 30/30, zero failures/errors/skips, mailbox guards and lint. No physical device or live provider delivery. Integrated CI must pass before the next source checkpoint.

## Direct contact blocking
The combined direct contact, web control and wake/privacy checkpoint passed 66/66 actual disposable PostgreSQL tests (ten suites), three focused web tests, targeted API/web/E2E lint and production build. Verified opposite-direction restrictions, prior-idempotent sends, scoped private list, historical access, group independence, real socket typing, presence, pending push/provider doubles, live calls and migration upgrade fixtures. Browser regression added and discovered, actual hosted run pending.

## Native direct contact blocking candidate
Fresh real 31/31 Kotlin transport tests on corrected direct block base; zero XML failure/error/skip, mailbox guards and lint. Exact reviewed source and reverse checks passed. Isolated SDK build, lint and instrumentation compilation pending. Device and live provider delivery unverified.

## Native direct contact controls integration
[Isolated Android run 52773732373](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52773732373) passed exact candidate APK assembly (63,933,176 bytes; SHA-256 2c26ee6d8ba4b013512a68148d99f12b763865a8fb8aba2de542279a7918a8f9), lint, 42 guarded app unit checks and instrumentation APK compilation. Fresh integrated disposable transport 31/31 across 16 XML suites, zero failures/errors/skips, mailbox guards and targeted lint. Integrated hosted workflow still required. No physical-device instrumentation or live-provider test, production deployment or APK publication was performed.

## Native direct contact controls — integrated gates
Main 53c12e548471f166993c86e775ad1e9aa3b71efd passed both [web/API run 52775271243](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52775271243) and [Android run 52775271362](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52775271362). Integrated debug APK 63,933,176 bytes, SHA-256 a309556fae34f7e3aa38ccbe587129611c180a6971742deaf546ae76eaec27e3; 42 guarded app checks, lint, instrumentation APK compilation. No device execution/publication.

## Native attempted media recovery
[Isolated Android run 52778386181](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52778386181) and [regular run 52778386145](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52778386145) succeeded. Debug APK 63,949,560 bytes, SHA-256 37184f15b0926d7ac515d4b5ae8ced8351afdf28777f5f45d23a95b690866df9; 44 guarded app tests, lint, instrumentation APK compilation. Exact fresh synthetic PostgreSQL transport/codec run passed 33/33 (17 XML suites, zero failures/errors/skips), mailbox guards and lint. Integrated CI pending. Physical Keystore/restart checks and real provider behavior remain unverified.

## Group and mention push preference
Actual media-integrated server checkpoint passed 50/50 disposable PostgreSQL API tests across nine suites, covering explicit opt-in modes, account and membership scope, mute, read state, direct contact privacy and push provider doubles. Changed-file lint and local installed Vite production build passed. Browser regression included for CI; no real push delivery, production or physical-device claim.

Group notification hosted run 52784253935 stopped at the new settings browser regression: two distinct Notifications buttons matched the unscoped test locator. This is a selector ambiguity, not a verified product failure. Scoped the regression to the settings main landmark, keeping all preference persistence and response assertions unchanged. Fresh real local Chromium with disposable PostgreSQL passed 1/1 (10.4s); changed-file lint passed. The full hosted rerun is required.


## Native attempted media recovery — integrated gates
Main e976a80990c421da28f6c2d7fb265d53d7844ff0 passed [Android CI 52781035528](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52781035528) and [web/API CI 52781035495](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52781035495). Integrated debug APK 63,949,560 bytes, SHA-256 f14d531621e9c9756c1f3b0123dd62a5ff731f1311d7f02112ea55ac88b708b7, 44 guarded app checks, lint and instrumentation APK compiled. No device run or published APK.

## Native explicit group push preference
Corrected group web/API [run 52787271160](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52787271160) passed including settings persistence. [Isolated native run 52790150959](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52790150959) passed debug APK assembly (63,965,944 bytes; SHA-256 7af3e86bde06e8a2d5da9adc0cebdd0d2b2134af8fed7de0090bfb83987833f2), lint, 44 guarded app unit checks and instrumentation APK compilation. Fresh actual transport 32/32 across 17 XML suites, guards and lint passed. Integrated hosted gates remain required before the next change.

## Native group preference — integrated verification
[Main d636a81 Android 52792050645](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52792050645) and [web/API 52792050714](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52792050714) passed. Debug APK 63,965,944 bytes, SHA-256 b82008e17d3507a78f303c6c6fd89301eaec2f4c4380167cd2e79720715ec148; 44 guarded app checks, lint, instrumentation compilation. No physical test or provider delivery.

## Encrypted unsent attachment ticket
[Isolated Android 52793519596](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52793519596) passed the guarded exact source patch, assembly (63,965,944 bytes; SHA-256 b65151a32305c8fb762e4fcd94aff7a9706a6afcaffcd96d1e292eef2ad7742a), lint, 46 guarded unit checks including four receipt codec cases, and instrumentation APK compilation. The local synthetic transport/codec fixture passed 36/36, 18 XML reports with zero failure/error/skip. No real device behavior, instrumentation execution, APK publication or external storage delivery was verified.

## Encrypted unsent ticket — integrated verification
[Android main 842b2bb run 52795710841](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52795710841) and [web/API run 52795710860](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52795710860) passed, including disposable PostgreSQL, Chromium, and Kotlin transport; optional Redis fanout is tested in a separate local lane. Debug APK 63,965,944 bytes, SHA-256 689e1658b81b3924b1f8b5e248981b5bb5e174df0c0b0bbe6a8be04dac2a281f, 46 guarded app checks, lint, instrumentation APK compilation. This is not device-runtime evidence.

## Encrypted interrupted raw attachment retry
[Isolated Android 52797359615](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52797359615) verified exact guarded patch, debug APK assembly (63,982,328 bytes; SHA-256 14c0ed79ba5f68ded71c18a796ddf1071554839ac1d3529ba21a5dfbc2e86022), 48 guarded app unit checks, lint and instrumentation APK compilation. [Ordinary web/API 52797359694](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52797359694) passed on the candidate checkpoint separately. Fresh local exact source fixture passed 38/38 real transport and pure codec tests (19 XML reports, zero failures/errors/skips). No provider credentials, device instrumentation execution, real process-death verification or release APK publication.

## Account closure API/web
Exact corrected source on the media-integrated tree passed 81/81 real disposable PostgreSQL tests across 12 suites (82.62s), including current-password rejection, exact confirmation, account ownership conflict, synthetic account anonymization, private data cleanup and bound/legacy socket revocation. Five account-closure-specific tests passed; no test uses a real account. Fresh web tests 7/7; changed-path lint passed; installed Vite production build completed in 9.71s. A separate real Chromium run with synthetic PostgreSQL and closure enabled only in that test environment passed 1/1 (10.5s), verifying a rejected password without automatic replay or logout and confirmed 204 followed by login denial. This is not production authorization or proof of external data erasure; native closure and device cleanup verification remain separate.

## Encrypted raw upload — integrated verification
[Main d0f1289 Android run 52799317122](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52799317122) and [web/API run 52799317244](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52799317244) passed. Debug APK 63,982,328 bytes, SHA-256 9fc055e3f935b14140fdcd5b3f5ababb9ffa44aea63ff5c2fd69cecd48657919; 48 guarded app checks, lint and instrumentation APK compilation. No device execution.

## Account closure API/web and native candidate
[Main f78c3ae web/API 52800916829](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52800916829) passed: 361 API tests (one optional Redis fanout skipped; real Redis exercised separately locally), 135 web tests, 46 reported Chromium cases across five suites, Kotlin transport build successful. [Isolated native 52802521229](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52802521229) verified exact native patch, debug assembly (63,998,712 bytes; SHA-256 c826c426754711ffeebb380cebe55208a6d308672b95905a946aa40164f35cb7), 48 guarded app checks, lint and instrumentation APK compilation. The independent local fixture passed 39/39 across 20 XML suites with zero failures/errors/skips, including the native account closure transport. Neither a real account closure, provider cleanup, physical Android runtime nor production enablement has been performed.

## Native account closure integrated
[Android main b1e1d4f run 52803850424](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52803850424) and [web/API run 52803850320](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52803850320) passed. Debug APK 63,998,712 bytes, SHA-256 f76d857bdd36f268b44e28834e8ca09ddc216ac0487a64276ae5e935f3d977b5; lint, 48 guarded app checks and instrumentation APK compilation. No real account closure or device runtime. Production flag stays off.

## Foreground native communication route picker
[Isolated Android run 52806103973](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52806103973) passed exact guarded source, APK assembly (64,015,096 bytes; SHA-256 d0b6b0d66d34572a2df078480ffc496673412d2b8b9230ba7a118e11e69c8b6c), lint, 51 guarded app policy checks and instrumentation APK compilation. Local exact fixture passed 42/42 (21 XML reports, zero failures/errors/skips), including three pure route-policy cases. These tests confirm source/build and route-selection policy, not actual headphone/speaker behavior or physical native audio/video.

## Opt-in incoming-call wake API and browser
Exact reviewed backend/web patch from the audio-route source fixture passed 36/36 disposable PostgreSQL/API and provider-adapter tests in six files, including 12 call-wake tests, expired/declined ring, mute/block/revocation/duplicate handling and generic provider data with bounded TTL. Six focused web checks covered generic service-worker content, same-origin focus/open and history. Changed-path lint and Vite build passed. Additive migration 20261230194500_call_push_wakes was applied only to fresh local synthetic PostgreSQL. No real provider database, delivery, physical Android, automatic answer or deployment was exercised.

## Native incoming call wake integration
The exact guarded candidate on d32893a96b4666924b06c166dcf0b3ef3ca3eb49 passed [hosted Android CI](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52812106371): actual debug APK assembly (64,031,480 bytes, SHA-256 3cd264d0eec9260f99b27f40c56e41db299c344b2a17a6efcb3a4f0b51051e0d), lint, 53 guarded minimum app unit checks and instrumentation APK compilation. Fresh local SDK-free transport/policy suite passed 45 tests. [Regular CI](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52812106254) passed. Exact candidate source is now integrated, pending repeat CI. No real push provider, device instrumentation, background call media, or production verification.

## Feature-source baseline and expanded final QA
**Verified feature-source baseline:** [5d1b487b7dba016ea8f9088da69d2427c0b4f8d0](https://github.com/Anantraj24/Virexo-Chat-app/commit/5d1b487b7dba016ea8f9088da69d2427c0b4f8d0); [web/API 52814810019](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52814810019) and [Android 52814810020](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52814810020) completed successfully. The final documentation and expanded QA commit must independently pass its hosted checks before being reported as verified.

Actual hosted baseline: 375 API tests passed, 1 skipped; 137 web tests passed, 46 reported Chromium cases; Android debug APK 64,031,480 bytes, SHA-256 `b59a750db6600b00ea466e563631c61d41451af4d31873efb71f6ef461c7a821`, 53 guarded app checks, lint and instrumentation APK compilation. Native device instrumentation was not executed; no public APK uploaded.

The exact final incoming-call feature fixture plus reviewed QA patch passed 17/17 actual Chromium workspace/history/outbox tests (41.2s); 42 rendered workspace screenshots (7 dimensions, two themes, inbox/thread/details), synthetic read fixtures and deliberately disconnected socket. The fresh isolated real Chromium settings test passed 1/1 (11.7s) for default-off incoming-call opt-in/save/reload/disable while preserving group preference, including all four reachable mobile Settings tabs with 44px minimum height, 390px/1440px overflow checks and two actual settings screenshots. Changed-path lint passed. The final synthetic paced-media benchmark exited 0: 765 accepted writes, 8,670 expected exact deliveries, 30 protected synthetic images, 180 history pages, 105 rejoins and no observed missing/duplicate/unexpected deliveries or errors. 100-client p95 174.69 ms; see [full report](docs/PERFORMANCE_REPORT.md). No real provider, device instrumentation, production data or production deployment. Use [phase acceptance](docs/RELEASE_READINESS.md) to separate engineering gaps from external gates. Final QA/docs push must pass its own hosted verification before final sign-off.
