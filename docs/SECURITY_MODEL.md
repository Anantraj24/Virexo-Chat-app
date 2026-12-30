# Virexo security model and verification boundaries

This is a description of the implemented safeguards, not a certification. Virexo does not implement end-to-end encryption; an authorized server processes message and media contents. Local test results do not establish security of a deployed service or device.

## Identity, sessions and authorization

- Password hashes use bcrypt with cost 12. Access JWTs expire after 15 minutes. The web keeps the access token in application memory instead of localStorage; this reduces persistent credential exposure but cannot eliminate XSS, a malicious extension or a compromised device.
- Refresh tokens last one or seven days according to the remember-me choice; rotation preserves the original expiry. Only SHA-256 token hashes are held in PostgreSQL refresh-session records. The web uses a path-scoped HttpOnly cookie, Secure and SameSite=None in production (cross-origin deployment), SameSite=Lax in development. Validate allowed origins, TLS and cookie compatibility on the actual staging hosts.
- Newly issued access tokens bind to their session family. HTTP and Socket.IO recheck account/session scope, and explicit revocation disconnects active sockets. Legacy unbound tokens retain compatibility until expiry unless the account is closed or other account-level checks reject them. An offline client cannot receive revocation until reconnecting.
- Email code and Google login/linking are separately gated, off by default. Google does not grant existing-account access solely by matching email; proof and account linking are explicit. Password recovery uses one-time hashed credentials and verified configured mail in staging.
- Opt-in account closure requires a current password, active bound session and typed confirmation. A single transaction anonymizes the account, revokes sessions and removes selected private state. Administrators/owners are rejected until ownership is resolved. Shared messages, claimed attachments, moderation history and some retained copies may remain. See [account closure](ACCOUNT_CLOSURE.md); never test it on real users.

## Transport and application boundary

- Express uses Helmet, a configured CORS origin list, credentialed requests, bounded JSON/form parsing, explicit auth and role/membership checks. Development permits local network origins; do not use that configuration in production. Review deployed response headers rather than assuming all Helmet defaults apply to every frontend asset.
- PostgreSQL parameterized Prisma operations, runtime schemas, deterministic identity/room locks, scoped client message IDs and transactions protect the tested request and concurrency paths. Socket events are notifications; database history remains authoritative. Optional Redis fanout, presence and shared rate-limit stores are explicit; guarded operations fail closed when a configured rate-limit store is unavailable.
- Request logging uses a bounded request ID, method, status and duration. Keep secrets and private text out of logs and diagnostics. No unaudited security guarantee or comprehensive external penetration test is claimed.
- Direct chat admission and blocking, receipts visibility, private bookmark/draft access, group/community membership and moderator operations are enforced on the server, not solely by client UI. Previously observed or exported shared data cannot be recalled.

## Private attachments

- Multer accepts one allowed file per request, with a 10 MiB limit and no arbitrary multipart fields on the bounded upload route. Server checks allowed MIME declarations and supported file signatures (JPEG/PNG/GIF/WebP, selected MP4/WebM, MP3/WAV/WebM/Ogg audio and PDF). This is not malware scanning or validation of every codec/container case.
- Private tickets are scoped to owner and conversation, expire, and become committed only with an authorized message. Downloads recheck membership and current message/attachment scope. Cloudinary uses a private adapter and authorized delivery, not a stable public URL. Local PostgreSQL-backed private media is intended for isolated development/test. Legacy public URLs and old copies are not retroactively protected.
- Actual external storage expiry/deletion requires a provider staging test. A successful local provider double is not a real storage security proof.

## Native storage and notifications

- Native credentials, optional history and pending media have separately scoped protected persistence. The Android Keystore-backed stores use AES-GCM with account/room binding; the raw upload store retains at most three unfinished sources per account, at most 10 MiB each, under the app's no-backup directory. Retried uploaded tickets and explicit attempted message keys remain scoped to their original conversation. Raw sources and tickets are not automatically transmitted.
- Text outbox uses account-scoped Room and WorkManager. Account switching, revocation and cancellation are handled in source and covered by local policies/transport; real device process-death and instrumentation execution remain required. Device/root compromise cannot be ruled out.
- Push enrollment is opt-in/session-bound, with generic wake data and account-scoped registration/revocation. Message receipt/mute/group/mention selection and current membership are checked by API; incoming-call wakes require separate opt-in, live ring deadline, recipient/session registration, membership, mute and bidirectional block checks; provider payload is generic with bounded TTL and Android checks authenticated eligibility before display. Real FCM and Web Push delivery, refresh, system notification behavior and background ringing remain unverified.

## Release gate

Use only approved nonproduction infrastructure, synthetic data and secret-store configuration for real provider and physical-device tests. See [verification results](../FINAL_VERIFICATION.md), [known issues](../KNOWN_ISSUES.md), [remaining work](../REMAINING_WORK.md) and [deployment](DEPLOYMENT.md). No production credentials or live database operations are needed to run local verification.
