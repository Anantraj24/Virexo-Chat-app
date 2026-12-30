# Local testing

**Verified feature-source baseline:** [5d1b487b7dba016ea8f9088da69d2427c0b4f8d0](https://github.com/Anantraj24/Virexo-Chat-app/commit/5d1b487b7dba016ea8f9088da69d2427c0b4f8d0); [web/API 52814810019](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52814810019) and [Android 52814810020](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52814810020) completed successfully. The final documentation and expanded QA commit must independently pass its hosted checks before being reported as verified.

Actual hosted baseline: 375 API tests passed, 1 skipped; 137 web tests passed, 46 reported Chromium cases; Android debug APK 64,031,480 bytes, SHA-256 `b59a750db6600b00ea466e563631c61d41451af4d31873efb71f6ef461c7a821`, 53 guarded app checks, lint and instrumentation APK compilation. Native device instrumentation was not executed; no public APK uploaded.

Expanded local Chromium rendering: 17/17 checks across seven requested viewport dimensions and two themes (42 fixture images); actual local incoming-call notification preference saved and reopened; mobile Settings tabs now fit without clipped labels (minimum 44px height). See [release review](docs/RELEASE_READINESS.md).

Use Node.js 24 and npm. Run `npm ci` from the repository root. Create a disposable **local** PostgreSQL database named `virexo_test` and set `DATABASE_URL` to that database. Never point commands below at a hosted, shared, or production database; some API tests truncate tables.

```sh
npm run build -w apps/api
cd apps/api && npx --no-install prisma migrate deploy && cd ../..
npm run lint
npm run test:web
NODE_ENV=test npm run test:api
npm run build -w apps/web
npx playwright install chromium
npm run test:workspace
npm run test:e2e
```

For a single command, set DATABASE_URL to that disposable local database and run `npm run verify:local`. This applies only the tracked migrations and runs lint, API/web tests, build, and the workspace and onboarding browser suites. Install Playwright Chromium first.

Use a separate local database for manual testing (not the disposable database that the test suite clears). Copy the root .env.example values into process environment or the app's local environment files as appropriate. Do not copy live provider keys. Use console email with synthetic recipients. Run `npm run dev` to launch web and API on ports 5173 and 5000.

The workspace layout browser suite controls API responses in Playwright only; these fixtures are not shipped in the client and do not prove server, realtime or sync behavior. API or end-to-end results must be logged separately. The integrated native debug APK build, lint, 53 guarded app tests and instrumentation APK compilation passed on the recorded source baseline. Emulator/device runtime is unverified; no APK is published or approved beta declared. For local commands and exact verification scope see [Android setup](docs/ANDROID_SETUP.md).

Historical cold-offline web shell baseline: `8419591b776ef87d7917ce6910c0618478b024eb`. See [development progress](DEVELOPMENT_PROGRESS.md) and [verification results](FINAL_VERIFICATION.md) for newer checkpoints.

- **Local browser and database:** message recovery, private drafts, offline shell, and account-scoped queue choices use a loopback API and disposable PostgreSQL.
- **Simulated provider:** Google browser sign-in and cloud storage integration use provider doubles. They do not establish real provider operation.
- **Production:** no current deployment or backend health is verified. Do not use production URLs or credentials for the checks below. API cleanup requires NODE_ENV=test plus a loopback connection URL ending in /virexo_test, with no URL options.

## Browser reconnect check (isolated database)

Use only a disposable PostgreSQL database at a loopback address, named `virexo_test`. Apply the tracked migrations before starting a test API. The reconnect test creates three synthetic accounts and uses a local web app, not a deployed service. With the local API on port `5589` and `CLIENT_URL=http://127.0.0.1:4178`, run:

```sh
npx --no-install playwright test --config=playwright.reconnect.config.js
```

Use installed Playwright Chromium, or set `VIREXO_CHROMIUM` to a compatible local executable. The test cuts only the receiver's socket, sends while that client is disconnected, then verifies that history catches it up before a subsequent live send. It does not cover a browser restart, expired credentials or the persistent offline outbox.

### Active-room offline text

In an already-open conversation, switch the browser offline and send text. The sender should show **Queued on this device**, and the receiver should not see the message yet. Bring the sender online with that room open to replay it. The reconnect suite also checks a lost response after the server accepted the message: the next request reuses the original send key and history contains one message. This does not make the full site launch offline or support offline attachments.

The reconnect suite also closes a Chromium process using an isolated temporary browser profile and then opens that same profile again. With the browser back online, keep the sender in the inbox and verify the receiver sees the queued text once, using the original send key. Open the original room afterward to check the synchronized timeline. This proves persistence through an orderly browser restart, not crash recovery or accessing the app without its server.

### Private local attachments

For a disposable PostgreSQL test setup, enable `PRIVATE_MEDIA_LOCAL_ENABLED=true` on the API and `VITE_PRIVATE_MEDIA_LOCAL=true` for the web development server. Run the private attachment case in `playwright.reconnect.config.js`. The sender selects a synthetic file, the recipient uses the in-chat download button, and Playwright checks the returned bytes and filename. The frontend does not fall back to public upload when private mode is selected. Leave both opt-ins off in production.

### Private cloud storage (provider double)

On the same migrated disposable database, leave live credentials unset and run:

```sh
NODE_ENV=test npm run test -w apps/api -- src/__tests__/privateCloudRoutes.test.js src/__tests__/privateCloudStorage.test.js src/__tests__/privateCloudJobs.test.js
```

These tests exercise authenticated API delivery, expiry, and deletion retries with a provider double. They do not prove real Cloudinary delivery or enable a retention worker.

### Cross-device composer drafts

On the migrated disposable database, set `DRAFT_SYNC_ENABLED=true` for the API and `VITE_DRAFT_SYNC_ENABLED=true` for the Vite development server and Playwright runner. Run the draft-sync case in `playwright.reconnect.config.js`. The test uses two sessions for one account plus the other conversation member; a stale save must not replace the server draft or clear locally typed text. Save and clear are explicit unless the user enables autosave in that chat. An acknowledged send clears only a matching draft; stale offline text stops autosave without being overwritten. The feature is disabled by default.

### Google linkage and sign-in with synthetic providers

In a migrated disposable PostgreSQL setup, keep all real credentials unset. Start the API with the guarded test-only provider and test client settings:

```sh
NODE_ENV=test CLIENT_URL=http://127.0.0.1:4178 GOOGLE_SIGN_IN_ENABLED=true GOOGLE_CLIENT_ID=1234567-abcdefghijklmnop.apps.googleusercontent.com \
node --import ./e2e/fixtures/googleTestProvider.mjs --input-type=module -e 'import http from "node:http"; import app from "./apps/api/src/app.js"; import { initSocketServer } from "./apps/api/src/socket/socketServer.js"; const server = http.createServer(app); initSocketServer(server); server.listen(5589, "127.0.0.1");'
```

In another terminal, run `VIREXO_GOOGLE_BROWSER_FIXTURE=true npx --no-install playwright test --config=playwright.reconnect.config.js -g "links and signs in through the web UI"`. The browser substitutes the Google SDK script; the API fixture refuses non-test execution or a database outside the disposable loopback target. The journey also verifies password-confirmed disconnection, a still-active existing session, rejection of subsequent Google login and successful password sign-in. This verifies app behavior, not real Google consent or credentials.

### Scoped presence and distributed last-seen

For the optional local Redis lane, use a trusted installed `redis-server` binary and a migrated disposable PostgreSQL database:

```sh
NODE_ENV=test VIREXO_REDIS_TEST_BIN="$(command -v redis-server)" npm test -w apps/api -- src/__tests__/redisFanout.test.js src/__tests__/rateLimitRedis.test.js
```

The harness starts isolated Redis and two loopback API instances. It checks last-device disappearance, privacy switches independently, a deliberately accelerated Redis lease expiry and late cleanup, Redis outage/restart, membership/session revocation and fan-out. The accelerated expiry is a test of real Redis expiry behavior, not a claim to have killed a production process. The default browser lane includes `presence.spec.js`, which exercises the actual 15-second single-instance snapshot refresh and privacy display in a pair of Chromium sessions. Public search/profile/history/notification redaction is covered by `presencePrivacy.test.js`.

### Password recovery

Run `NODE_ENV=test npm test -w apps/api -- src/__tests__/passwordRecovery.test.js src/__tests__/emailService.test.js src/__tests__/email.test.js` against the migrated disposable database. The tests capture the generated token using an isolated mailbox, test the real Brevo adapter against mocked fetch and verify multi-session revocation. The existing `npm run verify:local` also includes the mobile `password-recovery.spec.js` journey (synthetic seeded token; no mail sent). Console delivery is deliberately not a real mailbox and does not log raw tokens. Configure the verified staging sender and first HTTPS client origin before any live provider test.

### Cold offline shell

Build with `VITE_ANONYMOUS_OFFLINE_SHELL=true VITE_API_URL=http://127.0.0.1:5589 npm run build -w apps/web` and run the local API on port 5589, allowing the preview origin `http://127.0.0.1:4178`. Run `VITE_ANONYMOUS_OFFLINE_SHELL=true npx --no-install playwright test --config=playwright.offline.config.js`. The persistent browser profile restarts offline and verifies that only the locked shell appears until the signed-in session is verified again. It does not store or expose offline conversations. The standard build stays off by default.

### Local queue on sign-out

The sign-out browser case in `playwright.reconnect.config.js` uses two synthetic account scopes in the same browser. It verifies that cancellation, failed logout and keeping the queue preserve unsent text, and only the explicit discard option clears this account’s queue on this browser.

### Default browser smoke

`npm run test:e2e` runs registration, password sign-in, Settings and sign-out on local ports 5173 and 5000. Use the migrated disposable `virexo_test` database and an installed Chromium (or set `VIREXO_CHROMIUM` to a compatible local executable). The API is started by a guarded test fixture with provider networking disabled. Workspace, reconnect, Google-provider and full offline tests are not included in this default command; use their separate configs above.

### Optional text history (Phase 05)
Set `VITE_PRIVATE_TEXT_HISTORY=true` only for a pilot build on a secure browser origin. Set it at build time for a production bundle. Load a conversation online before simulating an outage. A signed-in tab can show up to 30 recent text entries in each of the 10 most recently cached rooms for 12 hours. A cold offline start still requires reconnecting to unlock the account. To verify, use the existing disposable local reconnect harness for the case matching `uses bounded saved text`. The storage-only cases run in the workspace Playwright suite.

### Shared private media gallery (Phase 06)
With private media enabled, open Conversation details to browse photos, videos, audio or documents from conversation history, not only from loaded messages. The gallery returns private message attachments, not unfinished drafts or legacy public links. Preview and download both use the membership-checked private content endpoint. Run the shared-photos browser case in the disposable reconnect harness and `conversationMedia.test.js` in the API test workspace.

### Private saved messages (Phase 04)
Apply the additive saved-message migration in an isolated development database. Set `SAVED_MESSAGES_ENABLED=true` on the API and `VITE_SAVED_MESSAGES_ENABLED=true` on the web build. Use an existing message action menu to save and the conversation header bookmark button to view or remove entries. Saved items do not pin a message for anyone else. The list supports a stable cursor, and private access is checked again before returning every page.

### Release regression safety
`npm run verify:local` refuses a database target unless it is loopback PostgreSQL named `virexo_test`. The wrapper forces console email and disables inherited live Google, Cloudinary and Redis configuration, as well as the optional feature flags. It first tests those environment boundaries, then runs the local API/build/browser suites. Provider-specific suites use the separate disposable harness or an explicitly approved staging setup; never point the local verifier at staging or production.

### GitHub verification

The **Verify web and API** workflow runs on main pushes and manual dispatch. It provisions a temporary PostgreSQL 16 service and installs the locked Chromium test dependency. Check Actions for the run on the exact commit. The local equivalent is `npm run verify:local` with a disposable loopback `virexo_test` database; see the local setup above. Neither path configures production or tests native APKs, provider credentials or every opt-in feature.

### Community channels (optional)

Apply the additive migration locally, then use `COMMUNITIES_ENABLED=true` in the API and `VITE_COMMUNITIES_ENABLED=true` in the web process. In **Communities**, create a space, expand **Channels in …** and create a discussion or announcement channel. In a second test account, join a public community, then explicitly join its channel. The announcement composer is reserved for the channel owner and admins. Without community membership, the channel list is not available. Use the reconnect Playwright setup above and run `npx playwright test --config=playwright.reconnect.config.js e2e/community-channels.spec.js` with these flags and a disposable local backend.

### Direct call lifecycle (local API only)

With disposable loopback PostgreSQL, apply migrations and set `DIRECT_CALLS_ENABLED=true` for manual testing. Signed-in sessions can use `POST /api/v1/calls` with a direct `conversationId` and `kind` (`audio` or `video`), `GET /api/v1/calls/:id`, and `POST /api/v1/calls/:id/actions` with an `action` (`accept`, `decline`, `busy`, `cancel`, or `hangup`). These endpoints persist call metadata only; leave the flag off in production. With the disposable test database migrated, `npm run test -w apps/api -- src/__tests__/directCalls.test.js` covers concurrent creation and acceptance, expiry, and bound login authorization.

With the call flag enabled in the same local API and Socket.IO process, `GET /api/v1/calls/active` returns an open call for that account. The scoped `call:changed` event is a prompt to read its current state. `call:signal` acknowledgements indicate authorized relay, not successful media delivery. Run `npm run test -w apps/api -- src/__tests__/callSignals.test.js` against a migrated disposable database.

#### Browser media smoke

Start the migrated local API and the web development server with `DIRECT_CALLS_ENABLED=true` and `VITE_DIRECT_CALLS_ENABLED=true` using the reconnect Playwright configuration. Sign in with two synthetic accounts, open a direct conversation, start **Video call**, accept in the second browser, then end the call. Run the automated flow via `npx playwright test --config=playwright.reconnect.config.js e2e/direct-calls.spec.js`. Where a restricted runner cannot enumerate real interfaces, `VIREXO_TEST_WEBRTC_LOOPBACK=true` is a test-only Chromium launch option for isolated synthetic sessions. Do not change normal browser settings. This checkpoint does not set up TURN; leave both flags disabled on production.

For the optional relay path, see [the TURN staging checklist](docs/turn-staging.md). The local browser test can additionally assert relay candidates by running it with `VIREXO_TEST_WEBRTC_RELAY=true` against a deliberately loopback-only test relay. Do not use a public relay with test settings.

#### Standalone local call and Kotlin transport checks

From a clean install with the disposable PostgreSQL database and generated API client already migrated:

```sh
npm run verify:calls
npm run verify:android-transport
```

The call check uses synthetic Chromium media over a loopback direct connection and strips all TURN/provider credentials. The transport check requires JDK 21 and the pinned Gradle wrapper. It starts its own API on an ephemeral loopback port and creates synthetic accounts in that test database; it does not download an APK or require the Android SDK. Set `VIREXO_GRADLE_OFFLINE=true` only if the pinned wrapper and dependencies are already available locally. Both commands refuse a non-loopback or non-`virexo_test` database.

For private communities, expand **Invitations for [community]** as the owner and enter the recipient's exact Virexo username. Share the resulting code only with that account. The recipient uses **Join a private community** in the directory and then separately joins any channel. Outstanding invitations are shown to the owner and can be revoked or rotated. The code expires after 24 hours; accepting twice does not duplicate membership. To rerun browser coverage, use the disposable reconnect setup with the community flags enabled and select `e2e/community-invitations.spec.js`.

To verify community moderation with the optional community flags enabled, open **Members of [community]** as owner. Confirm a ban for a synthetic member currently reading a channel. Their browser should leave the channel immediately; their other chats should remain. The owner can open **Banned accounts** and lift a ban, but the user must still rejoin the community and the channel. The focused Chromium test is `e2e/community-moderation.spec.js` in the reconnect config.

For Firebase hosting, use the [public hosting checklist](docs/hosting-release.md). Export the confirmed public API origin and run `npm run build:hosting` to preflight and build without publishing. Local tests and local builds can continue to use a loopback API.

For channel threads, use a disposable local database, enable the community flags, join a channel, and select **View thread** from a message's action menu. **Reply in chat** sets the original message as the reply target. The thread only includes direct replies: there is no automatic nesting. Run `e2e/community-threads.spec.js` with the reconnect config.

The [push staging notes](docs/push-staging.md) explain the optional Android installation registry. `npm run verify:android-transport` tests it against the disposable API with a generated test key, without live Firebase credentials, an SDK or a device.

With the local community flags enabled, open **Channel polls** in a community channel. An account allowed to post can create a poll; an enrolled reader can vote even in an announcement channel. Refresh the dialog to retrieve current totals. Verify closure with `e2e/community-polls.spec.js` and the reconnect Playwright configuration.

The optional wake dispatcher is documented in [push staging](docs/push-staging.md). Run the Kotlin and PostgreSQL smoke tests with disposable data; the worker integration tests use an injected sender and never call real FCM.

## Phase 6–10 release gates

The Android wake-queue checkpoint on main was `c1199277009626410c085958e85e3b24e4683e03`. Look up CI results for the exact checkout you use; a later push does not validate an earlier revision.

After generating Prisma and migrating the disposable database as above, run `npm run verify:chat-products`. This launches a dedicated loopback API and Vite server, enables local test storage and the opt-in community features, and exercises reconnect, private attachment/media controls, invites, bans, threads, and polls in real Chromium. It refuses a non-disposable database and does not use Firebase, Cloudinary or production data.

For release prerequisites use [manual tasks](MANUAL_TASKS.md), [known issues](KNOWN_ISSUES.md) and the [hosting runbook](docs/hosting-release.md). No APK or public release is produced by these commands. Do not apply migrations to production using this runbook.

### Optional browser background notifications

With the disposable PostgreSQL database already migrated and the Prisma client generated, run `npm run verify:browser-push`. The test creates a local account, confirms no prompt or registration on page load, grants simulated permission only after explicit consent, enrolls through the API, reloads, and revokes. It uses a real, separately scoped service worker with synthetic browser subscription and permission. No browser-provider message is sent. See [staging configuration](docs/push-staging.md#browser-wake-delivery-and-settings) for the manual provider check.

Community polls: on two signed-in browser sessions that joined the same channel, keep Channel polls open. Create a poll, vote from the second session, and close voting from the first. The visible dialog refreshes the loaded poll pages every four seconds without reloading. The browser test also delays a real pre-vote response and confirms it does not replace a successful vote. More polls and manual refresh remain available.

### Open channel thread refresh
With community flags enabled in an isolated browser/API setup, run the channel thread case under playwright.chat-products.config.js. It uses two accounts and checks that a new direct reply appears without a manual refresh. Background checks pause in hidden tabs; only the first page refreshes automatically.

### Remote call playback fallback
The isolated npm run verify:calls gate forces the recipient’s first HTML media playback attempt to reject. It then uses the visible retry control and verifies real synthetic audio/video tracks in Chromium, followed by hang-up and local track release. This is not a test of every browser autoplay policy or cross-network calling.

For current release status and exact verification scope, see [REMAINING_WORK.md](REMAINING_WORK.md).

## Native Android runtime gate

See [Android setup](docs/ANDROID_SETUP.md) for JDK 17, API 36 and Build Tools 35.0.0. The hosted compile/lint lane does not run instrumentation. On a suitable authorized isolated emulator or dedicated test device with the SDK already installed, from `apps/android` run:

```sh
./gradlew --no-daemon -PvirexoNative=true -Pandroid.builder.sdkDownload=false :app:connectedDebugAndroidTest
```

Use only test credentials and a disposable local API. The Room test uses a unique synthetic database and the Keystore test a unique test key and private no-backup file; they verify persistence, tamper failure and cleanup when executed. The debug app expects the emulator loopback bridge on port 5000. No actual device runtime, production account, published APK or new license acceptance has been verified here. Repeat sign-in, cold restart, expired/remote-revoked session, offline locked startup and explicit local forget in a rendered native journey before release.

The queued-reply migration instrumentation test constructs the exact version-1 synthetic Room table, upgrades to v2 without deleting legacy rows and checks nullable reply parent, review status and account-isolated retry/discard. Compile success alone is not a migration test pass.

Native conversation history/mark-read/edit/delete source integrated after [isolated Android build, lint, app unit tests and instrumentation compilation](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52666619899) passed. Repeat integrated CI and actual device execution remain pending; no APK uploaded or published.

Native people directory and real direct/group creation controls integrated after [isolated Android build and tests](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52670205155) passed. Repeat CI and actual Android interaction remain pending.

Native foreground Socket.IO connection and reconnect source integrated after [isolated Android build and tests](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52672752983) passed. Real local JVM socket tests cover three clients; physical Android lifecycle and network behavior still need device verification.

Native encrypted history candidate [CI 52701920176](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52701920176) passed debug APK assembly, lint, 32 guarded app unit checks, and instrumentation APK compilation. Regular CI 52701920214 passed. Exact integrated source passed 20 actual local Kotlin tests, two mailbox guards and lint. NativeHistoryCacheTest has not been run on a device; see Android setup for offline/revocation test.

Native foreground calls isolated [CI 52704364366](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52704364366) passed actual debug assembly, lint, 34 guarded app unit checks and instrumentation APK compilation; regular CI 52704364192 passed. Exact integrated rerun: 21 real local transport tests, two guards and lint. The call test exercises signaling and selected-session permissions using synthetic descriptions; real media transmission/device execution remains unverified.

Native explicit synchronized draft isolated CI 52707500411 and regular CI 52707500444 passed. Exact integrated local run: 22 actual Kotlin transport tests, zero failures/errors/skips, two guards and lint. Verify native rendered UI, account scope, conflicts and offline states on an authorized device.

Native profile/privacy isolated CI 52710953361 and regular CI 52710953369 passed. Exact integrated local Kotlin: 23 tests, zero errors/failures/skips, two mailbox guards and lint. Physical native screen rendering and privacy transitions need authorized device verification.

Native call history isolated 52715222798 and regular 52715222934 passed; exact integrated local Kotlin 23/23 including scoped history, two guards and lint. Verify physical Android list, pagination, expiry/failure and account isolation on an authorized device, plus actual audio/video separately.

Native text forwarding isolated Android 52739131954 and regular 52739131932 passed; fresh integrated local transport 25/25, no failures/errors/skips, two mailbox guards and lint. On an authorized Android device, verify destination selection, ambiguous retry, changed/deleted source, denied destination, and no duplicate copied text.

Personal report history: use isolated fixtures with two accounts, submit a visible report and check reporter-only status in Privacy settings. Refresh and older pages must not reveal target contents or another account's cursor. Local PostgreSQL 15/15, UI 2/2, targeted lint and production build passed; integrated Chromium CI pending.

Native direct-contact controls: use two synthetic accounts and two sessions for one account. Inspect old conversation history, cancel/confirm block, verify opposite-direction direct send/call denial, own blocked list, unblock, and account switch. The exact local real transport run passed 31/31; do not infer physical screen behavior from this result.
