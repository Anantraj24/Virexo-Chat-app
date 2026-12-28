# Pending owner-only tasks

No owner task is needed to test the local workspace now. Later phases may require Google OAuth IDs, sender configuration, private media credentials, FCM/web push credentials, TURN and Android signing. Use provider dashboards or a secret store, not chat. Do not configure or spend against live services until the relevant adapter and its checks exist.

## Before enabling private cloud media in staging

- Use an explicitly approved nonproduction account and scoped credentials; do not paste secrets into chat.
- Rehearse the full migration chain and backup/restore on disposable data.
- Run the compatible web build against the authenticated API and verify real image, audio, video and PDF behavior. Enable only formats that pass.
- Verify an operational expiry/deletion job, removal on failure and deletion, and handling of legacy public files before enabling production uploads.
