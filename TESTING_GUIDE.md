# Local testing

Use Node.js 24 and npm. Run `npm ci` from the repository root. Create a disposable **local** PostgreSQL database named `virexo_test` and set `DATABASE_URL` to that database. Never point commands below at a hosted, shared, or production database; some API tests truncate tables.

```sh
npm run build -w apps/api
cd apps/api && npx --no-install prisma db push && cd ../..
npm run lint
npm run test:web
NODE_ENV=test npm run test:api
npm run build -w apps/web
npx playwright install chromium
npm run test:workspace
npm run test:e2e
```

Use a separate local database for manual testing (not the disposable database that the test suite clears). Copy the root .env.example values into process environment or the app's local environment files as appropriate. Do not copy live provider keys. Use console email with synthetic recipients. Run `npm run dev` to launch web and API on ports 5173 and 5000.

The workspace layout browser suite controls API responses in Playwright only; these fixtures are not shipped in the client and do not prove server, realtime or sync behavior. API or end-to-end results must be logged separately. There is no built Android APK or approved beta.

Latest verified checkpoint SHA: see the corresponding checkpoint message in Git history; this file cannot self-reference its containing commit.
