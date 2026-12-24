import java.net.URI
import groovy.json.JsonSlurper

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
val releaseCode = providers.gradleProperty("businessOsVersionCode").orElse("37").get().toInt()
require(releaseCode > 0)
val signingFile = providers.environmentVariable("ANDROID_KEYSTORE_PATH").orNull
val signingPassword = providers.environmentVariable("ANDROID_KEYSTORE_PASSWORD").orNull
val signingAlias = providers.environmentVariable("ANDROID_KEY_ALIAS").orNull
val signingKeyPassword = providers.environmentVariable("ANDROID_KEY_PASSWORD").orNull
val compileOnly = providers.gradleProperty("businessOsCompileOnly").orElse("false").get().toBooleanStrict()
// Exercise legacy and recovery routing only on the isolated validation package.
val validationHosted = providers.gradleProperty("businessOsValidationHosted").orElse("false").get().toBooleanStrict()
require(!validationHosted || compileOnly) { "Hosted rehearsal requires the isolated validation package" }
// Original and Stable are distinct packages and use distinct Firebase clients and signers.
val localFirst = providers.gradleProperty("businessOsLocalFirst").orElse("false").get().toBooleanStrict()
val recoveryFrom = providers.gradleProperty("businessOsRecoveryFrom").orNull?.toInt()
if(localFirst || recoveryFrom!=null) {
    require(!compileOnly && releaseCode>37) { "Use a registered channel and a code above Original 37" }
    if(recoveryFrom!=null) require(!localFirst && recoveryFrom>=38 && releaseCode>recoveryFrom) {
        "Recovery keeps the SQLite and queue readers and must upgrade the installed local-first build"
    }
}
val original = providers.gradleProperty("businessOsOriginal").orElse("false").get().toBooleanStrict()
val qaSeparate = providers.gradleProperty("businessOsSeparateQa").orElse("false").get().toBooleanStrict()
val qa41 = providers.gradleProperty("businessOsQa41").orElse("false").get().toBooleanStrict()
require(!qa41 || (qaSeparate && !original && localFirst && releaseCode >= 41)) {
    "QA41 must be a separate local-first debug package, never a release upgrade."
}
require(!qaSeparate || (!compileOnly && !original && localFirst && releaseCode >= 40)) {
    "Separate QA mode must only build a local-first Stable debug APK at version 40+."
}

val appPackage = if (original) "com.propulse.businessos" else "com.propulse.businessos.stable"
val firebaseKeys = listOf("FCM_ANDROID_APP_ID", "FCM_ANDROID_PROJECT_ID", "FCM_ANDROID_SENDER_ID", "FCM_ANDROID_API_KEY")
val firebaseEnvironment = firebaseKeys.associateWith { providers.environmentVariable(it).orElse("").get().trim() }
val firebaseConfigPath = providers.gradleProperty("googleServicesFile").orNull
val firebaseConfigFile = file(firebaseConfigPath ?: "google-services.json")
val firebaseValues = when {
    firebaseEnvironment.values.any { it.isNotEmpty() } -> {
        require(firebaseEnvironment.values.all { it.isNotEmpty() }) {
            "Set all four FCM_ANDROID_* values together, or use hybrid/google-services.json. Partial Firebase configuration is not supported."
        }
        // The existing repository variables belong to the original app on this same project.
        if (!original && firebaseEnvironment["FCM_ANDROID_PROJECT_ID"] == "propulse-business-os" &&
            firebaseEnvironment["FCM_ANDROID_APP_ID"] == "1:425444502827:android:0a430a38a8a93f7d74696e") {
            firebaseEnvironment + ("FCM_ANDROID_APP_ID" to "1:425444502827:android:e504be58fd60a76874696e")
        } else firebaseEnvironment
    }
    firebaseConfigFile.isFile -> {
        val json = try {
            JsonSlurper().parse(firebaseConfigFile) as? Map<*, *>
        } catch (_: Exception) {
            throw GradleException("Cannot read the Firebase Android configuration JSON.")
        }
        require(json != null && json["type"] != "service_account") {
            "Use the Firebase Android google-services.json, never a server service-account credential."
        }
        val project = json["project_info"] as? Map<*, *>
        val clients = (json["client"] as? List<*>)?.filterIsInstance<Map<*, *>>().orEmpty()
        val client = clients.singleOrNull {
            val info = it["client_info"] as? Map<*, *>
            val androidInfo = info?.get("android_client_info") as? Map<*, *>
            androidInfo?.get("package_name") == appPackage
        }
        require(client != null) { "Firebase configuration must contain exactly one Android client for $appPackage." }
        val info = client["client_info"] as? Map<*, *>
        val apiKeys = (client["api_key"] as? List<*>)?.filterIsInstance<Map<*, *>>().orEmpty()
        mapOf(
            "FCM_ANDROID_APP_ID" to info?.get("mobilesdk_app_id").toString().takeUnless { it == "null" }.orEmpty(),
            "FCM_ANDROID_PROJECT_ID" to project?.get("project_id").toString().takeUnless { it == "null" }.orEmpty(),
            "FCM_ANDROID_SENDER_ID" to project?.get("project_number").toString().takeUnless { it == "null" }.orEmpty(),
            "FCM_ANDROID_API_KEY" to apiKeys.firstOrNull()?.get("current_key").toString().takeUnless { it == "null" }.orEmpty(),
        )
    }
    else -> {
        require(firebaseConfigPath == null) { "The requested Firebase Android configuration file is missing." }
        firebaseEnvironment
    }
}
val firebaseConfigured = firebaseValues.values.all { it.isNotBlank() }
if (firebaseValues.values.any { it.isNotEmpty() }) {
    require(firebaseConfigured && firebaseValues.values.all { it.matches(Regex("[A-Za-z0-9:_-]+")) }) {
        "Firebase Android configuration is incomplete or contains invalid values."
    }
    require(firebaseValues.getValue("FCM_ANDROID_APP_ID").matches(Regex("1:[0-9]+:android:[0-9a-fA-F]+"))) {
        "Firebase configuration must include an Android application ID."
    }
    require(firebaseValues.getValue("FCM_ANDROID_APP_ID").startsWith("1:${firebaseValues.getValue("FCM_ANDROID_SENDER_ID")}:android:")) {
        "Firebase Android application and sender IDs must belong to the same project."
    }
}
val verifyFirebaseConfiguration by tasks.registering {
    doLast {
        check(firebaseConfigured || compileOnly) {
            "Cannot build the Business OS APK without Firebase configuration. Supply hybrid/google-services.json or all four FCM_ANDROID_* values. For CI compilation only, use -PbusinessOsCompileOnly=true (separate Build Check app)."
        }
    }
}
tasks.matching { it.name == "preBuild" }.configureEach { dependsOn(verifyFirebaseConfiguration) }

