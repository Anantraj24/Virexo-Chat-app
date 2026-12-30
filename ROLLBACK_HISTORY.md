# Rollback and data protection

Baseline: b0718d00850e33c9412ad7450c45e77bd5fa13d5. No rollbacks have been performed. Revert a published checkpoint with `git revert <verified-checkpoint-sha>` on current main, re-run its gates and push normally. Do not reset or force-push main. Check whether the revert itself deploys and verify the resulting service health.

Initial web changes do not alter the database. For future schema changes rehearse a backup and restore against synthetic rows first. Do not assume a code rollback reverses data changes. Do not run `db push`, truncation or a reset on production.

The native Compose/Room integration adds an opt-in app and CI changes, not a server database migration. Revert the integration commit normally if necessary; Android Room files are on individual devices, not restored by server Git rollback. No device data migration or published release has occurred.
