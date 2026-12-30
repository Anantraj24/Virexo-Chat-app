# Virexo — real-time messaging

<p align="center">
  <img src="apps/web/public/favicon.svg" alt="Virexo logo" width="80" height="80" />
</p>

Virexo is an incremental full-stack messaging platform built with React, Express, PostgreSQL and Socket.IO. It includes a responsive browser workspace and an opt-in native Kotlin/Compose Android client with an SDK-free shared transport.

**Release status: partially complete.** The web/API regression suite and isolated chat workflows have passed; native Android, live provider delivery, and production hosting are not release-qualified. See [the current ten-phase checklist](REMAINING_WORK.md) before deploying or enabling optional integrations. The [native Android build verification](docs/ANDROID_SETUP.md) produced a debug APK in hosted CI; device runtime checks and download delivery are still pending.

## Implementation

- Responsive web conversations, text messaging, stable history pagination, delivery/read status, replies, editing and deletion. Idempotent sends retain their original keys on retry.
- New direct-chat setup enforces recipient privacy and deduplicates concurrent pair creation. Existing authorized chats remain accessible.
- Session-scoped access and refresh tokens, password login and account/device session controls. Google login/linking and email OTP are opt-in and tested with isolated provider doubles. Password-confirmed Google disconnection is locally verified and available even if the provider is disabled. Password recovery has isolated mailbox and mobile web coverage; live mail requires a configured sender.
- Account-scoped browser offline outbox, missed-message recovery, optional drafts, private cached history and saved messages. Cache and offline privacy limitations are documented in [architecture](docs/ARCHITECTURE.md).
- Private media routes with membership checks, expiry and cleanup, verified with disposable local storage. The optional Cloudinary provider still needs actual staging.
- Groups and opt-in communities with private invitations, announcements, moderation, threads and polls. Local two-instance Redis verification covers delivery, scoped presence/last-seen and channel access revocation.
- Opt-in one-to-one browser WebRTC calls verified with local synthetic media and relay. Browser and Android push registration/wake infrastructure exists, but real provider delivery and native calling have not been verified.
- Android Kotlin/JVM transport for password and email-code authentication, account-scoped text sends and replies, direct-chat and group creation/management, community/channel admission and moderation, history/read status, edit/delete, reactions, pins, private bookmarks, scoped search, private media transport, device sessions and installation registration. The native Compose app reuses this transport for password and email-code sign-in, linked login sessions, inbox, text conversations and a Room-backed foreground outbox supporting replies, stable-key retries and review/removal of queued messages. Native input unit tests/build are verified. The integrated Keystore-backed session recovery candidate compiled and passed lint; actual encrypted-storage/device runtime and email-provider delivery checks remain open. Many transport features still lack native screens.

## Repository layout

```
apps/web/       React, Vite, Tailwind CSS
apps/api/       Express, Socket.IO, Prisma, PostgreSQL
apps/android/   Native Compose app (opt-in) and SDK-free Kotlin/JVM transport
packages/shared/ shared wire contracts and utilities
e2e/            Playwright browser workflows
scripts/        verification, local benchmarks and hosting checks
docs/           architecture, evidence and owner runbooks
```

The optional Redis layer supports shared realtime fan-out and rate limiting. PostgreSQL remains the source of truth for permanent chat history. The [architecture notes](docs/ARCHITECTURE.md) explain session, sync, media and privacy boundaries; the project does not claim end-to-end encryption or immunity to XSS.

## Run locally

Use Node.js 24, npm and a local PostgreSQL instance. No paid service or live provider credentials are needed.

```sh
git clone https://github.com/Anantraj24/Virexo-Chat-app.git
cd Virexo-Chat-app
npm ci
```

Create a separate local database for manual development, configure the root `.env.example` template with a local `DATABASE_URL`, distinct generated signing secrets, and console email. Configure the web API origin for loopback development. Keep provider flags off unless you are running an isolated, documented test.

```sh
npm run build -w apps/api
cd apps/api
npx --no-install prisma migrate deploy
cd ../..
npm run dev
```

- Web: http://localhost:5173
- API: http://localhost:5000
- Health: http://localhost:5000/health

Create your own synthetic test accounts in the local app. Do not reuse public demo passwords. Do not run migration, seed or test commands against production or a shared database. Tests can truncate data.

## Verify and build

Use a **separate disposable local PostgreSQL database named `virexo_test`** and point `DATABASE_URL` to it. Follow [TESTING_GUIDE.md](TESTING_GUIDE.md) for prerequisites and isolated provider setup.

```sh
npx playwright install chromium
npm run verify:local
npm run verify:chat-products
npm run verify:calls
npm run verify:android-transport
npm run verify:browser-push
```

The baseline `e8608de` passed [GitHub Actions run 52651637299](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52651637299) for web/API and SDK-free Kotlin checks. The Redis case was separately verified locally. See [FINAL_VERIFICATION.md](FINAL_VERIFICATION.md) for evidence and limits, [performance report](docs/PERFORMANCE_REPORT.md) for 20/50/100-client loopback results, and [the Android transport guide](apps/android/README.md) for SDK-free checks. These are not production or physical-device guarantees.

## Deployment and release

Firebase hosting and a Render configuration are present. The documented public API was observed returning HTTP 404, and the published frontend was observed using a localhost API URL. These are not verified working production endpoints.

Use the [hosting runbook](docs/hosting-release.md) to preflight a confirmed public HTTPS API and compatible frontend configuration before any approved deployment. [Owner-only staging tasks](MANUAL_TASKS.md) describe required real-provider checks; [known limitations](KNOWN_ISSUES.md) explain unresolved behavior. Keep release signing material and provider keys out of source and chat. Do not publish the Android app or apply production database changes without approval.

## License

MIT. See [LICENSE](LICENSE).
