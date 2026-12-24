plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.hilt)
    alias(libs.plugins.ksp)
    alias(libs.plugins.kotlin.serialization)
}

// Install lifecycle endpoint and per-app ingest key (see defaultConfig). The key never goes in the repo.
val lifecycleBaseUrl = (project.findProperty("lifecycleBaseUrl") as String?)
    ?: "https://shufmkocfnjnlwshqrue.supabase.co/functions/v1/lifecycle"
val lifecycleAppKey = ((project.findProperty("lifecycleAppKey") ?: project.findProperty("audexaLifecycleKey")) as String?).orEmpty()
if (lifecycleAppKey.isBlank() && gradle.startParameter.taskNames.any { it.endsWith("Release") }) {
    throw GradleException(
        "Release builds ship the install lifecycle ON and need its ingest key: add audexaLifecycleKey to " +
            "~/.gradle/gradle.properties (Keychain item LIFECYCLE_KEY_AUDEXA) or pass -PlifecycleAppKey."
    )
}

android {
    namespace = "com.kreativekoala.audexa"
    compileSdk = 36

    signingConfigs {
        // Credentials come from ~/.gradle/gradle.properties (never from the repo).
        val storeFile = providers.gradleProperty("ANDROID_UPLOAD_STORE_FILE")
        val storePassword = providers.gradleProperty("ANDROID_UPLOAD_STORE_PASSWORD")
        val keyAlias = providers.gradleProperty("ANDROID_UPLOAD_KEY_ALIAS")
        val keyPassword = providers.gradleProperty("ANDROID_UPLOAD_KEY_PASSWORD")
        val signingProps = listOf(storeFile, storePassword, keyAlias, keyPassword)
        if (signingProps.any { it.isPresent } && !signingProps.all { it.isPresent }) {
            logger.warn("Release signing disabled: set all of ANDROID_UPLOAD_STORE_FILE, ANDROID_UPLOAD_STORE_PASSWORD, ANDROID_UPLOAD_KEY_ALIAS, ANDROID_UPLOAD_KEY_PASSWORD")
        }
        if (signingProps.all { it.isPresent }) {
            create("release") {
                this.storeFile = file(storeFile.get())
                this.storePassword = storePassword.get()
                this.keyAlias = keyAlias.get()
                this.keyPassword = keyPassword.get()
            }
        }
    }

    defaultConfig {
        applicationId = "com.kreativekoala.audexa"
        minSdk = 26
        targetSdk = 36
        versionCode = 75
        versionName = "12.16.11"

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        vectorDrawables {
            useSupportLibrary = true
        }

        // Build config fields
        buildConfigField("String", "SUPABASE_URL", "\"https://lxtuvvsrtpoqgikbpasm.supabase.co\"")
        // Publishable key; the legacy JWT anon key was disabled by Supabase on 2026-10-04.
        buildConfigField("String", "SUPABASE_ANON_KEY", "\"sb_publishable_Na10AyQXfYGTgsFAnZYbBw_ixt_2Tof\"")
        buildConfigField("String", "API_BASE_URL", "\"https://ai-radio-backend.fly.dev/api\"")
        buildConfigField("String", "GOOGLE_WEB_CLIENT_ID", "\"517355381306-o9vf858ti99540b6s21l15gj5dk3d8e2.apps.googleusercontent.com\"")
        // OAuth client for Gmail/Calendar linking - use same project as sign-in (517355381306)
        // This project has Android OAuth clients with SHA-1 fingerprints configured
        buildConfigField("String", "GOOGLE_OAUTH_CLIENT_ID", "\"517355381306-o9vf858ti99540b6s21l15gj5dk3d8e2.apps.googleusercontent.com\"")
        // Install lifecycle (daily check-in) and feedback questions. Owner 2026-12-18: ON in release builds (LIFECYCLE_DEFAULT is set
        // per build type below); debug builds stay OFF unless built with -PlifecycleDefault=true, and then send "<version>-debug".
        // The endpoint is public. The per-app key is a write-only ingest key kept out of the repo: `audexaLifecycleKey` in
        // ~/.gradle/gradle.properties (Keychain item LIFECYCLE_KEY_AUDEXA) or -PlifecycleAppKey. A release build without it fails.
        buildConfigField("String", "LIFECYCLE_BASE_URL", "\"$lifecycleBaseUrl\"")
        buildConfigField("String", "LIFECYCLE_APP_KEY", "\"$lifecycleAppKey\"")
    }

    buildTypes {
        release {
            buildConfigField("boolean", "LIFECYCLE_DEFAULT", (project.findProperty("lifecycleDefault") as String?) ?: "true")
            buildConfigField("String", "LIFECYCLE_VERSION", "\"${defaultConfig.versionName}\"")
            // R8 on (Play flags unobfuscated DEX). History: an earlier attempt shipped
            // empty Retrofit DTOs (TopicsResponse, Play review 2026-05-28). The rules in
            // proguard-rules.pro keep the DTO packages and Retrofit's generic signatures;
            // smoke-test onboarding topics on every minified build. mapping.txt rides in the AAB.
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            signingConfigs.findByName("release")?.let { signingConfig = it }
        }
        debug {
            buildConfigField("boolean", "LIFECYCLE_DEFAULT", (project.findProperty("lifecycleDefault") as String?) ?: "false")
            buildConfigField("String", "LIFECYCLE_VERSION", "\"${defaultConfig.versionName}-debug\"")
        }
    }
    lint {
        checkReleaseBuilds = false
        abortOnError = false
    }
    compileOptions {
        isCoreLibraryDesugaringEnabled = true
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    buildFeatures {
        compose = true
        buildConfig = true
    }
    bundle {
        // The in-app language setting can switch to any shipped translation; with language splits on, Play would only deliver the
        // phone's language and the switch would fall back to English.
        language {
            enableSplit = false
        }
    }
    testOptions {
        unitTests {
            // Robolectric reads the app's real resources (R.string.*, values-xx folders) for the language tests.
            isIncludeAndroidResources = true
        }
    }
    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }
}

