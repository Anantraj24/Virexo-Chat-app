# Known issues

- Authentication: password sessions and opt-in email-code login were exercised locally. Google link and login code is gated off by default and passed local provider-double checks. Real Google consent and login, unlinking, and live email delivery are not verified.
- Offline messaging: an already-open chat can queue text and replay it from the signed-in inbox after reconnect or a persistent browser profile restart. Optional manual draft synchronization is available in local tests. An optional static shell loads offline without chat history; optional autosave is supported while the chat is open, but offline chat history remains open. Other devices’ local queues are not erased by server session revocation.
- Private media: local private images, voice notes and a synthetic silent video were verified over the API and in Chromium. Cloudinary routes remain off by default; live media formats, storage cleanup, legacy public asset retention, and native mobile behavior are not verified.
- Deployment: Firebase Hosting is documented as manual. Render auto-deploy is configured in source, but the public API health endpoint returned HTTP 404. No current production backend deployment is verified.
- PostgreSQL: test migrations were run on disposable databases only. Existing installations require backup and schema comparison before an operator considers applying or marking migrations.
- Android and notifications: Kotlin/JVM transport and the Android wake queue are verified locally with synthetic accounts. Browser enrollment and the generic wake path are verified with synthetic provider operations; there is no verified live browser notification, native UI, APK, Room/WorkManager or Firebase device receipt.
- Calling: one-to-one Chromium calls pass with synthetic media over loopback and a local relay. Public TLS TURN, different-network sessions, physical devices, group callers and native clients are not verified.
- Communities: closed/private access, invitation redemption, channel moderation, threads and polls have local API and browser coverage; multi-node revocation and production activation are not verified.

- An already signed-in offline tab cannot learn about remote room revocation or edits until it reconnects. The optional text-only cache has a 12-hour limit; the app discards the room after a verified denial and clears the current account cache on explicit successful sign-out. It does not shield against origin compromise or device access.

- Saved messages revalidate the loaded pages while the dialog is visible. Offline or hidden dialogs cannot learn about server-side edits or deletions until the next successful refresh. A saved link never grants new permissions.
