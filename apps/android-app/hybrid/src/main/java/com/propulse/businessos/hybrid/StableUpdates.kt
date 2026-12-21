package com.propulse.businessos.hybrid

import android.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.core.content.FileProvider
import androidx.core.content.pm.PackageInfoCompat
import androidx.lifecycle.Lifecycle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import java.net.URL
import java.security.MessageDigest
import javax.net.ssl.HttpsURLConnection

private const val RELEASES = "https://github.com/rravidce-propulsebussiness/interior-business-os/releases"
private const val DAY = 86_400_000L
private const val MAX_APK = 120L * 1024 * 1024
private const val PACKAGE = "com.propulse.businessos.stable"
private const val CERT = "78893c1ebaef7438800b9b685bdb7227ab079bab4c93561190afaf282fb88378"

internal fun ByteArray.updateHex() = joinToString("") { "%02x".format(it) }

internal data class StableRelease(val code: Long, val size: Long, val hash: String) {
    val version get() = "1.0." + code
    val asset get() = "$RELEASES/download/business-os-android-$code/Business-OS-Stable-$version.apk"

    fun accepts(id: String, signer: String?, debug: Boolean, versionCode: Long, name: String?, installed: Long) =
        id == PACKAGE && signer == CERT && !debug && versionCode == code && name == version && code > installed

    companion object {
        fun parse(json: JSONObject): StableRelease {
            require(json.getString("packageName") == PACKAGE && json.getString("certificateSha256") == CERT)
            val code = json.get("versionCode").toString().toLong()
            val size = json.get("bytes").toString().toLong()
            val hash = json.getString("sha256")
            require(code in 31L..Int.MAX_VALUE.toLong() && size in 1..MAX_APK)
            require(hash.matches(Regex("[0-9a-f]{64}")))
            return StableRelease(code, size, hash).also { require(json.getString("versionName") == it.version) }
        }

        fun allowed(url: URL) = url.protocol == "https" && url.port in listOf(-1, 443) &&
            url.userInfo == null && url.host in setOf("github.com", "release-assets.githubusercontent.com",
                "objects.githubusercontent.com")

        fun copy(input: InputStream, output: OutputStream?, limit: Long): String {
            val digest = MessageDigest.getInstance("SHA-256")
            var total = 0L
            val buffer = ByteArray(65536)
            while (true) {
                val read = input.read(buffer)
                if (read < 0) break
                total += read
                require(total <= limit)
                output?.write(buffer, 0, read)
                digest.update(buffer, 0, read)
            }
            return digest.digest().updateHex()
        }
    }
}

@Suppress("DEPRECATION")
private fun PackageInfo.currentSigner(): String? {
    val signers = if (Build.VERSION.SDK_INT >= 28) signingInfo?.apkContentsSigners else signatures
    val bytes = signers?.singleOrNull()?.toByteArray() ?: return null
    return MessageDigest.getInstance("SHA-256").digest(bytes).updateHex()
}

internal class StableUpdates(private val activity: ComponentActivity, private val scope: CoroutineScope) {
    private val prefs = activity.getSharedPreferences("app-updates", Context.MODE_PRIVATE)
    private val manager = activity.packageManager
    @Suppress("DEPRECATION")
    private val flags = if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES
        else PackageManager.GET_SIGNATURES
    @Suppress("DEPRECATION")
    private val installed by lazy { manager.getPackageInfo(activity.packageName, flags) }
    val supported get() = activity.packageName == PACKAGE
    val label get() = "Check for updates · " + installed.versionName
    private var busy = false
    private var lastAttempt = 0L
    private var awaitingPermission: Pair<StableRelease, File>? = null

