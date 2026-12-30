# Virexo 2.0 remaining work and release gates

**Release verdict: PARTIALLY COMPLETE — not release-ready.** Updated Dec 30, 2026 (IST).
Evidence baseline: [72882010ee22d00ac2383dcbe1ccf91d56a968e5](https://github.com/Anantraj24/Virexo-Chat-app/commit/72882010ee22d00ac2383dcbe1ccf91d56a968e5).
The original ten phases remain in scope. This checklist separates source
implementation, isolated test evidence, physical-device verification and live
provider/deployment verification. It is not a percentage estimate.

Status meanings:
- **VERIFIED**: a specific behavior was exercised with a passing test; the surrounding release gate may still be open.
- **IMPLEMENTED BUT UNVERIFIED**: code exists, but the stated environment or acceptance criterion has not passed.
- **PARTIALLY IMPLEMENTED**: only part is complete.
- **MISSING**: the specified functionality has not been integrated.
- **EXTERNALLY BLOCKED**: confirmation depends on a missing toolchain, approved service, owner input or device.

## Checkpoint recovery

- [x] **VERIFIED** — Recovered visible thread refresh and remote-media playback recovery from the web checkpoint; see main commits `ee3fb96` and `c2fda11`.
- [x] **VERIFIED** — Recovered Compose/Room checkpoint passed hosted debug assembly and lint as an isolated patch against current transport. Exact app source integrated under `apps/android/app`; integrated native CI passed. No device behavior claimed.
- [x] **VERIFIED** — Preinstalled SDK checks, debug assembly, lint and instrumentation APK compilation passed in [hosted run 52651637249](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52651637249). No new SDK license acceptance performed. See [manual tasks](MANUAL_TASKS.md).
- [x] **VERIFIED** — Subsequent web, transport, benchmark and Redis checkpoints are on main; the hosted workflow passed on the evidence baseline. Keep direct main pushes recoverable; no force pushes, release publication or production data operations.

## 01 — Web UX

- [x] **VERIFIED** — Local responsive web workspace, authenticated inbox, thread, composer, notifications, basic light/dark themes and keyboard flows. Chromium layout checks used 360–1440px and local authenticated fixtures.
- [x] **VERIFIED** — On-demand workspace/search chunks and focus recovery; empty/loading/error and offline/reconnect paths receive local coverage.
- [ ] **PARTIALLY IMPLEMENTED** — Review remaining screens, dead controls, reduced motion, touch targets and contrast against the full screen inventory. Capture actual rendered screenshots at 360×800, 390×844, 412×915, 768×1024, 1366×768, 1440×900 and 1920×1080; do not infer physical-device or Safari results from Chromium.
- [ ] **IMPLEMENTED BUT UNVERIFIED** — Long-list behavior under realistic device and network load is not release-qualified.

## 02 — Backend and database

- [x] **VERIFIED** — Disposable PostgreSQL migration/rollback, readiness after database restart, shutdown with an authenticated socket, local persistence, standard error response and tested scoped contracts.
- [x] **VERIFIED** — Local Redis rate-limit readiness and opt-in two-instance delivery, presence, membership/session revocation and outage recovery. The community-ban scope was separately checked using Redis 7.4.12 (four focused tests passed).
- [x] **VERIFIED** — Distributed direct-chat last-seen with Redis-clock leases and a bounded activity record. Final device disconnect, surviving-device visibility, expired-lease fallback, independent privacy switches and Redis outage/restart tested across two local API instances. Unknown or lost activity returns no timestamp.
- [ ] **PARTIALLY IMPLEMENTED** — Complete broader success-response contract validation and explicit performance verification of connection pooling, indexing and large queries. Existing route-specific schemas and local presence are not proof of all endpoints or sustained scale.
- [ ] **EXTERNALLY BLOCKED** — Production database upgrade/backup and managed Redis behavior need an approved staging target. No migration or test against production data.

## 03 — Identity

- [x] **VERIFIED** — Password sessions, rotation preserving original expiry, session-scoped HTTP/socket revocation, isolated login/retry/refresh behavior and web session controls.
- [x] **VERIFIED** — Email OTP and Google sign-in/linking exercised with isolated test identities and provider doubles; production switches remain off.
- [x] **VERIFIED** — Google unlink via authenticated API and web Settings; a working password and active bound session are required, with account locking, password-reset/session-revocation races, challenge cleanup and subsequent Google-login denial verified locally. Existing sessions remain active by design; revoke them separately.
- [x] **VERIFIED** — Local password recovery: real reset token captured in synthetic mailbox; canonical configured origin, no raw token logs, cooldown, provider failure cleanup, single-use reset and account-isolated session revocation tested.
- [ ] **PARTIALLY IMPLEMENTED** — Complete account deletion confirmation, expired-session UX and cross-device checks; native auth and profile setup are not app-verified. SDK-free Kotlin auth capability discovery, email-code request/verify (synthetic provider), and linked-device list/revoke/all-device logout are locally verified; native email-code and linked-device UI passed isolated and integrated debug assembly, lint and three app input tests. Optional SDK-free credential-vault restoration against a real disposable API is verified; Android encrypted persistence and locked startup source compiled and is integrated; device runtime and provider delivery remain open. Do not add phone/SMS login.
- [ ] **EXTERNALLY BLOCKED** — Verify real Google consent/link/login and verified sender OTP and password recovery delivery in approved staging; use provider credentials only in a secret store.

## 04 — Realtime messaging

- [x] **VERIFIED** — Atomic text sends, duplicate retry protection, stable history cursor, web retry, receipt ordering/privacy, joined-room typing and reconnect recovery on local API and browsers.
- [x] **VERIFIED** — Kotlin transport history uses timestamp/ID cursor; same-account and peer Socket.IO sessions saw all three retried Kotlin writes (including one reply) exactly once.
- [x] **VERIFIED** — Local Kotlin reply reference, sender-only editing, deletion for everyone, read acknowledgement, wrong-account and deleted-parent rejection; independent Socket.IO sessions each saw one edit/delete, and peer history returned the expected state. Native reply and queue review source compiled with an additive Room migration; actual device persistence and mutation UI runtime remain unverified.
- [x] **VERIFIED** — Kotlin reactions (explicit toggle/remove), pins, and account-private saved message pagination and removal tested with the real disposable API, outsider denials, same-account refresh, and live peer events. Android UI and device cache are not verified.
- [x] **VERIFIED** — Kotlin scoped/global message search, public user search and private conversation search with paired timestamp/ID cursor. Search now masks another member’s private receipt timestamps; scope and deletion checks verified locally.
- [x] **VERIFIED** — New direct-chat setup enforces receiver admission preference, including shared community channel membership, existing pair access and concurrent duplicate prevention. Partial privacy changes merge under lock. Local mobile Settings-to-sender journey and Kotlin direct-chat request verified. Individual blocking and native UI remain open.
- [ ] **PARTIALLY IMPLEMENTED** — Verify full feature matrix across all client types: reactions, forwarding, edit/delete, replies, unread, pinned and saved messages, search, and shared contract enforcement.
- [ ] **EXTERNALLY BLOCKED** — A real Android client and rendered web client must jointly verify lifecycle and realtime messaging; existing Kotlin/Socket.IO tests are not physical or UI tests.

## 05 — Offline and multi-device sync

- [x] **VERIFIED** — Browser IndexedDB outbox across reconnect/restart, off-room replay, three browser sessions, missed edits/deletions, account-bound drafts, guarded cold startup and private cached history boundary. Saved-message revalidation removes remotely deleted items, and stale responses cannot undo removal.
- [x] **VERIFIED** — SDK-free Kotlin queued text/reply policy and duplicate send IDs tested against the same local API. Native reply/review source passed isolated assembly and lint, integrated CI pending; Room migration instrumentation is not executed.
- [ ] **PARTIALLY IMPLEMENTED** — Full native persisted history, durable background work and device verification of encrypted app-level credential restoration (SDK-free vault contract/revocation verified; native candidate compiled), native account isolation/revocation and complete browser/native bookmark, receipt, draft and reaction parity.
- [ ] **EXTERNALLY BLOCKED** — Run three independently authenticated sessions including the compiled Android app through actual disconnect/restart/reconnect/edit/delete and retry. Cold private browser history remains intentionally locked and other devices' offline queues cannot be forcibly erased by the server.

## 06 — Media

- [x] **VERIFIED** — Local private attachment validation, authorized download and preview, local image/voice/video, sender ticket claim, cancel/retry, expiration/deletion paths, and local galleries.
- [x] **VERIFIED** — SDK-free Kotlin private media ticket upload, owner preview/discard, stable-key claim, authenticated bounded download and deletion/outsider denials using local private storage. No device UI, persistent media outbox, streaming or live provider tests.
- [ ] **IMPLEMENTED BUT UNVERIFIED** — Cloudinary adapter uses isolated doubles; prove actual protected delivery, expiry, cleanup and old public-upload migration with approved staging.
- [ ] **PARTIALLY IMPLEMENTED** — Review image compression/large file workload and complete native media picker, camera, audio recording/playback, progress/cancel/retry and shared gallery on device.
- [ ] **EXTERNALLY BLOCKED** — Real storage service and Android device evidence, no migration of existing production assets without separate review.

## 07 — Groups, communities and channels

- [x] **VERIFIED** — Discovery, private invites, discussion/announcement channels, access checks, roles/moderation, bans, threads, and polls over local API and Chromium.
- [x] **VERIFIED** — Visible first thread page refresh and all loaded poll pages revalidate without reload; an older poll closes live in Chromium. Real two-instance Redis community-ban check revokes a channel while an unrelated direct conversation remains usable.
- [x] **VERIFIED** — Kotlin regular group creation, member lookup/add/remove, role replacement, ownership transfer and leave; concurrent group lifecycle changes serialize, direct pairs cannot use group leave, and ordinary member/moderator constraints hold. Native UI and community-specific transports remain open.
- [x] **VERIFIED** — SDK-free Kotlin community directory paging, creation, public join, private invite issue/revocation/acceptance, channel creation/enrollment, owner-only member lists and ban/unban. Real API enforces scope and announcement posting; disabled endpoint rejects without showing a false empty directory. Native UI remains unverified.
- [ ] **PARTIALLY IMPLEMENTED** — Older loaded thread pages still require manual refresh; refresh is HTTP revalidation, not a distributed live thread/poll stream. Android parity and notification permissions require additional end-to-end coverage.
- [ ] **EXTERNALLY BLOCKED** — Staged/production community operation and native device UI.

## 08 — Native Android and push

- [x] **VERIFIED** — Kotlin/JVM transport sign-in, refresh/logout, inbox, stable history, idempotent text outbox policy, and session-bound Android installation registry using disposable API tests.
- [x] **VERIFIED** — Generic wake queue, browser subscription enrollment/revocation and synthetic delivery contracts. No actual browser-provider or Android device receipt.
- [ ] **IMPLEMENTED BUT UNVERIFIED** — Integrated opt-in Compose/Room app: password and email-code sign-in, linked devices, inbox, text conversation, account-scoped foreground outbox with queued reply parent and review controls, Keystore-backed encrypted credential storage and server-verified locked startup. Exact candidate debug build/lint/tests passed; device UI, Keystore and Room instrumentation runtime are unverified, repeat CI pending.
- [ ] **MISSING** — WorkManager synchronization, Socket.IO client, Android Google, profile and remaining device flows (password/email-code and linked-device UI integrated; device runtime not verified), native messaging/media/community screens and settings, call UI/RTC, FCM device registration/refresh and background notification/deep links. Implementation must reuse existing backend contracts.
- [ ] **PARTIALLY IMPLEMENTED** — Notification feature parity, mentions, incoming calls, group preferences, muted chat and preview privacy/cleanup must be verified end-to-end across providers and devices.
- [ ] **PARTIALLY IMPLEMENTED** — Preinstalled SDK Platform 36 / Build Tools 35.0.0, debug assembly, lint and test APK compilation passed for the exact candidate; repeated successfully on integrated main; now run emulator/real-device and signed-in isolated workflows. Debug binary built but not published or delivered. Hosted runner has no accessible KVM or preinstalled system images; emulator instrumentation needs a suitable environment.

## 09 — Direct voice and video calls

- [x] **VERIFIED** — Local opt-in one-to-one browser voice/video, synthetic transmitted audio/video tracks, calls through isolated TURN, playback retry if autoplay is blocked, hangup and local tracks released.
- [ ] **PARTIALLY IMPLEMENTED** — Complete/verify direct-call history and failure paths including reconnect, busy/missed/timeout flows and account isolation on both client types. Native audio routing, Bluetooth, camera switching, permissions and background incoming-call handling remain open. Group calling is explicitly outside this release.
- [ ] **EXTERNALLY BLOCKED** — Two-network HTTPS/TLS TURN, physical-device voice/video and Android-to-web/Android-to-Android interoperability require approved staging and compiled Android clients.

## 10 — Optimization, testing and release

- [x] **VERIFIED** — Latest baseline [hosted web/API workflow](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52615484862) passed: 285 API tests (one optional Redis test skipped), 100 web tests, workspace/onboarding/call/product Chromium lanes and Kotlin transport. Optional Redis coverage was run separately locally.
- [x] **VERIFIED** — Local serial and five-room concurrent benchmark for 20, 50, 100 connected clients. Five-room run: 75 stored writes, 850 exact deliveries, no missing/duplicate/cross-room deliveries. See [performance evidence](docs/PERFORMANCE_REPORT.md) for measured latency and scope.
- [ ] **PARTIALLY IMPLEMENTED** — Sustained realistic workload, large histories, simultaneous media uploads, database connection-count and pooling measures, device render performance, and staging observability/rollback need verification. Local combined-process resource samples are not production capacity.
- [ ] **PARTIALLY IMPLEMENTED** — Keep deployment, security, migration/rollback and owner docs current. See [owner handoff](docs/OWNER_HANDOFF.md) and [verification ledger](FINAL_VERIFICATION.md). Complete final acceptance review after native and staging gates.
- [ ] **EXTERNALLY BLOCKED** — Public API health/readiness and correct Firebase API origin, verified staging credentials/actual provider delivery, native device qualification. No production release, new paid service or public load test is authorized.

## Owner-only gates vs. independent engineering

The hosted build succeeded using preinstalled SDK and existing license files. Next repeat the gate for the integrated app, add native feature coverage, and run device tests on an existing authorized SDK environment or supported hosted emulator; do not accept new terms or publish. The hosted gate is a correct public HTTPS API origin and an approved staging workspace with genuine provider configuration. Obtain the owner’s approval for new live-services changes; do not request credentials in chat.

In parallel, continue repository-only work: account lifecycle checks; native SDK-free contracts; source integration when buildable; remaining web UI and multi-client regressions; local sustained workload/large-history checks. Re-evaluate after each verified commit. No phase is fully release-verified merely because its local tests are green.

Native conversation history/mark-read/edit/delete source integrated after [isolated Android build, lint, app unit tests and instrumentation compilation](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52666619899) passed. Repeat integrated CI and actual device execution remain pending; no APK uploaded or published.

Native people directory and real direct/group creation controls integrated after [isolated Android build and tests](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52670205155) passed. Repeat CI and actual Android interaction remain pending.

Native foreground Socket.IO connection and reconnect source integrated after [isolated Android build and tests](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52672752983) passed. Real local JVM socket tests cover three clients; physical Android lifecycle and network behavior still need device verification.

Native private attachment picker/upload/send retry, bounded image preview and explicit save-copy source integrated after [isolated Android build, lint and actual app unit checks](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52676706040) passed. Native runtime/physical-device, interrupted media queue persistence remains open. Real Cloudinary remains externally blocked.

Native reactions, pin/unpin, saved-message list/removal and search source integrated after [isolated Android build, lint and app unit tests](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52679222687) passed. Actual Android runtime, native forwarding, richer profile/settings, background queue, calls and provider delivery remain open.

Native group and community directory/management, recipient-bound private invitations, moderation, channel threads and polls integrated after [isolated build, lint and app tests](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52684667034). Actual Android interaction, group notification preference, background media and native calls still need verification/implementation. Thread/poll view is bounded; not unlimited native pagination.

Native WorkManager network-constrained text-outbox scheduling and account-scoped restoration integrated after [isolated build, lint and app unit tests](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52688883728). Native device execution, process death recovery, background scheduling and draft synchronization remain unverified/open. Next: native Google authentication and FCM (provider configuration still required).

Native Google challenge backend implemented and targeted tests passed. Browser and Android proof scopes are separate, the new flag defaults off, and link/login requires valid existing account linkage. Native Credential Manager UI compilation and genuine Google OAuth device verification remain open.

Native Google Credential Manager candidate is staged separately until the actual Android build, lint and app unit checks succeed. Google provider remains disabled by default; no real Android credential chooser, account linking or login device verification yet.

Native Google Credential Manager login, linking and unlinking controls integrated after successful isolated Android and regular CI. Real Google OAuth credentials, configured OAuth signing identity, actual device login/link validation and native integration CI remain separate gates. No APK uploaded.

Native push backend data-only wake and independent per-account device/browser registration limiter tested locally (21/21). Native Firebase client configuration, actual provider delivery, group/mentions/call wake and device logout/permission lifecycle remain open.

Native FCM candidate staged for isolated Android compilation. Provider config must remain opt-in; actual phone delivery, token/installation lifecycle and background behavior are not verified.

Native FCM optional registration/consent and generic direct-message wake client integrated after isolated Android/regular build success. Firebase provider configuration, actual device permission/lifecycle and delivered notification behavior, group/mention/call wake parity remain unverified/open.

Native encrypted opt-in history cache staged for isolated Android compilation. No physical Android Keystore/restart/cache-revocation instrumentation run or APK delivery.

Native encrypted recent text/inbox offline cache is integrated following successful isolated Android and regular CI. It is opt-in and cannot substitute for online account verification or authorization. Actual device cache encryption, consent/revocation, process lifecycle and integrated CI remain separate gates; cold-start offline session unlock is intentionally not implemented.

Native foreground one-to-one WebRTC candidate staged for isolated Android compilation. Native signaling verified with synthetic SDP/ICE via real disposable backend and multiple sessions; actual transmitted audio/video, device runtime, Bluetooth, network recovery and background incoming calls remain open. Calls remain behind the existing backend feature flags.

Native foreground one-to-one voice/video source integrated after isolated Android and regular CI passes. Native physical-device media, Android-to-web and Android-to-Android transmitted audio/video, forced relay, Bluetooth, reconnect continuity, incoming/background notifications and call lifecycle verification remain open. This is not a claim of device-ready calling; the backend flags remain opt-in.

Native explicit synchronized draft controls staged for isolated Android compilation. Shared API version/replay/clear and separate account tests passed, but actual Android UI, cross-device live UI refresh, offline drafts and auto-save are not verified or implemented as applicable.

Native explicit synchronized drafts integrated after isolated Android and regular CI passed. Manual refresh/save/load/clear and shared server version logic have local transport coverage; automatic synchronized UI refresh, autosave, persistent offline draft and actual Android device verification remain open.

Native own-profile editing and privacy controls staged for isolated Android verification. Transport checks passed. Avatar changes, block/report management, account deletion, actual Android rendering and provider/device lifecycle remain separate gates.

Native own-profile editing and per-field privacy controls integrated after isolated Android and regular CI passed. Physical device/UI, avatar, block/report and account deletion/confirmation are outstanding; do not infer full settings parity from compilation and local API tests.

Private bounded call-history API is implemented and locally tested; regular hosted CI, native history screen compilation/device execution and web history parity remain separate. Production call data is not accessed.

Native authenticated call history staged for isolated Android compilation; local transport tests passed. Actual device rendering, separate-device calls, real media and background/missed-call notification integration remain open.

Native private call-history screen integrated after successful isolated Android and regular CI; local participant history, bounded pages and outsider denial passed. Actual native UI, real audio/video, separate-device relay and incoming/background notification behaviour remain unverified. Web call-history UI is now integrated as documented below.

Browser generic direct-message push now respects existing desktop notification preference before enqueue and again before delivery. Group notification preferences, per-conversation mute, mentions, background call wakes and real provider verification remain open.

Native bounded multipart upload progress and active cancellation integrated after isolated Android and regular CI passed. Actual local cancellation, monotonic progress, private-upload/read/send transport tests passed; native UI/device behaviour and persistent upload recovery are still unverified. Integrated hosted CI pending.

Native scoped camera capture integrated after isolated Android and regular CI passed. Camera-specific instrumentation APK compiled; actual camera capture, permission denial, cleanup lifecycle and device upload still require physical or emulator verification. Web history candidate hosted Chromium checks passed and the reviewed source is now integrated.

Private web call history integrated after successful isolated hosted Chromium verification; explicit refresh and pagination, terminal call outcomes, participant-only access and outsider isolation verified in isolated local services. Integrated CI pending. Cross-network and real provider/device calls remain open.

Native bounded private audio/video playback integrated after successful isolated Android build and local real transport checks; actual playback, focus, decoder and cleanup lifecycle still require physical or emulator testing.

Private report authorization and web report dialog are now implemented: membership-scoped message/room access, bounded inputs, per-account submission budget, pending duplicate serialization and validated web receipt. Fresh local API/web checks passed; integrated hosted browser regression, native reporting, block/unblock, moderator workflow and account deletion remain open.

Native bounded foreground voice recording integrated after isolated Android SDK assembly and WAV app unit checks passed. Actual microphone recording, device audio playback, permission lifecycle and persistent media recovery remain unverified.

New message/group notification creation now applies active recipient and live membership checks, mention opt-out, duplicate serialization and a fresh pre-dispatch check. Historical notification visibility, per-conversation mute, group/mention/call provider push wakes and physical device delivery remain open.

Native-compatible idempotent text forwarding API implemented and fresh local API tests passed; integrated hosted CI and native UI remain separate. Legacy web forwarding remains compatible.

Native scoped text forwarding is integrated following isolated Android and regular CI success; fresh local transport 25/25. Supports explicit destination and stable retry for canonical plain text only. Physical device UI, multimedia forwarding, persisted uncertain retry across restart and integrated CI remain separate.

Personal report status history implemented in authenticated API and web privacy settings, reporter-only and status-only. Fresh local real tests/build passed; integrated browser regression, native submission/status UI, individual block list and moderation workflow remain separate.

Native private report submission and personal report history candidate staged for isolated build verification. Scoped source targets and reporter-only status local transport verified; SDK/device UI, individual blocking, account removal and actual moderation remain separate.

Native private report submission and personal status integrated after corrected isolated SDK and regular checks passed; fresh real transport tests passed. Physical UI, account blocking/deletion, and moderation remain open; integrated CI pending.

Historical in-app notification visibility is locally verified for recipient and live membership, deleted targets, safe paging, and stale browser state. Hosted Chromium review, group/mention/call provider wakes, per-chat mute and physical notification delivery remain separate.

Native account signup and reset candidate passed fresh real transport tests on the actual integrated notification-history source. Await isolated SDK verification and subsequent integration; real provider email delivery and device interaction remain separate.

Native signup and password recovery source integrated after isolated Android and corrected regular CI passed; fresh local 28/28 checks. Real delivery, device UI and integrated CI remain separate.

Native shared media gallery candidate staged; local authorized metadata pagination and byte retrieval verified, SDK and physical file export remain pending. Native thumbnails and persistent upload recovery remain separate.

Native shared media gallery integrated after isolated SDK/regular and fresh local 29/29 checks. Actual file-export permission lifecycle, native device UI and external provider remain unverified; integrated CI pending.

Gallery integrated Android and regular CI passed. Private conversation mute API/web and backward-compatible migration verified locally; hosted real-browser regression, native parity and externally configured push delivery remain separate.

Native conversation mute candidate prepared for isolated SDK CI; live account-scoped API read/write verified in transport. Real device and push provider behavior remain open.

Native conversation notification mute has exact verified transport and isolated SDK source; integrated CI, physical UI and real push delivery remain separate. Group/mention notifications require distinct consent and local verification before enabling.

Direct contact blocks implemented for API and web, local verification passed; hosted browser and native account-scoped controls remain next. External provider and physical-device checks remain open.

Native direct contact controls and blocked account list prepared and transport verified; isolated native SDK and integrated CI remain pending.

Native contact block source integrated locally and disposable API/transport verified. Await integrated hosted gates and physical Android checks; continue durable pending-media recovery, explicit group/mention notification choices, protected account closure, and full release verification.

Durable attempted-media recovery staged for isolated Android verification; unsent ticket retention and encrypted raw upload retry remain subsequent independent checkpoints.

Attempted-send receipt persistence has local and isolated SDK evidence; integrated gates and real Android recovery checks remain. Unsent ticket and interrupted raw upload recovery are separate upcoming source checkpoints.

Group/mention push settings implemented locally for API/web, 50 PostgreSQL checks passed. Native account choice and actual provider delivery remain separate.

Native group/mention push choice staged for isolated SDK verification; physical-device screens and actual provider delivery remain open.

Native group push choice isolated SDK and local transport verification passed; integrated gates and physical/provider delivery verification remain. Unsent uploaded media retention follows.

Unsent uploaded-ticket retention is prepared; isolated native SDK and real device restart/Keystore behavior verification remain. Encrypted raw file recovery follows.

Native group/mention notification preference integrated checks succeeded. Encrypted unsent ticket retention has exact source and isolated SDK evidence; integrated checks and effective restart/Keystore behavior on a device remain open. Raw interrupted uploads are separate.

Interrupted raw attachment upload recovery has reviewed source and local transport/codec evidence; isolated native SDK and integrated gates plus physical device verification remain required.

Encrypted unsent ticket retention passed integrated web/API and native CI. Interrupted raw upload recovery has guarded exact source, passing isolated SDK and local transport/codec evidence; integrated checks and device process-death/Keystore verification are required. No claim of streaming, native image compression or real Cloudinary delivery.

Account closure API and web source is opt-in and disabled by default. Current-password and bound-session checks, typed confirmation, ownership protection, anonymization and the failure path have synthetic evidence. Native closure and on-device cleanup, provider cleanup/retention, operator staging and owner approval for production enablement remain release gates.

Native account closure has reviewed exact source and synthetic local transport evidence; isolated SDK and integrated CI remain required. No production enablement; physical account cleanup and external media/retention checks remain.

Protected raw upload recovery passed integrated Android and web/API CI. Account closure API/web passed full hosted regression; native guarded closure source passed isolated SDK and local transport evidence. Integrated gates and actual physical cleanup, provider retention and approved production staging remain. Keep the feature off.

Native foreground audio route selection has source and pure route-policy evidence, including platform-observed choices and safe legacy default/speaker behavior. Await isolated Android SDK and physical Bluetooth/route-change verification; background calls remain separate.

Native account closure passed integrated Android and web/API CI. Foreground communication route selection has local policy and isolated Android SDK evidence. Verify physical Bluetooth/wired/USB/earpiece/speaker changes and legacy system routing separately; background ringing is not covered by this control.

Opt-in incoming-call wake server/API and browser source has local migrated database, provider-double and web evidence. Native client revalidation, actual Web Push/FCM worker cadence/device behavior, reliable background ringing and external cross-network media remain separate. Leave CALL_PUSH_WAKE_ENABLED=false until staged.

Native incoming-call generic notification source has live local transport/policy evidence, but isolated SDK and integrated gates, actual provider/background scheduling, device action and media runtime remain unverified. No foreground-service background ringing or automatic answer claim.

## Native incoming call update
- [x] **VERIFIED** — Default-off, consent-scoped generic incoming call wake integrates native live authenticated eligibility checks, short expiry, deduplication and foreground refresh; candidate debug APK, lint, app unit guards and instrumentation APK compilation passed.
- [ ] **IMPLEMENTED BUT UNVERIFIED** — Actual FCM delivery, background worker timing, notification tap/deep-link and account/session cleanup on physical devices.
- [ ] **PARTIALLY IMPLEMENTED** — Full background ringing and background call lifecycle/media; foreground call source is not proof of device interoperability.
