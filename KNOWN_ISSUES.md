# Known issues

- Phase 01 is incremental; Android, calling, offline queues, Google/OTP, push, and communities are not supplied by the workspace change.
- The initial Prisma migration is a baseline of existing tables, verified on isolated PostgreSQL. Production still requires backup and schema comparison before an operator decides whether to mark it applied.
- Existing Firebase Hosting is documented as manually deployed. Render auto-deploy is configured; the linked live service and active deploy settings have not been verified.
- Network-loss UI reflects browser connectivity; it does not preserve an offline message queue.
