import java.net.URI

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val origin = providers.gradleProperty("businessOsOrigin").orElse("https://sghomesinterior.in").get()
val parsedOrigin = URI(origin)
require(parsedOrigin.scheme == "https" && parsedOrigin.host != null &&
    parsedOrigin.rawAuthority == parsedOrigin.host && parsedOrigin.rawPath.orEmpty().isEmpty() &&
    parsedOrigin.rawQuery == null && parsedOrigin.rawFragment == null) {
    "businessOsOrigin must be a bare HTTPS origin without a trailing slash"
}
val releaseCode = providers.gradleProperty("businessOsVersionCode").orElse("10").get().toInt()
require(releaseCode > 0)
val signingFile = providers.environmentVariable("ANDROID_KEYSTORE_PATH").orNull
val signingPassword = providers.environmentVariable("ANDROID_KEYSTORE_PASSWORD").orNull
val signingAlias = providers.environmentVariable("ANDROID_KEY_ALIAS").orNull
val signingKeyPassword = providers.environmentVariable("ANDROID_KEY_PASSWORD").orNull

android {
    namespace = "com.propulse.businessos.hybrid"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.propulse.businessos"
        minSdk = 26
        targetSdk = 36
        versionCode = releaseCode
        versionName = "1.0.$releaseCode"
        resValue("string", "business_os_origin", origin)
        manifestPlaceholders["businessOsHost"] = parsedOrigin.host
        for (key in listOf("FCM_ANDROID_APP_ID", "FCM_ANDROID_PROJECT_ID", "FCM_ANDROID_SENDER_ID", "FCM_ANDROID_API_KEY")) {
            val value = providers.environmentVariable(key).orElse("").get()
            require(value.matches(Regex("[A-Za-z0-9:_-]*"))) { "Invalid Firebase configuration" }
            resValue("string", key.lowercase(), value)
        }
    }
    signingConfigs {
        if (signingFile != null) {
            require(!signingPassword.isNullOrBlank() && !signingAlias.isNullOrBlank() && !signingKeyPassword.isNullOrBlank())
            create("release") {
                storeFile = file(signingFile)
                storePassword = signingPassword
                keyAlias = signingAlias
                keyPassword = signingKeyPassword
            }
        }
    }
    buildTypes {
        release {
            if (signingFile != null) signingConfig = signingConfigs.getByName("release")
            isMinifyEnabled = false
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    testImplementation("junit:junit:4.13.2")
    implementation("androidx.browser:browser:1.9.0")
    implementation("androidx.activity:activity:1.10.1")
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("androidx.core:core-ktx:1.16.0")
    implementation("androidx.core:core-telecom:1.0.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")
    implementation("com.google.firebase:firebase-messaging:24.1.2")
    implementation("io.github.webrtc-sdk:android:150.7871.10")
}