    private fun available() = !activity.isFinishing && !activity.isDestroyed &&
        activity.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED) &&
        NativeCallService.snapshot.phase == "idle" && !IncomingRingService.isRinging() &&
        ActiveCallActivity.pendingStatus(activity) == null

    private fun notice(text: String) = Toast.makeText(activity, text, Toast.LENGTH_LONG).show()

    fun check(manual: Boolean) {
        if (busy || awaitingPermission != null || !available()) {
            if (manual) notice("Try again after the current call or update finishes.")
            return
        }
        if (!supported || installed.currentSigner() != CERT) {
            if (manual) notice("Updates are available only in the signed Business OS Stable app.")
            return
        }
        val now = System.currentTimeMillis()
        if (!manual && (now - prefs.getLong("lastCheck", 0) in 0L until DAY ||
            now - lastAttempt in 0L until 60_000L)) return
        if (!SavedWebsite.internet(activity)) {
            if (manual) notice("Connect to the internet to check for updates.")
            return
        }
        lastAttempt = now
        if (manual) notice("Checking for updates…")
        runTask(manual) {
            val release = withContext(Dispatchers.IO) {
                val buffer = ByteArrayOutputStream()
                fetch("$RELEASES/latest/download/Business-OS-Android.json", buffer, 8192)
                StableRelease.parse(JSONObject(buffer.toString("UTF-8")))
            }
            if (!available() || (!manual && !activity.hasWindowFocus())) return@runTask
            prefs.edit().putLong("lastCheck", now).apply()
            if (release.code <= PackageInfoCompat.getLongVersionCode(installed)) {
                if (manual) notice("Business OS Stable " + installed.versionName + " is up to date.")
                return@runTask
            }
            AlertDialog.Builder(activity)
                .setTitle("Update Business OS Stable to " + release.version + "?")
                .setMessage("Save your work first. Android will ask you to confirm the update and restart the app. Your saved data stays on this phone.")
                .setNegativeButton("Later", null)
                .setPositiveButton("Update") { _, _ -> prepare(release) }
                .show()
        }
    }

    private fun runTask(report: Boolean, block: suspend () -> Unit) {
        if (busy) return
        busy = true
        scope.launch {
            try {
                block()
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (_: Exception) {
                if (report && available()) notice("Could not verify the update. Your app is unchanged. Try again later.")
            } finally {
                busy = false
            }
        }
    }

    // Only the native confirmation dialog can start an install. No URL or APK from WebView is accepted.
    private fun prepare(release: StableRelease, existing: File? = null) {
        if (!available()) return
        if (existing == null) notice("Downloading and verifying Business OS Stable…")
        runTask(true) {
            val file = withContext(Dispatchers.IO) {
                val dir = File(activity.cacheDir, "updates").apply { mkdirs() }
                val apk = existing ?: File.createTempFile("stable-", ".apk", dir)
                try {
                    if (existing == null) {
                        dir.listFiles()?.filter { it != apk && it.lastModified() < System.currentTimeMillis() - DAY }
                            ?.forEach { it.delete() }
                        val digest = apk.outputStream().use { fetch(release.asset, it, release.size) }
                        require(digest == release.hash)
                    } else {
                        val digest = apk.inputStream().use {
                            StableRelease.copy(it, null, release.size)
                        }
                        require(digest == release.hash)
                    }
                    require(apk.length() == release.size)
                    @Suppress("DEPRECATION")
                    val info = requireNotNull(manager.getPackageArchiveInfo(apk.path, flags))
                    val debug = requireNotNull(info.applicationInfo).flags and ApplicationInfo.FLAG_DEBUGGABLE != 0
                    require(release.accepts(info.packageName, info.currentSigner(), debug,
                        PackageInfoCompat.getLongVersionCode(info), info.versionName,
                        PackageInfoCompat.getLongVersionCode(installed)))
                    apk
                } catch (failure: Exception) {
                    apk.delete()
                    throw failure
                }
            }
            if (!available()) return@runTask
            if (!manager.canRequestPackageInstalls()) {
                if (existing != null) {
                    notice("Update cancelled. Your current version is unchanged.")
                    return@runTask
                }
                notice("Allow this source for Business OS Stable, then return to confirm the update.")
                activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + activity.packageName)))
                awaitingPermission = release to file
                return@runTask
            }
            val uri = FileProvider.getUriForFile(activity, activity.packageName + ".chatfiles", file)
            activity.startActivity(Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            })
        }
    }

    fun resumed() {
        val (release, file) = awaitingPermission ?: return
        awaitingPermission = null
        prepare(release, file)
    }

    private fun fetch(start: String, output: OutputStream, limit: Long): String {
        var url = URL(start)
        repeat(6) {
            require(StableRelease.allowed(url))
            val request = url.openConnection() as HttpsURLConnection
            try {
                request.instanceFollowRedirects = false
                request.connectTimeout = 15000
                request.readTimeout = 30000
                request.setRequestProperty("Accept-Encoding", "identity")
                request.setRequestProperty("User-Agent", "Business-OS-Android")
                when (request.responseCode) {
                    301, 302, 303, 307, 308 -> url = URL(url, requireNotNull(request.getHeaderField("Location")))
                    200 -> {
                        require(request.contentLengthLong <= limit)
                        return request.inputStream.use { StableRelease.copy(it, output, limit) }
                    }
                    else -> error("Release unavailable")
                }
            } finally {
                request.disconnect()
            }
        }
        error("Too many redirects")
    }
}
