# Rollback and data protection

Baseline: b0718d00850e33c9412ad7450c45e77bd5fa13d5. No rollbacks have been performed. Revert a published checkpoint with `git revert <verified-checkpoint-sha>` on current main, re-run its gates and push normally. Do not reset or force-push main. Check whether the revert itself deploys and verify the resulting service health.

Initial web changes do not alter the database. For future schema changes rehearse a backup and restore against synthetic rows first. Do not assume a code rollback reverses data changes. Do not run `db push`, truncation or a reset on production.

The native Compose/Room integration adds an opt-in app and CI changes, not a server database migration. Revert the integration commit normally if necessary; Android Room files are on individual devices, not restored by server Git rollback. No device data migration or published release has occurred.

## Additional release-readiness checkpoints
Latest fully verified feature-source baseline before final QA: [5d1b487b7dba016ea8f9088da69d2427c0b4f8d0](https://github.com/Anantraj24/Virexo-Chat-app/commit/5d1b487b7dba016ea8f9088da69d2427c0b4f8d0). Preserve existing main history. For the opt-in call wake migration `20261230194500_call_push_wakes`, the new device/call queue tables and indexes are additive; rehearse on a disposable copy, and if rolling back application code keep the new tables until the database owner independently verifies a safe cleanup. A Git revert is not a database restore. Account closure remains disabled by default and is irreversible on a successfully confirmed real account; no production closure or database operation occurred in the verification campaign.
