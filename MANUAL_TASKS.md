# Pending owner-only tasks

No provider credentials are needed to run the local workspace. Use approved nonproduction accounts and an environment secret store, not chat, for the following staging checks. Do not point any test, migration, or seed at production data. Keep optional features off in production until their staging checks pass.

| Integration | Staging setup | What must be verified |
|---|---|---|
| Google sign-in | Register the approved HTTPS web origin for a Google Web OAuth client. Match the API's `CLIENT_URL`; set `GOOGLE_CLIENT_ID` and turn on `GOOGLE_SIGN_IN_ENABLED` only in staging. Apply the existing migrations to staging. | Password login still works. Link an isolated account using its current password. Confirm valid Google login, rejected unlinked identity, replay rejection, sign-out and remote session revocation. Test browsers with different cross-site cookie policies. |
| Email codes | Verify a staging sender, configure `EMAIL_PROVIDER=brevo`, `BREVO_API_KEY`, and `EMAIL_FROM_ADDRESS`. Supply a dedicated `EMAIL_OTP_SECRET` of at least 32 characters, distinct from both session signing secrets, and turn on `EMAIL_OTP_ENABLED` only in staging. | Receive a code in an approved test inbox. Confirm expiry, single use, throttling, clear failure behavior and password fallback. Never reuse production credentials or send to unrelated users. |
| Private Cloudinary | Use an approved staging Cloudinary account and set `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, and `PRIVATE_MEDIA_CLOUD_ENABLED=true` in its API. Use the matching web private-media opt-in, currently named `VITE_PRIVATE_MEDIA_LOCAL`. The API's local PostgreSQL storage flag must remain off for cloud-provider checks. | Upload, preview and download a synthetic image, audio, video and PDF. Verify denied access for an unrelated user, removal after membership loss, no public provider URL, and real expiry/deletion. Rehearse database backup/restore and document legacy public-file handling before activation. |

Production readiness also needs the hosting owner to verify the actual deployed commit, health, migrations and web/API compatibility. A successful Git push or local test does not prove deployment. Do not activate paid services or publish a release as part of staging.

FCM/web push, TURN and Android signing are later-phase tasks and are not needed for the Phase 3–6 local work.
