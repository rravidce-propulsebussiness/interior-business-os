plugins {
    id("com.android.application")
}

val origin = providers.gradleProperty("businessOsOrigin").orElse("https://sghomesinterior.in").get()
val parsedOrigin = java.net.URI(origin)
require(parsedOrigin.scheme == "https" && parsedOrigin.host != null &&
    parsedOrigin.rawAuthority == parsedOrigin.host && parsedOrigin.rawPath.orEmpty().isEmpty() &&
    parsedOrigin.rawQuery == null && parsedOrigin.rawFragment == null) {
    "businessOsOrigin must be a bare HTTPS origin without a trailing slash"
}
val releaseCode = providers.gradleProperty("businessOsVersionCode").orElse("1").get().toInt()
require(releaseCode > 0)
val signingFile = providers.environmentVariable("ANDROID_KEYSTORE_PATH").orNull
val signingPassword = providers.environmentVariable("ANDROID_KEYSTORE_PASSWORD").orNull
val signingAlias = providers.environmentVariable("ANDROID_KEY_ALIAS").orNull
val signingKeyPassword = providers.environmentVariable("ANDROID_KEY_PASSWORD").orNull

android {
    namespace = "com.propulse.businessos.twa"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.propulse.businessos.lite"
        minSdk = 26
        targetSdk = 36
        versionCode = releaseCode
        versionName = "1.0.$releaseCode"
        resValue("string", "business_os_origin", origin)
        resValue("string", "business_os_start_url", origin + "/dashboard")
        resValue("string", "asset_statements", """[{"relation":["delegate_permission/common.handle_all_urls"],"target":{"namespace":"web","site":"$origin"}}]""")
        manifestPlaceholders["businessOsHost"] = parsedOrigin.host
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
}

dependencies {
    implementation("com.google.androidbrowserhelper:androidbrowserhelper:2.8.0")
}
