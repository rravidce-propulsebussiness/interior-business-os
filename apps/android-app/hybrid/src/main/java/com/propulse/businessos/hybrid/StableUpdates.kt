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
import org.json.JSONArray
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import java.net.URL
import java.security.MessageDigest
import javax.net.ssl.HttpsURLConnection

private const val RELEASES = "https://github.com/rravidce-propulsebussiness/interior-business-os/releases"
private const val ORIGINAL = "com.propulse.businessos"
private const val ORIGINAL_CERT = "9aa8ab6fdc7356423e18dab3e74e5cdef2bb83d9033a18536797810173745f9d"
private const val DAY = 86_400_000L
private const val ORIGINAL_CHECK_INTERVAL = 30 * 60_000L
private const val ORIGINAL_PROMPT_INTERVAL = DAY / 4
private const val MAX_APK = 120L * 1024 * 1024
private const val PACKAGE = "com.propulse.businessos.stable"
private const val CERT = "78893c1ebaef7438800b9b685bdb7227ab079bab4c93561190afaf282fb88378"

internal fun ByteArray.updateHex() = joinToString("") { "%02x".format(it) }

internal data class StableRelease(val code: Long, val size: Long, val hash: String, val original: Boolean = false) {
    val version get() = "1.0." + code
    val asset get() = if (original) "$RELEASES/download/business-os-native-$code/Business-OS-Native-$version-Update.apk"
        else "$RELEASES/download/business-os-android-$code/Business-OS-Stable-$version.apk"

    fun accepts(id: String, signer: String?, debug: Boolean, versionCode: Long, name: String?, installed: Long) =
        id == (if(original) ORIGINAL else PACKAGE) &&
            signer == (if(original) ORIGINAL_CERT else CERT) && !debug && versionCode == code && name == version && code > installed

    // Only the exact byte range for this immutable asset may be appended.
    // Hosts that ignore Range return 200 and replace the incomplete file.
    fun receive(part:File,offset:Long,status:Int,range:String?,length:Long,input:InputStream,progress:(Int)->Unit) {
        require(offset in 0 until size && part.length()==offset)
        val append=status==206
        if(append)require(offset>0 && range=="bytes $offset-${size-1}/$size")
        else require(status==200 && range==null)
        val start=if(append)offset else 0L
        require(length==-1L || length==size-start)
        java.io.FileOutputStream(part,append).use { output ->
            val buffer=ByteArray(65536)
            var written=start
            var previous=-1
            while(true){
                val count=input.read(buffer)
                if(count<0)break
                require(count<=size-written)
                output.write(buffer,0,count)
                written+=count
                val percent=(written*100/size).toInt()
                if(percent!=previous){
                    progress(percent)
                    previous=percent
                }
            }
            if(written!=size)throw java.io.EOFException("Incomplete update")
            output.fd.sync()
        }
    }

    fun verifyBytes(file:File) {
        require(file.length()==size)
        require(file.inputStream().use { copy(it,null,size) }==hash)
    }

