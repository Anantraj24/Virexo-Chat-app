# Virexo local runbook

Start with TESTING_GUIDE.md. Keep live databases and provider credentials out of the local environment. Ports: web 5173, API 5000. API liveness: GET /health; readiness: GET /ready. Check readiness before testing login or messages. A live HTTP process can report `/health` 200 while PostgreSQL is down. `/ready` probes PostgreSQL (about two seconds maximum for the response), returns 503 during an outage, and is not cached. A stalled query is shared across concurrent probes rather than queued repeatedly.

## Database baseline

The first migration is a snapshot of the Prisma schema already on main. It creates an empty schema; it is not a migration that should be replayed against an existing installation. New disposable databases can run `prisma migrate deploy`. Existing installations need a separately rehearsed backup, complete schema comparison and explicit operator decision before marking the baseline applied. Never resolve a migration based only on a similar model list.

Review `prisma migrate status` and run `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --exit-code` in the API workspace. Stop if there is drift or the connection is not the intended environment. Use new additive migrations for changes and prove existing rows, IDs and relationships survive. The Render build remains unchanged and does not apply the baseline.

## Rollback

See ROLLBACK_HISTORY.md. A Git revert does not undo a database migration. Keep database backups and a rehearsed restore procedure separate from app deployment; never drop columns as part of an automatic code rollback.

## Hosting

Firebase continues to use apps/web/dist with SPA rewrites. Do not run its manual deploy as part of this checkpoint. Render may build on main pushes; validate build and service readiness if dashboard access is available. No private beta, native APK or third-party provider work is implied.

A loopback-only Compose template (`docker compose -f compose.local.yaml up -d --wait`) provides an **ephemeral** PostgreSQL test database and an optional Redis service. PostgreSQL is on 55432; Redis is on 56379. Compose resources are local-only; stopping/recreating the database container can erase its temporary data. Use the Docker config only for disposable tests, not development accounts you want to retain. Docker runtime verification is pending.

## Optional shared HTTP rate limits

For disposable local Redis, use `REDIS_URL=redis://127.0.0.1:56379`. Use an isolated Redis database for each environment; instances in that environment must target the same database. Prefer TLS (`rediss://`) where supported and keep the connection secret out of logs. An omitted URL preserves the current single-process limits. App environment files are fallbacks: explicit process environment overrides take precedence.

When Redis is configured and unreachable, the API stays live but `/ready` and rate-limited routes return 503. Clients reconnect automatically; creating new processes does not bypass a shared quota. Restarting an empty or nonpersistent Redis drops its in-memory counters, so configure persistence for quotas that must survive restarts. It is not the source of truth for messages. Realtime fanout uses a separate optional configuration, below. Production settings were not changed.

## Optional Socket.IO fanout

Set `SOCKET_REDIS_URL` on each API instance to the same dedicated, trusted Redis service. It is separate from the `REDIS_URL` rate-limit setting. Only enable it on an isolated network where other tenants cannot publish to or read the `virexo:socket:v1` channels. Prefer TLS where supported. Leave it unset for the existing single-instance adapter. The checked deployment uses WebSocket clients; configure sticky sessions before using long polling across replicas.

When the optional transport is unavailable, socket handshakes are refused and existing connections are closed so clients can reconnect rather than silently missing updates. `/ready` is 503; `/health` stays live. Authorized HTTP writes and history can still work if PostgreSQL and the HTTP rate limiter are healthy. Socket notifications are best effort and are not replayed from Redis; recover messages from PostgreSQL history. Fanout mode uses per-device Redis presence leases for the active direct conversation; it no longer infers offline from the last tab on only one node. Leases renew every 12 seconds and expire after 36 seconds if the device or API process disappears without disconnect cleanup. Do not use this checkpoint as a release or production-scaling verification.

To run the isolated fanout test, prepare the disposable loopback `virexo_test` PostgreSQL database with the tracked migrations, set `NODE_ENV=test` and `VIREXO_REDIS_TEST_BIN` to a local Redis server executable, then run `npm run test -w apps/api -- src/__tests__/redisFanout.test.js`. The test starts and stops its own Redis process. On hosts with no test executable configured, Vitest explicitly skips the scenario.

The web app polls only the active direct conversation’s presence snapshot, every 15 seconds, without reloading messages. Unauthorized conversations cannot read the snapshot. A hidden or unavailable online status is returned as null and displayed without an Online label. Distributed last-seen timestamps and group presence are not provided by this flow. No production settings were changed.

## Email-code sign-in rollout (not enabled)

