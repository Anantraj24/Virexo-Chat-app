# Changelog

- Integrate consent-gated native incoming call wake, live eligibility recheck, generic private notification and foreground refresh. Android candidate compile/lint and policy checks passed; real delivery and full background calling remain open.

- Preserve stable queued reply targets, add a backward-compatible Room outbox migration, and expose account-bound pending/review messages with exact-key retry and confirmed local-only discard. Candidate compile/lint verified; device migration execution pending.

- Integrate Android Keystore-backed AES-GCM credential storage, locked startup, same-process recovery and retry/local forget; add native encryption and tamper instrumentation test source. Build/lint verified, device runtime pending.

- Add an opt-in SDK-free trusted credential-vault contract with origin-bound, server-confirmed session recovery, durable rotation handling and revocation/forget cleanup; no plaintext disk implementation.

- Integrate capability-checked native email-code login, cooldown, password fallback and linked-session list/revocation/all-device logout controls with actual server contracts and native input unit tests.

- Integrate the compile/lint-verified native Compose/Room app with opt-in Gradle settings and direct hosted Android verification. Device runtime and release remain open.

- Add account-bound Kotlin community and channel discovery, admission, private invitations and moderation transport with actual local permission verification.

- Serialize group member/owner lifecycle changes, prevent group leave on direct pairs, preserve idempotent role notifications and add typed Kotlin group management.

- Add account-bound Kotlin private attachment upload, preview/discard, idempotent ticket claim and bounded authenticated download without following redirects.

- Enforce receiver preferences before new direct chats, serialize concurrent pair creation and partial privacy writes, and add Kotlin direct-chat creation/retrieval. Clarify the web setting and make recipient selection keyboard-operable.

- Add account-scoped Kotlin search, stable paired message-search pagination and receipt masking in conversation search.

- Extend the Kotlin transport with account-bound reactions, pin/unpin and private bookmark paging and removal; verify cross-session refresh and membership restrictions.

- Add account-bound Kotlin replies, edit/delete and mark-read operations with real local API and independent live socket verification.

- Add account-scoped Kotlin email-code sign-in with cancellable attempts, real local OTP verification and a strictly guarded synthetic mailbox.

- Add typed Kotlin auth capability and linked-device session list, revocation and all-device logout. The server marks the current device from the verified bearer even without a refresh cookie.

- Add privacy-aware distributed last-seen snapshots and distinguish recent timestamps from actual online presence. Eliminate raw stale presence from nested chat/search/notification payloads.

- Harden account recovery with canonical reset URLs, private email delivery, per-account cooldown, one-time token checks and honest retry feedback.

- Show linked Google account status in Privacy & Security and support password-confirmed disconnection without disabling password login or existing device sessions.

- Open Saved messages now refreshes the loaded list and removes entries that are no longer accessible.

- Direct web calls offer a play button when the browser blocks remote media playback.

- Open channel thread previews refresh the first page of replies automatically.

## 2.0 development
- Refresh open channel polls without a manual reload, and keep older responses from undoing votes or exposing stale poll data after access is revoked.
- Replace simulated authenticated inbox and timeline with real account-scoped data, truthful empty states, and a single-pane mobile workspace.
- Open conversation details and notification panel using keyboard-friendly controls. Remove feature affordances that were not wired.
- Keep existing chat and account APIs; this web checkpoint does not deliver native Android, offline send or calling.