    companion object {
        // Choose only published, numbered original releases. Never follow a
        // download URL from metadata. The package manager also checks the APK.
        fun originalRelease(list: JSONArray): StableRelease? {
            val pattern=Regex("business-os-native-([1-9][0-9]{0,9})")
            val candidates=(0 until list.length()).mapNotNull { i ->
                val item=list.optJSONObject(i) ?: return@mapNotNull null
                if(item.optBoolean("draft",true)||item.optBoolean("prerelease",true))return@mapNotNull null
                val code=pattern.matchEntire(item.optString("tag_name"))?.groupValues?.get(1)?.toLongOrNull()
                    ?: return@mapNotNull null
                if(code !in 34L..Int.MAX_VALUE.toLong())return@mapNotNull null
                code to item
            }
            val (code,item)=candidates.maxByOrNull { it.first } ?: return null
            val assets=item.getJSONArray("assets")
            val asset=(0 until assets.length()).map { assets.getJSONObject(it) }
                .single { it.optString("name")=="Business-OS-Native-1.0.$code-Update.apk" }
            require(asset.optString("state")=="uploaded")
            val size=asset.getLong("size")
            val digest=asset.getString("digest")
            require(size in 1..MAX_APK && Regex("sha256:[0-9a-f]{64}").matches(digest))
            return StableRelease(code,size,digest.substringAfter(':'),true)
        }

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

        fun copy(input: InputStream, output: OutputStream?, limit: Long, progress: (Int) -> Unit = {}): String {
            val digest = MessageDigest.getInstance("SHA-256")
            var total = 0L
            var previous = -1
            val buffer = ByteArray(65536)
            while (true) {
                val read = input.read(buffer)
                if (read < 0) break
                total += read
                require(total <= limit)
                output?.write(buffer, 0, read)
                digest.update(buffer, 0, read)
                if (limit > 0 && output != null) {
                    val percent = (total * 100 / limit).toInt()
                    if (previous != percent) {
                        previous = percent
                        progress(percent)
                    }
                }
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

internal class StableUpdates(private val activity: ComponentActivity, private val scope: CoroutineScope,
                             private val onStateChanged: () -> Unit = {}) {
    private val prefs = activity.getSharedPreferences("app-updates", Context.MODE_PRIVATE)
    private val manager = activity.packageManager
    @Suppress("DEPRECATION")
    private val flags = if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES
        else PackageManager.GET_SIGNATURES
    @Suppress("DEPRECATION")
    private val installed by lazy { manager.getPackageInfo(activity.packageName, flags) }
    private val original get() = activity.packageName == ORIGINAL
    private val title get() = if(original) "Business OS" else "Business OS Stable"
    val supported get() = original || activity.packageName == PACKAGE
    val currentVersion get() = installed.versionName.orEmpty()
    val label get() = "Check for updates · " + currentVersion
    var latestVersion: String? = null
        private set
    var stage = ""
        private set

    private fun publish(value: String) = activity.runOnUiThread {
        stage = value
        if (available()) onStateChanged()
    }

    val inProgress get() = busy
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
        if (!supported || installed.currentSigner() != (if(original) ORIGINAL_CERT else CERT)) {
            if (manual) notice("Only an official signed app can be updated.")
            return
        }
        val now = System.currentTimeMillis()
        if (!manual && (now - prefs.getLong("lastCheck", 0) in 0L until (if(original) ORIGINAL_CHECK_INTERVAL else DAY) ||
            now - lastAttempt in 0L until 60_000L)) return
        if (!SavedWebsite.internet(activity)) {
            if (manual) notice("Connect to the internet to check for updates.")
            return
        }
        lastAttempt = now
        if (manual) notice("Checking for updates…")
        runTask(manual) {
            val release = withContext(Dispatchers.IO) {
                if(original){
                    StableRelease.originalRelease(OriginalReleaseFeed.read { url ->
                        val buffer = ByteArrayOutputStream()
                        val links = fetch(url,buffer,OriginalReleaseFeed.PAGE_BYTES)
                        OriginalReleaseFeed.Page(buffer.toString("UTF-8"),links)
                    })
                } else {
                    val buffer = ByteArrayOutputStream()
                    fetch("$RELEASES/latest/download/Business-OS-Android.json", buffer, 8192)
                    StableRelease.parse(JSONObject(buffer.toString("UTF-8")))
                }
            }
            latestVersion=release?.takeIf { it.code > PackageInfoCompat.getLongVersionCode(installed) }?.version
            onStateChanged()
            if (!available() || (!manual && (!activity.hasWindowFocus() || !SavedWebsite.connected(activity)))) return@runTask
            if (release == null || release.code <= PackageInfoCompat.getLongVersionCode(installed)) {
                prefs.edit().putLong("lastCheck", now).apply()
                if (manual) notice("$title " + installed.versionName + " is up to date.")
                return@runTask
            }
            // Check for newly published versions regularly without repeating
            // the same deferred prompt every time.
            if (!manual && original && prefs.getLong("lastPromptCode", 0) == release.code &&
                now - prefs.getLong("lastPromptAt", 0) in 0L until ORIGINAL_PROMPT_INTERVAL) {
                prefs.edit().putLong("lastCheck", now).apply()
                return@runTask
            }
            // Pre-download on an unmetered connection. Hand off to Android only
            // after the user can save their work and confirms the restart.
            val cached = if(original && !manual &&
                !activity.getSystemService(android.net.ConnectivityManager::class.java).isActiveNetworkMetered)
                withContext(Dispatchers.IO) { verifiedFile(release,null) } else null
            if(!available() || (!manual && (!activity.hasWindowFocus() || !SavedWebsite.connected(activity)))) {
                prefs.edit().remove("lastCheck").apply()
                return@runTask
            }
            prefs.edit().putLong("lastCheck", now)
                .putLong("lastPromptCode", release.code)
                .putLong("lastPromptAt", System.currentTimeMillis()).apply()
            AlertDialog.Builder(activity)
                .setTitle("Update $title to " + release.version + "?")
                .setMessage("Save your work first. Android will ask you to confirm the update and restart the app. Your saved data stays on this phone.")
                .setNegativeButton("Later", null)
                .setPositiveButton("Update") { _, _ -> prepare(release,cached) }
                .show()
        }
    }

    private fun verifiedFile(release: StableRelease, existing: File?): File = synchronized(StableUpdates::class.java) {
        val dir = File(activity.cacheDir, "updates").apply { mkdirs() }
        val part=File(dir,"release-${release.code}-${release.hash}.part")
        val apk=existing ?: File(dir,"release-${release.code}-${release.hash}.apk")
        try {
            if(existing==null && !apk.exists()){
                dir.listFiles()?.filter { it!=part && it.isFile && it.name.startsWith("release-") &&
                    it.extension in setOf("part","apk") }?.forEach { it.delete() }
                if(part.length()>release.size)check(part.delete())
                val offset=part.length()
                if(offset<release.size){
                    transfer(release.asset,offset) { response ->
                        response.inputStream.use { input ->
                            release.receive(part,offset,response.responseCode,response.getHeaderField("Content-Range"),
                                response.contentLengthLong,input) { percent -> publish("Downloading $percent%") }
                        }
                    }
                }
                check(part.renameTo(apk))
            }
            publish("Verifying APK…")
            release.verifyBytes(apk)
            @Suppress("DEPRECATION")
            val info = requireNotNull(manager.getPackageArchiveInfo(apk.path, flags))
            val debug = requireNotNull(info.applicationInfo).flags and ApplicationInfo.FLAG_DEBUGGABLE != 0
            require(release.accepts(info.packageName, info.currentSigner(), debug,
                PackageInfoCompat.getLongVersionCode(info), info.versionName,
                PackageInfoCompat.getLongVersionCode(installed)))
            publish("APK verified")
            apk
        } catch (failure: Exception) {
            // Network loss leaves only a private, digest-specific partial.
            // Invalid ranges and failed verification must start clean.
            if(failure !is java.io.IOException)part.delete()
            apk.delete()
            throw failure
        }
    }

    private fun runTask(report: Boolean, block: suspend () -> Unit) {
        if (busy) return
        stage = "Checking…"
        busy = true
        onStateChanged()
        scope.launch {
            try {
                block()
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (_: Exception) {
                stage = "Update check failed"
                if (report && available()) notice("Could not verify the update. Your app is unchanged. Try again later.")
            } finally {
                if (stage == "Checking…") stage = ""
                busy = false
                onStateChanged()
            }
        }
    }

    // Only the native confirmation dialog can start an install. No URL or APK from WebView is accepted.
    private fun prepare(release: StableRelease, existing: File? = null, returned: Boolean = false) {
        if (!available()) return
        if (existing == null) notice("Downloading and verifying $title…")
        runTask(true) {
            val file = withContext(Dispatchers.IO) { verifiedFile(release, existing) }
            if (!available()) return@runTask
            if (!manager.canRequestPackageInstalls()) {
                if (returned) {
                    notice("Update cancelled. Your current version is unchanged.")
                    return@runTask
                }
                notice("Allow this source for $title, then return to confirm the update.")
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
        prepare(release, file, true)
    }

    private fun fetch(start: String, output: ByteArrayOutputStream, limit: Long): String? {
        var links: String? = null
        transfer(start,0L) { response ->
            val length = response.contentLengthLong
            require(response.responseCode==200 && length<=limit)
            val before = output.size()
            response.inputStream.use { StableRelease.copy(it,output,limit) }
            require(length<0 || (output.size()-before).toLong()==length) { "Incomplete release response" }
            links = response.getHeaderField("Link")
        }
        return links
    }

    private fun transfer(start:String,offset:Long,consume:(HttpsURLConnection)->Unit) {
        val nativeFeed = OriginalReleaseFeed.isRequest(start)
        var url = URL(start)
        repeat(6) {
            require(if(nativeFeed) url.toString()==start else StableRelease.allowed(url))
            val request = url.openConnection() as HttpsURLConnection
            try {
                request.instanceFollowRedirects = false
                request.useCaches = false
                request.setRequestProperty("Cookie","")
                if(nativeFeed)request.setRequestProperty("Accept","application/vnd.github+json")
                if(offset>0)request.setRequestProperty("Range","bytes=$offset-")
                request.connectTimeout = 15000
                request.readTimeout = 30000
                request.setRequestProperty("Accept-Encoding", "identity")
                request.setRequestProperty("User-Agent", "Business-OS-Android")
                when (request.responseCode) {
                    301, 302, 303, 307, 308 -> url = URL(url, requireNotNull(request.getHeaderField("Location")))
                    200,206 -> return consume(request)
                    else -> error("Release unavailable")
                }
            } finally {
                request.disconnect()
            }
        }
        error("Too many redirects")
    }
}
