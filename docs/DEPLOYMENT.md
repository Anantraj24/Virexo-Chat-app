# Deployment and release checklist

**Current status: not production-ready.** GitHub CI proves the recorded source checks, not a live deployment. No paid upgrades, new provider accounts, production migration or public Android release were authorized for this development checkpoint.

## 1. Local baseline

Use Node.js 24, npm, PostgreSQL and optional Redis; see [local testing](../TESTING_GUIDE.md). Use a separate loopback database named `virexo_test` for automated tests and a different local database for manual testing. Do not put real credentials into committed files, chat, fixtures or logs.

```sh
npm ci
npm run build -w apps/api
# Point DATABASE_URL only to the disposable local test database first:
npm run verify:local
npm run verify:chat-products
npm run verify:calls
npm run verify:browser-push
npm run verify:android-transport
```

## 2. Staging backend (Render-compatible)

Use an existing approved workspace/plan. The checked-in render.yaml is a template, not evidence that a service exists or is healthy. Configure the correct production/staging HTTPS API origin, `DATABASE_URL`, distinct access/refresh signing secrets and exact `CLIENT_URL` origins in the service secret/config store. Optional credentials belong to the matching provider's approved staging project. Leave feature switches off until their acceptance tests succeed; notably `ACCOUNT_CLOSURE_ENABLED=false`. Do not automatically create/upgrade infrastructure.

Before migrating any shared database, back up and independently restore a copy, compare schema and migration status, review compatibility and obtain the operator's scoped approval. Apply only tracked migrations to an approved staging copy first. See [runbook](RUNBOOK.md), [manual tasks](../MANUAL_TASKS.md) and [hosting release](hosting-release.md). Do not seed production or reuse test credentials. PostgreSQL, not Redis, is durable message storage.

Verify the actual deployed commit, `/health` and `/ready` with healthy JSON, credentialed CORS and Socket.IO connectivity. Source has Render autoDeploy enabled; this alone is not proof of deployment. Earlier observed public health/ready returned 404; recheck under approved staging before release. If staging fails, pause rollout and diagnose; use a safe git revert for published source, not history rewrites, and separately handle any database change.

## 3. Web frontend (Firebase Hosting)

Set `VITE_API_URL` to the correct authorized HTTPS API origin (not a secret and not a URL with a duplicated API path). Set `VIREXO_WEB_ORIGIN` if a different staging web origin is used. The documented public web bundle previously referenced localhost. This must be corrected and independently verified before a public beta. Run `npm run build:hosting` only after configuring the approved backend; this preflight checks readiness/CORS. Inspect the generated bundle and test local production preview. Firebase deploy is a separate owner-authorized operation: existing `npm run deploy:firebase` uses the project's configured hosting, never an unrelated account. Follow [hosting release](hosting-release.md) rather than guessing a target.

## 4. Native Android

Use the approved/preinstalled SDK and Android Studio setup in [Android setup](ANDROID_SETUP.md). `cd apps/android && ./gradlew -PvirexoNative=true :app:assembleDebug` from the repository root produces a debug APK; run lint, unit checks and instrumentation on an authorized emulator/device. Debug assembly alone is not a device runtime result. Configure a staging API HTTPS URL, Google signing fingerprints and Firebase app identity only as documented. Do not share signing keys or publish a store release without separate approval.

## 5. Optional provider and private-beta gates

- Google and verified email sender: complete password fallback, link/unlink, OTP/reset, account/device revocation from physical devices.
- Cloudinary: test authorized uploads, expiring unpublished drafts, outsider denial, removal and external cleanup; plan legacy asset migration.
- FCM and Web Push: explicit opt-in, single scoped message/mention or short-lived generic incoming-call update, mute, logout and registration refresh, no private preview leakage.
- WebRTC: approved STUN/TURN over TLS, separately prove audio/video across two physical Android/web sessions on different networks; foreground signaling alone is insufficient.
- Test three independent account/device sessions and actual restart, offline queue, expiry, edit/delete, and native media recovery; use only synthetic identities.
- Check memory/CPU, database connections and provider quotas on the approved staging infrastructure. [Local workload](PERFORMANCE_REPORT.md) is short loopback evidence, not a 100-user production capacity guarantee.

Only after device, real-provider, hosting, privacy and reliability gates close should the operator approve a private beta or public release. Keep owner approval and tested commit in the release record.