- Add an initial PostgreSQL migration snapshot and restrict destructive test cleanup to an explicitly disposable loopback database.
- Tighten test socket lifecycle to avoid missing already-fired connection events and releasing a test process with clients still connected.
- Make API readiness reflect the real PostgreSQL connection rather than reporting ready during a database outage. Keep the process liveness check independent.
- Close upgraded Socket.IO connections during deployment shutdown before disconnecting PostgreSQL.
- Support an optional shared Redis rate-limit store and fail closed when it is unavailable.
- Add optional Socket.IO delivery between API instances with Redis, transport recovery, and suspended-account rejection at socket sign-in.
- Validate incoming chat events and scope explicit delivery receipts to their conversation. Share V1 socket fixtures with future clients.
- Show privacy-aware online status for the active direct chat using expiring per-device Redis leases when fanout is enabled.
- Define reusable REST error fixtures, bound request IDs, and keep request content and internal exceptions out of HTTP logs.
- Keep refresh sessions within their original lifetime and serialize sign-in, revocation, and password-reset session writes for each account.
- Add a private login-session list and individual refresh revocation under web Privacy & Security.
- Bind new access credentials to their refresh family and disconnect the selected login’s active sockets on explicit revocation.
- Add an opt-in email-code login API for existing verified accounts, with protected short-lived codes and single-use checks.
- Offer email-code sign-in on web only when the API enables it; keep password sign-in available.
- Commit message creation, inbox update, sender receipt and audit together; scope retry keys to each sender and conversation.
- Continue loading chat history with a timestamp and message-ID tie-breaker so messages created at the same time are not skipped.
- Retry failed web sends with their original reply, attachments and client key without replacing a newer draft.
- Keep receipt timestamps from moving backwards across devices and update read/delivered indicators on outgoing web messages.
- Respect delivery/read receipt sharing preferences in chat responses and add a web settings control.
- Rejoin the active chat room after a connection interruption and reconcile recent history without refreshing the page.
- Add bounded, account-scoped IndexedDB storage for the offline text outbox; offline sending remains disabled until it is wired.
- Queue text from an already-open web chat while offline and retry with the same key when it comes back online.
- Reject unsupported or mislabeled attachment content before calling storage and bound the multipart upload shape.
- Add opt-in local private attachment drafts, scoped to the uploading account and conversation.
- Publish local private drafts with a message and authorize attachment downloads against current chat membership.
- Wire the opt-in browser private-file flow to chat upload and authenticated download controls.
- Remove local private attachment bytes when messages are deleted and add a guarded cleanup command for expired drafts.
- Add authenticated on-demand image and media previews for private attachments; preserve the download action.
- Prepare an authenticated Cloudinary storage adapter for private attachments without changing the active storage provider.
- Add private cloud storage reservations and a transactional deletion queue without enabling cloud uploads.
- Add a bounded private cloud deletion processor with dry-run default, concurrent leasing and retry backoff. No background worker is enabled.
- Connect the private cloud adapter to draft upload and authenticated file delivery behind a disabled-by-default switch.
- Add dry-run-first expiry for abandoned cloud drafts and keep the local cleanup command unavailable in production.
- Replay queued text from other conversations at signed-in workspace reconnect, without requiring the user to open those chats.
- Add a versioned, private draft API with conflict detection, behind a disabled-by-default flag.
- Add opt-in web controls to save, use and clear a private draft without silently replacing typed text.
- Add an offline-tested Google ID token verification adapter. No sign-in endpoint is enabled yet.
- Add single-use Google identity challenges bound to browser proof, origin, purpose and account. No public auth route is enabled.
- Add opt-in Google account linking and login routes using one-time browser proofs and ordinary Virexo sessions.
- Add opt-in Google sign-in and explicit linking controls to the web app. The SDK loads only after a user starts the flow.
- Keep protected routes locked during an API startup outage and restore the same route after reconnect.
- Add a default-off anonymous static shell for cold offline launches without caching credentials or chat history.
- Let users keep or explicitly discard their own unsent queue when signing out, without deleting queued text after a sign-out failure.
- Add a one-shot, dry-run-first private cloud maintenance command for disposable environments.
- Add opt-in per-chat draft autosave with offline conflict protection and safe cleanup after an acknowledged send.
- Repair the default Chromium smoke configuration and keep onboarding tests isolated from provider and offline suites.
- Add in-chat camera capture, bounded JPEG sizing, and an explicit retry for failed attachment uploads.

- Add a guarded Chromium CI lane for local private media, reconnect, private invitations, moderation, channel threads and polls.

- Add an off-by-default browser notification subscription registry that isolates each login and clears it on session revocation.

- Add opt-in, session-scoped background notifications for supported Chromium browsers. The worker sends only a generic wake for an eligible unread direct message; provider delivery requires staging configuration.

- Defer the authenticated workspace and command search bundles, lowering the initial cost of public routes while keeping keyboard search available in the chat workspace.

- Native: build-verified conversation history pagination, real message metadata, read and edit/delete controls with account and membership revalidation.

- Native: build-verified user search, direct conversation creation/reuse and confirmed group creation with selected members.

- Native: build-verified foreground Socket.IO, typing, delivery receipts, reconnect, missed-history revalidation and removal of revoked room/session state.

- Native: opt-in encrypted, bounded offline text and inbox cache for a verified session; fresh online snapshots replace stale data, with account/session/membership invalidation.

- Native: foreground one-to-one WebRTC voice/video call candidate integrated after Android build and signaling checks, with explicit permission checks, selected-session signaling, media controls and cleanup.

- Native: explicit synchronized drafts with account/room scope, version conflict protection, refresh/save/load and confirmed clear.

