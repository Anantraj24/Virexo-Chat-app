# Owner handoff

**Release verdict: PARTIALLY COMPLETE.**

**Verified feature-source baseline:** [5d1b487b7dba016ea8f9088da69d2427c0b4f8d0](https://github.com/Anantraj24/Virexo-Chat-app/commit/5d1b487b7dba016ea8f9088da69d2427c0b4f8d0); [web/API 52814810019](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52814810019) and [Android 52814810020](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52814810020) completed successfully. The final documentation and expanded QA commit must independently pass its hosted checks before being reported as verified.

Actual hosted baseline: 375 API tests passed, 1 skipped; 137 web tests passed, 46 reported Chromium cases; Android debug APK 64,031,480 bytes, SHA-256 `b59a750db6600b00ea466e563631c61d41451af4d31873efb71f6ef461c7a821`, 53 guarded app checks, lint and instrumentation APK compilation. Native device instrumentation was not executed; no public APK uploaded.

## What the owner needs to do

No credentials are required to review or run the local project. Use [the testing guide](../TESTING_GUIDE.md), [phase checklist](../REMAINING_WORK.md), [deployment guide](DEPLOYMENT.md), and [manual setup](../MANUAL_TASKS.md). Do not enable deployment, provider flags or test account deletion against actual users until approved staging passes.

1. **Authorized device:** install a locally built debug APK on an approved Android test device or suitable emulator. Run instrumentation and verify three independent sessions (Account A on Android and web, Account B separately) for restart, offline queue, edit/delete, receipts, data isolation, protected media and explicit account closure. Hosted CI compiled the test APK but did not execute a device.
2. **Staging host and storage:** identify the existing correct Render/API service and Firebase site, confirm actual deployed commit and healthy /health and /ready, configure the HTTPS API origin and exact CORS origins, then rehearse backup and migration on a staging copy. Previous deployed bundle referenced localhost and API health returned 404; these remain unverified, not solved by a push.
3. **Provider configuration:** use existing authorized Google Web/native OAuth clients and signing identity, verified email sender, approved Cloudinary private storage, Firebase/FCM and Web Push, and TURN/TLS. Store credentials only in service secret interfaces, not chat/Git. Test actual delivery, token lifecycle and private media deletion. No paid tier, new accounts or service activation was authorized.
4. **Engineering and release qualification:** native background call service/ringing, physical Bluetooth route changes, more complete native draft/media/forwarding and long-history parity, broad device accessibility and sustained performance remain. The short loopback 100-client workload is not a production capacity guarantee. Do not describe these code gaps as solely credential blockers.
5. **Release approval:** review [security boundaries](SECURITY_MODEL.md), [account closure semantics](ACCOUNT_CLOSURE.md), [known issues](../KNOWN_ISSUES.md) and regression evidence. Keep account closure and untested provider flags off; approve the beta/release only after the actual staging and device checks. Android debug assembly is not a public release, no APK was published.

## What is already in the project
Web/API, native Compose/Room/WorkManager/Socket.IO source, shared contracts, PostgreSQL migrations, protected attachment transport, groups and channel moderation, local call relay verification, automation test/CI scripts and reproducible local performance workload are in the existing monorepo. Roll back with reviewed `git revert` on main where appropriate and separately protect/restore the database; do not rewrite published history.
