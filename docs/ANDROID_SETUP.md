# Android verification and build status

Virexo's Kotlin transport in `apps/android/transport` is currently the verified SDK-free module. The recovered Compose/Room candidate is stored as an isolated source patch for a native build verification lane, not a default app module or an APK. It currently has password sign-in, an inbox, basic text conversation UI and a Room-backed foreground text queue. It does not yet expose the newer transport's full feature set.

## Hosted verification without installing the SDK

The repository is public and uses the standard Ubuntu GitHub-hosted runner. [GitHub describes its standard public-repository runner compute as free](https://docs.github.com/en/actions/reference/runners/github-hosted-runners). The [specific prior runner image inventory](https://github.com/actions/runner-images/blob/ubuntu24/20261129.29/images/ubuntu/Ubuntu2404-Readme.md#android) reports Android API 36 and Build Tools 35.0.0 preinstalled.

[`android-native-candidate.yml`](../.github/workflows/android-native-candidate.yml) requires the actual runner to have JDK 17, these SDK components and an existing SDK license file. It does not install any SDK packages or accept licenses. The source patch checks the base settings file and patch hash, and is applied only to the temporary verification checkout. The regular web/API CI and default SDK-free build are unaffected.

The candidate lane attempts debug compilation, Android lint, JVM unit-test task and instrumentation APK compilation. It logs existence, size and checksum of a successful debug APK without uploading an artifact or publishing a release. Instrumentation execution on an actual emulator/device is a separate gate. Until the native lane succeeds, the source patch remains a candidate only.

## Local setup after successful candidate integration

Use JDK 17 and an already installed Android SDK Platform 36, Build Tools 35.0.0 with applicable SDK terms accepted by the operator. Once the native module has been verified and integrated, run these commands from `apps/android`:

```sh
./gradlew --no-daemon -PvirexoNative=true -Pandroid.builder.sdkDownload=false :app:assembleDebug
./gradlew --no-daemon -PvirexoNative=true -Pandroid.builder.sdkDownload=false :app:lintDebug :app:testDebugUnitTest
./gradlew --no-daemon -PvirexoNative=true -Pandroid.builder.sdkDownload=false :app:assembleDebugAndroidTest
```

On Windows use `gradlew.bat`. The debug candidate is configured for an Android emulator's loopback bridge to a local Virexo API on port 5000. The release build must be explicitly configured with a verified HTTPS API origin; it must not fall back to a public production endpoint or local HTTP. No release signing credentials, cloud credentials or paid services are needed for compilation.

See [the transport guide](../apps/android/README.md), [remaining work](../REMAINING_WORK.md), and [verification ledger](../FINAL_VERIFICATION.md).