Keep `EMAIL_OTP_ENABLED=false` until the additive email-login challenge migration has been rehearsed on a copy and an authorized operator has verified a configured Brevo sender. The feature needs a dedicated random `EMAIL_OTP_SECRET` (at least 32 characters; do not reuse a JWT signing secret), `EMAIL_PROVIDER=brevo`, a valid provider key and a verified from address. Store secrets only in the deployment secret settings. Do not send codes through the console adapter. Disabling the feature leaves existing password login and refresh untouched. Local automated tests use an isolated synthetic mailbox; they do not contact the provider.

## Message send-key index rollout

Migration `20261228110500_scoped_message_send_keys` creates the conversation/sender/key uniqueness index before removing the old global key index. It changes no message IDs or content. On a database with the previous index, ordinary sends and same-scope retries remain valid, but using the exact same key in multiple scopes is not available until the operator applies the migration. Rehearse on a copy and plan for index-build write contention. Do not roll back to the global constraint after cross-scope duplicate keys exist without a separate data-preserving database plan. Do not run this migration automatically on a live database.

## Local private attachment cleanup

The development/test storage provider removes an attached file within the message deletion transaction. A local operator can inspect a batch of up to 100 expired or orphaned rows without deleting them:

```sh
node apps/api/scripts/prune-private-media.mjs
```

With a disposable `virexo_dev` or `virexo_test` database on loopback and the local feature flag enabled, pass `--apply` to remove that batch. Linked attachments and unexpired pending drafts are not included. This command refuses production or remote databases. It does not clean legacy Cloudinary files or run on a schedule.

### Private Cloudinary storage (disabled by default)

`apps/api/src/services/privateCloudStorage.js` prepares authenticated Cloudinary uploads, uses server-only download URLs expiring after one minute, and restricts cleanup to app-generated private object IDs. Downloads are accepted only from the expected Cloudinary API endpoint and are bounded by the stored byte size. See [Cloudinary’s media access documentation](https://cloudinary.com/documentation/control_access_to_media).

The authenticated draft and download routes are connected behind `PRIVATE_MEDIA_CLOUD_ENABLED=false`. An upload reserves its object key and draft quota before contacting storage; a failed upload leaves a durable deletion request or a reservation that can expire. Browser clients see only the Virexo API URL. Slow provider reads recheck access immediately before sending bytes.

The opt-in switch affects new uploads. Keep it off until a separately approved staging deployment verifies Cloudinary credentials, real playback and downloads for each advertised format, handling of legacy public files, and the retention/cleanup runbook. The web build currently uses the separate `VITE_PRIVATE_MEDIA_LOCAL` opt-in for selecting the private-file flow; the historical variable name does not select the server's storage provider. Do not enable the API for live traffic ahead of a compatible web build. Migration `20261228122400_private_cloud_storage` retains local bytes; it adds a cloud reservation shape and records deletion jobs in the same database transaction as a draft removal. When a pending upload is deleted, its job waits two minutes before eligibility so an in-flight request can settle. A bounded deletion processor can inspect due batches without storage calls, leases claimed jobs, and retries failed deletions later. It is not invoked automatically or exposed as a live cleanup command. Private local routes require the full migration chain when enabled. Rehearse on a disposable dataset; do not apply the migration to production automatically. The bounded expiry primitive identifies abandoned cloud drafts separately from local files. Applying it creates deletion jobs via the database trigger; it does not contact the provider. Before rollout, verify both maintenance passes and format support in approved staging and install an operational schedule. Neither is registered to run automatically. No existing public assets were modified.

### Google identity preparation (not enabled)

The provider adapter uses the pinned Google Auth Library to validate claims and compares the token against a server-issued nonce. Follow [Google's server verification guidance](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token). Account identity must use the stable subject, never silently match or link a local account by email. The default-off Google routes now use an HttpOnly browser proof bound to origin and operation. Explicit linking requires an authenticated local account and its password; no account is created or linked by email. Linked sign-in opens a regular Virexo refresh family. Before any staging enablement, register the exact authorized web origins in a separately approved staging Google project, verify real popups and cookie compatibility, and install a retention schedule for expired challenges. Retention is not scheduled automatically. Do not use live credentials in local tests.

With staging approved, configure the server’s public OAuth client ID and flag; the client obtains both capability and nonce from the API. Never add a Google client secret to a web build. Test initial linkage from Privacy & Security and then sign in from a clean browser. Keep password sign-in available.

### One-shot private cloud maintenance

`node apps/api/scripts/maintain-private-cloud.mjs` reports a bounded expiry batch and already-due queued deletions without contacting any provider. The command refuses production mode and databases outside disposable loopback targets. The explicit `--apply` option also requires configured private cloud storage; do not use a live provider for this rehearsal. Expired reservations first enter the deletion queue; a job not yet due will wait for a subsequent invocation. No automated schedule is installed.
