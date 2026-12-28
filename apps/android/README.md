# Virexo Android transport

This milestone is a native-compatible Kotlin/JVM transport, **not an installable Android app**. It speaks the existing Virexo API for password sign-in, session refresh/logout, inbox, recent messages and idempotent text sends. The application should invoke the blocking transport on a background dispatcher. A login generation prevents an old refresh or response from being reused across accounts. Credentials, cookies and tokens are held in memory only; process restoration and Keystore-backed storage are not part of this module.

Run the synthetic loopback tests from this directory:

```sh
./gradlew :transport:test
```

Windows: `gradlew.bat :transport:test`. These tests do not require Android SDK, a backend login, or a real account. The wrapper pins Gradle 8.13 and its distribution checksum. Use JDK 17 or 21 and approved Maven/Gradle network access. Set the normal JVM proxy arguments for restricted networks; do not disable certificate verification.

The eventual Android app must provide an explicit verified HTTPS origin for real accounts. Local HTTP is permitted only for an explicit debug loopback/emulator host. The transport never follows HTTP redirects. A retry must reuse the original message key. An Android build, a Compose UI, persisted/offline messages, Socket.IO and actual FCM delivery are not verified here.
