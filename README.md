# Virexo
A PERN chat app with a responsive inbox, direct and group chats, live messages and controlled file sharing.

## Run locally

Node 22.12+ and Docker are recommended.

```sh
cp .env.example .env
docker compose up -d --wait
npm ci
npm run build -w apps/api
export DATABASE_URL=postgresql://virexo:virexo_local@127.0.0.1:5432/virexo
npm run db:migrate -w apps/api
npm run dev
```

Open **http://localhost:5173**. Sign up with two distinct local accounts and start a direct chat from the new-chat button. Vite proxies `/api` and `/socket.io` to port 5000. To use shared rate limits and cross-instance events locally, set `REDIS_URL=redis://127.0.0.1:6379` in `.env`. Without Cloudinary configuration, file uploads are unavailable; ordinary chat still works.

## Production

- Run `npm ci && npm run build`, apply schema migrations in a controlled release step, then run `npm run start -w apps/api`. Express serves `apps/web/dist` and the API from **one HTTPS origin**. Set `CLIENT_URL` to that exact HTTPS origin and leave `VITE_API_URL` and `VIREXO_CROSS_SITE_COOKIE` unset for this topology. Give the reverse proxy WebSocket support.
- Supply `DATABASE_URL`, two independent JWT secrets, a verified Brevo sender and Brevo API key, and Cloudinary credentials in the host’s secret store. Never put secrets in Vite variables. The legacy Firebase frontend cannot use the new default same-site cookie with a separate Render origin; point users to the unified deployment.
- On a **new database**, apply both checked-in migrations. On a database already created with `db push`, take a backup, verify it matches the initial PostgreSQL schema, then mark only the baseline as applied (`prisma migrate resolve --applied 202612090001_initial_postgres` from `apps/api`) before applying pending migrations. Do not run a reset against an existing database.
- New chat uploads use Cloudinary authenticated assets. Older uploads from previous deployments may still use legacy public URLs; migrate or retire those objects if historical privacy is required. Configure retention for abandoned uploads and add malware scanning/quarantine before accepting unrestricted files or opening public registration at scale. The app is not advertised as end-to-end encrypted.
- `/health` reports process liveness. `/ready` requires PostgreSQL and, when configured, Redis. No deployment to the legacy production host is part of this branch.

## Tests

```sh
npm run test:web
# Use a dedicated disposable database ending in _test, never a production database.
docker compose exec postgres createdb -U virexo virexo_test
export DATABASE_URL=postgresql://virexo:virexo_local@127.0.0.1:5432/virexo_test
npm run db:migrate -w apps/api
npm run test:api
```

For a cluster smoke test, run two local API processes with the same disposable DB, Redis and JWT secrets (different ports) and run:
```sh
node scripts/chat-smoke.mjs http://127.0.0.1:5000 http://127.0.0.1:5001
```

See [Architecture and deployment considerations](docs/rebuild-architecture.md).