- Native: own-profile editing and individual online/last-seen/read receipt/new-DM privacy controls with account-scoped API validation.

- API: authenticated participant-only paginated call history with stable cursor and deterministic elapsed-call timeout reporting.

- Native: participant-only call history with bounded pages, call outcome details and revalidated conversation navigation.

- Fix: respect desktop notification opt-out when queuing and dispatching private browser message wakes, preserving the registration.

- Native: bounded upload progress and explicit active cancellation for private attachment uploads; late known drafts cleaned up, send remains explicit.

- Native: explicit camera capture with narrow FileProvider cache, account/room checks, cleanup and explicit private media send.

- Web: flag-gated private paginated direct-call history with direction, outcome, duration, explicit refresh and denial cleanup.

- Native: explicit authorized private audio/video playback with bounded memory, play/pause/seek, audio focus and scoped cleanup.

- Security: private report targets require live membership; validate target/reason/description, serialize duplicate pending reports and limit account submissions.
- Web: accessible account/room-scoped report dialog, request cancellation and real acknowledgement validation.

- Native: explicit scoped foreground microphone recording with bounded WAV encoding, stop/cancel, memory cleanup and explicit private attachment send.

- Security: honor mention preferences and revalidate current membership for new message/group notifications, with serialized unread duplicate prevention.

- API: optional stable native forwarding key and expected source text, canonical copy and scoped conflict/authorization handling.

- Native: explicitly scoped canonical text forwarding, destination selection, retry-safe copy, source conflict handling and forwarded label.

- API/web: provide authenticated personal report-status history, bounded pagination and account-scoped privacy settings.

- Native: submit scoped reports from visible messages/senders/rooms, validate receipt and view own report statuses through profile privacy.

- Security: enforce live notification visibility for historical message/group entries, bounded stable pages and private generic desktop previews.

- Native: account signup and password recovery with validated credentials, single-use reset, protected session installation and fresh sign-in after reset.

- Native: filtered private shared-media gallery with scoped paging, explicit authorized save-copy and invalidation on disconnect/revocation.

- Backend: prevent private upload reservation/message commit lock inversion while preserving per-account pending upload budget.

- Notifications: private per-conversation mute preference, server-confirmed web control and suppression of new eligible message-derived in-app and direct push notifications.

- Web: prevent server-side message actions until the optimistic send has a confirmed message identifier.

- Native: server-authoritative per-conversation mute controls, scoped request and invalidation handling.

- Privacy: private block/unblock settings for direct contacts, symmetric direct send/call restrictions, neutral call termination and live typing/presence/push suppression without deleting historical chats or affecting shared groups.

- Native: private blocked contacts list and explicit, server-authoritative direct contact block/unblock controls.

- Native: encrypted durable recovery of ambiguous attachment sends, exact idempotency keys and captions, explicit reconciliation.

- Notifications: explicit opt-in group/mention wake preferences with account-scoped web controls, privacy rechecks and bounded delivery.

- Native: explicit group and mention push choices with account-wide privacy consent and live preference validation.

- Preserve uploaded but unsent attachment tickets in the encrypted room receipt store; restore without auto-sending, reject expired unsent tickets, transition only the original ticket to an immutable explicit attempt, and retain version-one decoding compatibility.

- Add bounded Android Keystore-encrypted raw attachment retention, explicit interrupted-upload retry/discard, protected account/room generation checks, cleanup after durable ticket transition, and codec/compiled instrumentation coverage.

- Add an opt-in account-closure API and web confirmation screen, current password and device-bound reauthentication, ownership protection and private state cleanup; preserve shared history via an anonymized tombstone. Guard concurrent account/member writes and prevent automatic retry on reauthentication failures.

- Integrate native capability-gated account closure: explicit current-password and typed confirmation, one account-bound request, no automatic replay, live recheck on uncertainty and scoped local cleanup on confirmed closure.

- Add a foreground native call audio output picker with Android-reported compatible devices, observed route state, stale/rejected request feedback, legacy default/speaker fallback and listener/route cleanup.

- Add default-off generic incoming-call Web Push/FCM wakes with explicit account consent, bounded ring expiry and deduplication, authoritative eligibility revalidation, and same-origin browser notification handling. The additive migration is staging-only until approved.

- Expand responsive regression coverage to seven viewport dimensions and both themes; add incoming-call preference persistence browser check, mobile Settings tab wrapping/touch targets and reproducible paced private-media benchmark. Refresh phase acceptance, security, deployment and operator handoff documentation.
