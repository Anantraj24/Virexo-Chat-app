# Virexo Android transport

This milestone is a native-compatible Kotlin/JVM transport, **not an installable Android app**. It speaks the existing Virexo API for password sign-in, session refresh/logout, inbox, recent messages and idempotent text sends. The application should invoke the blocking transport on a background dispatcher. A login generation prevents an old refresh or response from being reused across accounts. Credentials, cookies and tokens are held in memory only; process restoration and Keystore-backed storage are not part of this module.

Run the synthetic loopback tests from this directory:

```sh
./gradlew :transport:test
```

Windows: `gradlew.bat :transport:test`. These tests do not require Android SDK, a backend login, or a real account. The wrapper pins Gradle 8.13 and its distribution checksum. Use JDK 17 or 21 and approved Maven/Gradle network access. Set the normal JVM proxy arguments for restricted networks; do not disable certificate verification.

The eventual Android app must provide an explicit verified HTTPS origin for real accounts. Local HTTP is permitted only for an explicit debug loopback/emulator host. The transport never follows HTTP redirects. A retry must reuse the original message key. An Android build, a Compose UI, persisted/offline messages, Socket.IO and actual FCM delivery are not verified here.

## Reading older messages

`messagePage(chatId)` returns the same oldest-first page as `recentMessages(chatId)`, plus an optional paired timestamp/message-ID cursor. Pass that entire cursor to `messagePage(chatId, olderThan = cursor)` to fetch the next older page. Keep message IDs as stable keys when combining pages. This is a transport API only; it does not add a “load older” button to the unreleased Compose app.

## Durable outbox adapter contract

The JVM module contains the replay policy, **not an Android database**. A Room adapter must store each pending text once using `PendingText.create`, partition by account, return the oldest unresolved rows (including delayed retries), and update/delete rows with an atomic compare-and-set against the expected record. An explicit sign-out must never send the previous account's rows under a different account. Do not log message content or persist credentials here.

Use one WorkManager job per signed-in account, with a connected-network constraint. Invoke `TextOutbox(store, api::sendQueuedText).drain(accountId)` off the main thread. On recovery, retry the stored key rather than constructing a new draft. Retryable errors back off (1–60 seconds) and eventually require explicit review; authorization expiry stops a drain, and terminal rejection is not retried silently. Use transport acknowledgement, not time spent queued, as evidence that the server stored a message. In one drain, a deferred message holds later entries for its room while other rooms may progress.

Room encryption/storage, WorkManager integration, notification triggers, Android process restart, APK and device testing are still separate milestones.
