# Verification ledger

**PARTIAL.** The web workspace checkpoint is not the Virexo 2.0 release.

- Original main: b0718d00850e33c9412ad7450c45e77bd5fa13d5.
- Clean npm install (Node 24), Prisma Client generation, repository lint, web build and 68 web unit tests passed locally. The unmodified baseline had 62 web passes and one Button timeout under contention; the same Button assertions passed in the subsequent controlled run. The bundle-size warning remains.
- The responsive workspace suite checks the browser rendering contract with isolated API fixtures. It does not prove real messaging or provider integration.
- No production migrations, manual Firebase publication or Android build were performed. The documented Render health endpoint responded 404 during baseline checking; no live health claim.
- Eight Chromium layout scenarios passed across 360×800, 390×844, 768×1024 and 1440×900 in both themes. Inbox → thread → details → Back, notification panel, long mixed-script message, and no document overflow were checked. No physical device test.
- A separate real browser smoke used two Chromium profiles, Express, Socket.IO and a disposable PostgreSQL database. The first run found HTTP 400 for a plain send with null reply ID; after the payload fix, the send returned 201, the other browser received one copy, and the sender reloaded to one stored message using refreshed cookies. No mail/Cloudinary/production services used.
- After the live-send repair, 9 targeted web regression checks, the repository lint and the final production web build passed. The earlier full API run was not green: 115 passed, 10 failed (timeouts and one resulting duplicate-fixture response), with a socket teardown timeout. The workspace checkpoint does not modify API runtime files; API baseline repair is the next checkpoint.

## Phase 02 database/test slice

- Applying the baseline to blank isolated PostgreSQL succeeded. Migration status was current and Prisma diff reported no drift. On a separate synthetic legacy database, schema comparison found no drift, mark-applied changed migration metadata only, and the same user, conversation and membership IDs remained joined.
- Cleanup guard and health suite: 11 passed. Socket suite with corrected connection waiting and cleanup: 6 passed. Auth suite in isolation with a 30-second integration budget: 15 passed, no assertions changed.
- Full API run with the default five-second per-test budget: 127 passed, 4 failed across auth and user tests; timeouts and a resulting missing-cookie fixture failure. A controlled full rerun with a 30-second integration budget is separate from the default run.
- Compose template and one-command launcher are supplied for local use. Docker/Redis runtime and a full run of the launcher have not been verified. The launcher's refusal to use an unspecified target was verified. No schema or settings changed in production.