dependencies {
    // Desugaring (Java 8+ API support)
    coreLibraryDesugaring("com.android.tools:desugar_jdk_libs:2.1.5")

    // On-device Kokoro 82M TTS: ONNX Runtime + WorkManager (resumable model download)
    // Use `onnxruntime-android` ≥ 1.22.0 — earlier 1.20.x and 1.21.x ship
    // `libonnxruntime.so` 16 KB-aligned but the JNI bridge
    // `libonnxruntime4j_jni.so` is still 4 KB-aligned, which trips the
    // Play Store 16 KB page-size check on Android 15+ devices.
    implementation("com.microsoft.onnxruntime:onnxruntime-android:1.22.0")
    implementation("androidx.work:work-runtime-ktx:2.9.1")

    // Core Android
    implementation(libs.androidx.core.ktx)
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.activity.compose)

    // Compose
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.ui)
    implementation(libs.androidx.ui.graphics)
    implementation(libs.androidx.ui.tooling.preview)
    implementation(libs.androidx.material3)
    implementation(libs.androidx.material.icons.extended)
    debugImplementation(libs.androidx.ui.tooling)
    debugImplementation(libs.androidx.ui.test.manifest)

    // Navigation
    implementation(libs.androidx.navigation.compose)

    // Hilt DI
    implementation(libs.hilt.android)
    ksp(libs.hilt.android.compiler)
    implementation(libs.hilt.navigation.compose)

    // Networking
    implementation(libs.retrofit)
    implementation(libs.retrofit.kotlinx.serialization)
    implementation(libs.okhttp)
    implementation(libs.okhttp.logging)

    // Serialization
    implementation(libs.kotlinx.serialization.json)

    // Coroutines
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.kotlinx.coroutines.core)

    // Image Loading
    implementation(libs.coil.compose)

    // DataStore
    implementation(libs.androidx.datastore.preferences)

    // Media3 (ExoPlayer)
    implementation(libs.androidx.media3.exoplayer)
    implementation(libs.androidx.media3.ui)
    implementation(libs.androidx.media3.session)

    // Supabase (using BOM for version management)
    implementation(platform("io.github.jan-tennert.supabase:bom:3.0.0"))
    implementation("io.github.jan-tennert.supabase:postgrest-kt")
    implementation("io.github.jan-tennert.supabase:auth-kt")
    implementation("io.github.jan-tennert.supabase:realtime-kt")

    // Ktor client for Supabase (supabase-kt 3.0 uses Ktor 3.x)
    implementation(platform("io.ktor:ktor-bom:3.0.2"))
    // OkHttp engine: the Android engine has no WebSocket support, so Supabase Realtime (live reactions/chat) never connected.
    implementation("io.ktor:ktor-client-okhttp")
    implementation("io.ktor:ktor-client-core")
    implementation("io.ktor:ktor-client-content-negotiation")
    implementation("io.ktor:ktor-serialization-kotlinx-json")

    // Google Sign-In
    implementation(libs.play.services.auth)

    // RevenueCat
    implementation(libs.revenuecat.purchases)
    implementation(libs.revenuecat.purchases.ui)

    // PaywallKit
    implementation(project(":paywallkit"))
    implementation(project(":ratingkit"))
    implementation(project(":whatsnew"))
    implementation(project(":enjoy"))
    implementation(project(":crosspromokit"))

    // Testing
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.8.1")
    // Language tests: real resource resolution per locale, and Compose screens rendered on the JVM.
    testImplementation("org.robolectric:robolectric:4.14.1")
    testImplementation("androidx.test:core:1.6.1")
    testImplementation("androidx.work:work-testing:2.9.1")
    testImplementation(platform(libs.androidx.compose.bom))
    testImplementation("androidx.compose.ui:ui-test-junit4")

    // Google Sign-In (Credential Manager)
    implementation("androidx.credentials:credentials:1.3.0")
    implementation("androidx.credentials:credentials-play-services-auth:1.3.0")
    implementation("com.google.android.libraries.identity.googleid:googleid:1.1.1")
}
