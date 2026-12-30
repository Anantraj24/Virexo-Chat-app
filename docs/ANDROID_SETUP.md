# Android verification and build status

Virexo's Kotlin transport in `apps/android/transport` is currently the verified SDK-free module. The recovered Compose/Room app is integrated as an opt-in Gradle module in `apps/android/app`. Its exact source previously passed hosted debug assembly and lint; it is not a released application. It currently has password sign-in, an inbox, basic text conversation UI and a Room-backed foreground text queue. It does not yet expose the newer transport's full feature set.

## Hosted verification without installing the SDK

The repository is public and uses the standard Ubuntu GitHub-hosted runner. [GitHub describes its standard public-repository runner compute as free](https://docs.github.com/en/actions/reference/runners/github-hosted-runners). The [specific prior runner image inventory](https://github.com/actions/runner-images/blob/ubuntu24/20261129.29/images/ubuntu/Ubuntu2404-Readme.md#android) reports Android API 36 and Build Tools 35.0.0 preinstalled.

[`android-native-candidate.yml`](../.github/workflows/android-native-candidate.yml) requires the actual runner to have JDK 17, these SDK components and an existing SDK license file. It does not install any SDK packages or accept licenses. The original isolated build checked the patch and base hashes; the workflow now directly builds the integrated app. The regular web/API CI and default SDK-free build are unaffected.

The first hosted native run [52650158398](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52650158398) passed SDK/license and source-patch checks, resolved dependencies and reached D8 dex merging, but failed with Java heap exhaustion. No debug APK was verified. The [bounded-memory retry 52651637249](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52651637249) succeeded with 3 GiB heap and two workers: `:app:assembleDebug` produced 10,792,169 bytes, SHA-256 `cf63aef86100d1298e9617b9c6c8f691b91672214c6024676b2ff11b85d46262`; lint passed and the instrumentation APK compiled. The app JVM unit task was NO-SOURCE, and the Room instrumentation test was not executed. The Kotlin Gradle plugin also reported a multi-project loading warning; address it in a separate build configuration checkpoint without breaking the SDK-free default. The corrected web/API lane [52650158410](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52650158410) passed, including the populated-directory Kotlin regression. It logs existence, size and checksum of a successful debug APK without uploading an artifact or publishing a release. Instrumentation execution on an actual emulator/device is a separate gate. The integrated main `535069d` repeated those checks successfully in [52653488496](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52653488496); [regular CI 52653488525](https://github.com/Anantraj24/Virexo-Chat-app/actions/runs/52653488525) passed. The integrated debug APK was 10,792,169 bytes (SHA-256 `bd7a49b044c146913e07429f9a3e26eaa0085a6a88e445e8d88266a177c16650`). Credential restoration, native feature parity and real device tests are still open. A separate auth UI candidate lane checks a staged patch without changing the integrated app.

## Local setup

Use JDK 17 and an already installed Android SDK Platform 36, Build Tools 35.0.0 with applicable SDK terms accepted by the operator. Run these commands from `apps/android`:

```sh
./gradlew --no-daemon -PvirexoNative=true -Pandroid.builder.sdkDownload=false -Dorg.gradle.jvmargs="-Xmx3g -XX:MaxMetaspaceSize=768m" --max-workers=2 :app:assembleDebug
./gradlew --no-daemon -PvirexoNative=true -Pandroid.builder.sdkDownload=false -Dorg.gradle.jvmargs="-Xmx3g -XX:MaxMetaspaceSize=768m" --max-workers=2 :app:lintDebug :app:testDebugUnitTest
./gradlew --no-daemon -PvirexoNative=true -Pandroid.builder.sdkDownload=false -Dorg.gradle.jvmargs="-Xmx3g -XX:MaxMetaspaceSize=768m" --max-workers=2 :app:assembleDebugAndroidTest
```

On Windows use `gradlew.bat`. The debug app is configured for an Android emulator's loopback bridge to a local Virexo API on port 5000. The release build must be explicitly configured with a verified HTTPS API origin; it must not fall back to a public production endpoint or local HTTP. No release signing credentials, cloud credentials or paid services are needed for compilation.

See [the transport guide](../apps/android/README.md), [remaining work](../REMAINING_WORK.md), and [verification ledger](../FINAL_VERIFICATION.md).
