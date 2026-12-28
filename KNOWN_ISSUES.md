# Known issues

- Phase 01 is incremental; Android, calling, offline queues, Google/OTP, push, and communities are not supplied by the workspace change.
- Original main has no tracked Prisma migrations. Restrict schema creation to disposable local testing until additive migration and restore gates exist.
- Existing Firebase Hosting is documented as manually deployed. Render auto-deploy is configured; the linked live service and active deploy settings have not been verified.
- Network-loss UI reflects browser connectivity; it does not preserve an offline message queue.