android {
    namespace = "com.propulse.businessos.hybrid"
    compileSdk = 36
    sourceSets.getByName("main").assets.srcDir("../../business-app/public/call-audio")

    defaultConfig {
        applicationId = if (compileOnly) "com.propulse.businessos.validation" else appPackage
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        minSdk = 26
        targetSdk = 36
        resValue("bool", "business_os_local_first", ((compileOnly && !validationHosted) || localFirst).toString())
        versionCode = releaseCode
        versionName = "1.0.$releaseCode" + if (compileOnly) "-build-check" else ""
        resValue("string", "business_os_origin", origin)
        resValue("string", "business_os_app_name", if (compileOnly) "Business OS Build Check" else if (original) "Business OS" else "Business OS Stable")
        manifestPlaceholders["businessOsHost"] = parsedOrigin.host
        for ((key, value) in firebaseValues) {
            resValue("string", key.lowercase(), value)
        }
        // Standard SDK resources let FirebaseInitProvider initialize the default
        // app before the Activity and avoid a second, custom resource-ID path.
        resValue("string", "google_app_id", firebaseValues.getValue("FCM_ANDROID_APP_ID"))
        resValue("string", "project_id", firebaseValues.getValue("FCM_ANDROID_PROJECT_ID"))
        resValue("string", "gcm_defaultSenderId", firebaseValues.getValue("FCM_ANDROID_SENDER_ID"))
        resValue("string", "google_api_key", firebaseValues.getValue("FCM_ANDROID_API_KEY"))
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
        debug {
            if (!compileOnly) {
                applicationIdSuffix = if (qa41) ".qa41" else if (qaSeparate) ".qa" else ".test"
                resValue("string", "business_os_app_name", if (qa41) "Business OS 2.0 QA 41" else if (qaSeparate) "Business OS 2.0 QA" else "Business OS Test")
            }
        }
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
    testOptions {
        unitTests.isIncludeAndroidResources = true
        // Both central endpoints returned HTTP 429 during CI. Resolve only
        // Robolectric's test SDKs through Google's Maven Central mirror.
        // Production application dependencies and SDK versions are unchanged.
        unitTests.all {
            it.systemProperty("robolectric.dependency.repo.url", "https://maven-central.storage-download.googleapis.com/maven2")
        }
    }
}

dependencies {
    androidTestImplementation("androidx.test:runner:1.6.2")
    androidTestImplementation("androidx.test.ext:junit:1.2.1")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.robolectric:robolectric:4.16.1")
    implementation("androidx.browser:browser:1.9.0")
    implementation("androidx.activity:activity:1.10.1")
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("androidx.core:core-ktx:1.16.0")
    implementation("androidx.core:core-telecom:1.0.0")
    implementation("androidx.credentials:credentials:1.6.0")
    implementation("androidx.credentials:credentials-play-services-auth:1.6.0")
    implementation("com.google.android.libraries.identity.googleid:googleid:1.2.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")
    implementation("com.google.firebase:firebase-messaging:24.1.2")
    implementation("io.github.webrtc-sdk:android:150.7871.10")
}

// Use the very same flags as applicationId, versionCode and business_os_local_first.
// This marker is covered by the APK signature and inspected before packaging updates.
val runtimeStamp = listOf(
    if(compileOnly) "validation" else appPackage,
    releaseCode.toString(),
    when {
        compileOnly -> "validation"
        localFirst -> "workspace"
        recoveryFrom != null -> "recovery:$recoveryFrom"
        else -> "hosted"
    }
).joinToString("|")
val runtimeFile=layout.buildDirectory.file("generated/runtime/business-os-build.txt")
val bundleStudio by tasks.registering(Exec::class) {
    inputs.property("runtimeStamp",runtimeStamp)
    doLast { runtimeFile.get().asFile.writeText(runtimeStamp) }
    workingDir(rootProject.projectDir)
    commandLine("node", "runtime/build.mjs")
    // esbuild resolves transitive dependencies in the shared workspace.
    // Always bundle so changes in shared packages cannot leave stale JS.
    outputs.dir(layout.buildDirectory.dir("generated/runtime"))
    outputs.upToDateWhen { false }
}
android.sourceSets.getByName("main").assets.srcDir(layout.buildDirectory.dir("generated/runtime"))
tasks.named("preBuild").configure { dependsOn(bundleStudio) }
