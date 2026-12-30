# Virexo 2.0 remaining work and release gates

**Release verdict: PARTIALLY COMPLETE — not production-qualified.**

**Verified feature-source baseline:** [5d1b487b7dba016ea8f9088da69d2427c0b4f8d0](https://github.com/Anantraj24/Virexo-Chat-app/commit/5d1b487b7dba016ea8f9088da69d2427c0b4f8d0); [web/API 52814810019](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52814810019) and [Android 52814810020](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52814810020) completed successfully. The final documentation and expanded QA commit must independently pass its hosted checks before being reported as verified.

Actual hosted baseline: 375 API tests passed, 1 skipped; 137 web tests passed, 46 reported Chromium cases; Android debug APK 64,031,480 bytes, SHA-256 `b59a750db6600b00ea466e563631c61d41451af4d31873efb71f6ef461c7a821`, 53 guarded app checks, lint and instrumentation APK compilation. Native device instrumentation was not executed; no public APK uploaded.

## Acceptance criteria by phase

The checks below distinguish **VERIFIED** (the stated behavior has passing local or hosted CI evidence), **IMPLEMENTED BUT UNVERIFIED** (source exists, the specific acceptance environment does not), **PARTIALLY IMPLEMENTED** (substantial but incomplete), **MISSING** (not implemented), and **EXTERNALLY BLOCKED** (requires approved provider, hosting or actual device). A phase is not fully release-qualified until all required gates pass.

### Checkpoint recovery and Git workflow
- [x] **VERIFIED** — Recovered the web channel-thread refresh and remote-call-media playback recovery checkpoints; exact changes integrated without resetting to an older commit.
- [x] **VERIFIED** — Recovered the native Compose/Room candidate, incrementally integrated existing transport and subsequent native source. All commits were made directly to main with expected-head checks; no force push, extra branch, PR, production-data test or public release.
- [x] **VERIFIED** — Actual Android debug assembly, lint, app unit checks and instrumentation APK compilation used preinstalled SDK Platform 36/Build Tools 35.0.0. See final CI evidence. No new SDK terms accepted.
- [ ] **EXTERNALLY BLOCKED** — Execute instrumentation and real installed-app journeys; hosted runner had no usable KVM/preinstalled image. APK assembly is not physical-device evidence.

### 01. Web UI/UX
- [x] **VERIFIED** — Real rendered Chromium workspace: inbox, composer/thread, details, light/dark, back/Escape/search keyboard, visible controls, multilingual long-message wrapping, and no horizontal overflow at 360×800, 390×844, 412×915, 768×1024, 1366×768, 1440×900 and 1920×1080. Synthetic layout fixtures only; real API and socket scenarios are tested separately.
- [x] **VERIFIED** — Local real authenticated browser workflows, saved-message deletion refresh, notification settings, account closure, direct block and media flows; lazy workspace/search chunks and protected offline startup.
- [ ] **PARTIALLY IMPLEMENTED** — Full screen inventory audit (including settings, all role variants, accessible contrast/touch targets/reduced motion); long-list rendering under real device/network load.
- [ ] **EXTERNALLY BLOCKED** — Physical Android Chrome, iPhone Safari, installed Android native visual and accessibility checks.

### 02. Backend / PostgreSQL / Redis
- [x] **VERIFIED** — Disposable schema migrations, rollback/transactions, graceful shutdown, database readiness after outage and restart, linked user/room/message persistence, shared REST error shapes, redacted bounded requests.
- [x] **VERIFIED** — Real local Redis HTTP rate limiting, two-instance Socket.IO fanout, presence/last-seen leases, membership/session revocation, Redis outage and recovery. Optional Redis is a separate local verification lane, not claimed for every hosted CI run.
- [x] **VERIFIED** — Stable paired cursor, scoped idempotency keys, transactional sends, group ownership/invitation and contact privacy locking. Short multi-room workload recorded query/connection/resource measurements.
- [ ] **PARTIALLY IMPLEMENTED** — Broader success-response schemas/contracts; comprehensive query/index and connection-pool profiling/soak.
- [ ] **EXTERNALLY BLOCKED** — Approved staging migration/schema-upgrade/backup-restore and managed Redis failover. No live production database changes.

### 03. Authentication / identity
- [x] **VERIFIED** — Password sign-in and recovery with test mailbox, session-bound access, token rotation/expiry/revocation, Google link/unlink, email-code fallback and isolated provider proof. No phone/SMS.
- [x] **VERIFIED** — Native Kotlin transport and compile-tested password/OTP, Google-capable Credential Manager, linked devices/remote logout/profile/username and locked recovery screens. Actual provider and device use separate.
- [x] **VERIFIED** — Opt-in closure API/web: current bound session, password and typed confirmation; ownership rejection; synthetic tombstone, scoped local cleanup and no automatic replay on failed reauthentication. Native exact 204/deny transport and compile-tested native confirmation source. Off by default; no real account deletion.
- [ ] **IMPLEMENTED BUT UNVERIFIED** — Physical device vault/process recreation, expired/revoked-session UI, account creation/profile and closure cleanup.
- [ ] **EXTERNALLY BLOCKED** — Actual approved Google OAuth, native signing configuration, verified sender OTP/reset delivery, real cross-device sign-in; production closure staging/retention policy and explicit enablement approval.

### 04. Realtime messaging
- [x] **VERIFIED** — Local API/browser/Kotlin text/replies, stable history pagination, join/typing/presence, delivery/read monotonicity/privacy, reconnect, ordered catch-up, duplicate retry protection, edit/delete, reactions, pins, private bookmarks/search and scoped direct admission/contact block.
- [x] **VERIFIED** — Native inbox, direct/group conversations, replies/edit/delete, receipts, search, reactions, bookmarks, pin/unpin, text forwarding and contact/people controls in source; SDK builds/transport/policy tests passed.
- [ ] **PARTIALLY IMPLEMENTED** — Comprehensive native forwarding of nontext media, online presence UI/lifecycle and long-history parity.
- [ ] **EXTERNALLY BLOCKED** — Actual native/web three-session matrix covering edits, deletes, replies, forwarding, unread badges, reactions, pin/save, search, reconnect and exactly one logical message.

### 05. Multi-device / offline
- [x] **VERIFIED** — Web IndexedDB text outbox across restart, replay from inbox, three synthetic browser sessions, missed edits/deletion, protected static shell, scoped draft/version conflicts and saved-message stale response protections.
- [x] **VERIFIED** — SDK-free native transport/reconnect/retry and native Compose/Room account-specific text outbox, WorkManager network scheduling, encrypted history/session source, queued replies/review/discard and privacy guard compiled and tested in CI.
- [ ] **PARTIALLY IMPLEMENTED** — Full automatic durable native draft synchronization and native media/forward/message-list parity; intentional private startup lock remains.
- [ ] **IMPLEMENTED BUT UNVERIFIED** — Room migration/process-death, WorkManager timing, restart, real revocation and account cache/Keystore tamper behavior. Remote logout cannot erase another device while offline.
- [ ] **EXTERNALLY BLOCKED** — Actual Android/web Account A plus Account B sessions while device is offline, restarted and reconnected; verify order, receipts, draft, bookmarks, reaction/edit/delete and deduplication.

### 06. Private media
- [x] **VERIFIED** — Local private file ticket, membership/owner authorization, MIME/signature and size restrictions, expiry, claim/idempotent retry, private peer downloads/outsider denial, gallery and cleanup. Cloudinary storage adapter with isolated provider doubles.
- [x] **VERIFIED** — Native picker, camera, video/document/voice, preview/playback, progress/cancel/retry and bounded private media gallery source compiled and transport verified.
- [x] **VERIFIED** — Native protected attempted-send receipt, unsent uploaded ticket and raw interrupted-upload recovery; explicit retry/discard only, no automatic send, account/room generation/access checks; codec/tests and debug/instrumentation APK compilation. Short workload checked 30 protected images, byte-exact reads and outsider denials.
- [ ] **PARTIALLY IMPLEMENTED** — Native image compression, scalable streaming/resumable large files and full native sharing parity.
- [ ] **IMPLEMENTED BUT UNVERIFIED** — Device camera/microphone, player, encrypted storage/restart and interrupted upload lifecycle.
- [ ] **EXTERNALLY BLOCKED** — Actual private Cloudinary expiry/delivery/deletion and legacy public asset migration rehearsal.

### 07. Groups / communities / channels
- [x] **VERIFIED** — Local group creation, owner/admin/member role operations, safe invitations, public/private admission, announcement channels, threading/polls, moderation, bans and two-instance membership revocation.
- [x] **VERIFIED** — All loaded poll pages revalidate while visible; first thread page refresh, actual browser channel access changes. Native group/community directory, channel creation/admission/invitations, moderation, threads, polls and group/mention preference source compiled and transport tested.
- [ ] **PARTIALLY IMPLEMENTED** — Older loaded thread replies require HTTP/manual refresh; not a full distributed thread event stream. Full native organization/channel role and notification parity.
- [ ] **EXTERNALLY BLOCKED** — Real Android/web live group admission/revocation, moderator and privacy scenarios plus real group/mention delivery.

### 08. Native Android / push
- [x] **VERIFIED** — Real Kotlin/Compose Material 3 app (no WebView), native auth/screens/settings, Room, WorkManager, Socket.IO, camera/media, community tools, session controls, FCM registration logic. SDK debug assembly, lint, app unit tests and compiled instrumentation APK.
- [x] **VERIFIED** — Generic message wake, opt-in registration and removal, simulated Web Push/FCM envelopes, session/account and membership checks, conversation mute, direct contact block, group opt-out/mentions/all selection. Provider doubles do not prove delivery.
- [x] **VERIFIED** — Default-off incoming-call wakes with separate explicit consent, short expiry, scoped recipient/registration/mute/block/session validation, deduplicated generic FCM/Web Push payload, live app recheck and native/Browser tap-to-open behavior; local API/transport/provider-double tests and SDK compilation. No auto-answer or foreground service.
- [ ] **PARTIALLY IMPLEMENTED** — Robust native background incoming ringing and live-call service/lifecycle, richer notification preview/settings parity; delivery of an actual interruptive alert is not guaranteed.
- [ ] **IMPLEMENTED BUT UNVERIFIED** — Actual app install, navigation/touch, theme, accessibility, foreground/background/restart, provider token refresh, logout/room cleanup and system notification permission behavior; physical devices only.
- [ ] **EXTERNALLY BLOCKED** — Approved Firebase/FCM and Web Push configuration and real staged receipt and retry.

### 09. Voice / video
- [x] **VERIFIED** — Local browser one-to-one audio/video transmitted synthetic media, local direct and forced TURN paths, remote autoplay recovery, accept/reject/timeout/busy/cleanup, call history and participant authorization.
- [x] **VERIFIED** — Native foreground one-to-one WebRTC/signaling control and call history source, permission, mute/speaker/camera and SDK compilation. Not real native transmitted media proof.
- [x] **VERIFIED** — Native foreground audio route picker compiles and passes pure route policy: selects Android-reported compatible Bluetooth/wired/USB/earpiece/speaker on API 31+, system default/speaker on API 26–30, reports observed selection and clears routing on teardown.
- [ ] **PARTIALLY IMPLEMENTED** — Reliable native background ringing and media/network lifecycle across app backgrounding; generic incoming-call notification is not a foreground call service. No group calls in this release.
- [ ] **EXTERNALLY BLOCKED** — Physical Android-to-Android and Android-to-web audio/video, actual STUN/TURN TLS across separate networks, route changes and recovery.

### 10. Optimization / release
- [x] **VERIFIED** — Local migration/lint/API/web/build/Chromium/call/media/sync/Kotlin suites, hosted actual Android assembly, lint, guarded unit and instrumentation APK compilation.
- [x] **VERIFIED** — Reproducible loopback 20/50/100 socket workload, multiple rooms, seeded histories, reconnects and concurrent private images; actual counts and latency/resource results in `docs/PERFORMANCE_REPORT.md`. Not a production load test.
- [ ] **PARTIALLY IMPLEMENTED** — Sustained soak, real device scrolling/latency, native background calls, complete media/draft parity and comprehensive contract/security/accessibility coverage.
- [ ] **EXTERNALLY BLOCKED** — Confirm deployment health, correct HTTPS web API URL, staging credentials, schema backup/restore, cross-network/device runtime, free-tier capacity and operator private-beta/release approval.

## Release blockers and next steps

The important unresolved engineering tasks are native background call service/ringing and comprehensive sync, draft and media parity, plus broader accessibility and sustained capacity checks. External owner/staging requirements are separate: physical Android device/emulator (instrumentation and three sessions), approved provider settings, healthy deployed backend and HTTPS frontend, backup/upgrade rehearsal and approval to enable features. No production launch is claimed. See [known issues](KNOWN_ISSUES.md), [manual tasks](MANUAL_TASKS.md), [deployment](docs/DEPLOYMENT.md), [worker/hosting runbook](docs/RUNBOOK.md), and [security model](docs/SECURITY_MODEL.md).
