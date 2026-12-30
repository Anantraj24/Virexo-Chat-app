plugins {
    id("com.android.application") version "8.13.0"
    id("org.jetbrains.kotlin.android") version "2.2.21"
    id("org.jetbrains.kotlin.plugin.compose") version "2.2.21"
    id("org.jetbrains.kotlin.kapt") version "2.2.21"
}

android {
    namespace = "com.virexo.app"
    compileSdk = 36
    buildToolsVersion = "35.0.0"

    defaultConfig {
        applicationId = "com.virexo.app"
        minSdk = 26
        targetSdk = 36
        versionCode = 1
        versionName = "2.0-dev"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        val base = providers.gradleProperty("virexoApiUrl").orNull.orEmpty()
        require(base.isEmpty() || Regex("^https://[a-zA-Z0-9.-]+(:[0-9]{1,5})?/?$").matches(base))
        buildConfigField("String", "API_ORIGIN", "\"$base\"")
        val firebaseConfig = mapOf(
            "google_app_id" to providers.gradleProperty("virexoFirebaseAppId").orNull,
            "google_api_key" to providers.gradleProperty("virexoFirebaseApiKey").orNull,
            "gcm_defaultSenderId" to providers.gradleProperty("virexoFirebaseSenderId").orNull,
            "project_id" to providers.gradleProperty("virexoFirebaseProjectId").orNull,
        )
        val firebaseConfigured = firebaseConfig.values.all { !it.isNullOrBlank() }
        require(firebaseConfigured || firebaseConfig.values.all { it.isNullOrBlank() }) { "Supply all four Firebase Android public configuration values or none." }
        if (firebaseConfigured) {
            firebaseConfig.forEach { (name, value) ->
                val configured = requireNotNull(value)
                require(configured.matches(Regex("[a-zA-Z0-9_:-]{1,160}"))) { "Invalid Firebase Android configuration." }
                resValue("string", name, configured)
            }
        }
        buildConfigField("boolean", "FIREBASE_CONFIGURED", firebaseConfigured.toString())
    }

    buildTypes {
        debug {
            buildConfigField("String", "API_ORIGIN", "\"http://10.0.2.2:5000\"")
        }
    }
    buildFeatures { compose = true; buildConfig = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

kotlin { compilerOptions.jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17) }

dependencies {
    implementation(project(":transport")) { exclude(group = "org.json", module = "json") }
    implementation("androidx.room:room-runtime:2.7.2")
    implementation("androidx.work:work-runtime:2.10.1")
    implementation("io.github.webrtc-sdk:android:150.7871.10")
    implementation("com.google.firebase:firebase-messaging:25.1.2")
    implementation("androidx.credentials:credentials:1.5.0")
    implementation("androidx.credentials:credentials-play-services-auth:1.5.0")
    implementation("com.google.android.libraries.identity.googleid:googleid:1.1.1")
    kapt("androidx.room:room-compiler:2.7.2")
    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test.ext:junit:1.2.1")
    androidTestImplementation("androidx.test:runner:1.6.2")
    implementation(platform("androidx.compose:compose-bom:2025.10.01"))
    implementation("androidx.activity:activity-compose:1.11.0")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.foundation:foundation")
    implementation("androidx.lifecycle:lifecycle-viewmodel-ktx:2.9.4")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.9.4")
}
