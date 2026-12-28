# Verification ledger

**PARTIAL.** The web workspace checkpoint is not the Virexo 2.0 release.

- Original main: b0718d00850e33c9412ad7450c45e77bd5fa13d5.
- Clean npm install (Node 24), Prisma Client generation, repository lint, web build and 68 web unit tests passed locally. The unmodified baseline had 62 web passes and one Button timeout under contention; the same Button assertions passed in the subsequent controlled run. The bundle-size warning remains.
- The responsive workspace suite checks the browser rendering contract with isolated API fixtures. It does not prove real messaging or provider integration.
- No production migrations, manual Firebase publication or Android build were performed. The documented Render health endpoint responded 404 during baseline checking; no live health claim.
- Eight Chromium layout scenarios passed across 360×800, 390×844, 768×1024 and 1440×900 in both themes. Inbox → thread → details → Back, notification panel, long mixed-script message, and no document overflow were checked. No physical device test.
- A separate real browser smoke used two Chromium profiles, Express, Socket.IO and a disposable PostgreSQL database. The first run found HTTP 400 for a plain send with null reply ID; after the payload fix, the send returned 201, the other browser received one copy, and the sender reloaded to one stored message using refreshed cookies. No mail/Cloudinary/production services used.
- After the live-send repair, 9 targeted web regression checks, the repository lint and the final production web build passed. The earlier full API run was not green: 115 passed, 10 failed (timeouts and one resulting duplicate-fixture response), with a socket teardown timeout. The workspace checkpoint does not modify API runtime files; API baseline repair is the next checkpoint.
