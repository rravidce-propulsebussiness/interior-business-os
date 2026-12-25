package com.propulse.businessos.hybrid

import android.content.Context
import android.webkit.CookieManager
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID

/** A transport interruption is not a sign-out or a change to notification consent. */
internal class AndroidAlertRegistration(
    private val context: Context,
    action: String,
    private var session: String = LocalWork.session(context),
    private val scope: String = ChatFiles.scope(context),
) {
    data class HttpReply(val status: Int, val body: String, val cookies: List<String>)
    private val endpoint = context.getString(R.string.business_os_origin) + "/api/whatsapp/calling/android-push"
    private val prefs = context.getSharedPreferences("alerts", Context.MODE_PRIVATE)
    private val generation = prefs.getString("registration_generation", null)
        ?: UUID.randomUUID().toString().also {
            prefs.edit().putString("registration_generation", it).apply()
        }
    val operation = when (action) {
        "notification_disable" -> "unsubscribe"
        "notification_enable", "notification_prepare" -> "subscribe"
        else -> if (prefs.getBoolean("enabled", false) || pendingForSession()) "subscribe" else "status"
    }

    private fun pendingForSession() = prefs.getBoolean("registration_pending", false) &&
        session.isNotBlank() && prefs.getString("pending_session", null) == session &&
        prefs.getString("pending_scope", "").orEmpty() == ChatFiles.scope(context)

    fun current(): Boolean = session.isNotBlank() && session == LocalWork.session(context) &&
        // The first authenticated background sync can bind an initially empty
        // workspace while Firebase returns a token. A known company must never
        // change under an outstanding request.
        (scope.isBlank() || scope == ChatFiles.scope(context)) &&
        generation == prefs.getString("registration_generation", null)

    fun saved(): JSONObject = JSONObject()
        .put("nativeConfigured", true)
        .put("configured", true)
        .put("subscribed", current() && trustedSavedRegistration(
            prefs.getBoolean("enabled", false), prefs.getString("registered_token", "").orEmpty(),
            prefs.getString("registered_session", "").orEmpty(), prefs.getString("registered_scope", "").orEmpty(),
            session, ChatFiles.scope(context),
        ))
        .put("registrationPending", pendingForSession())

    /** A pending subscription stays with the initiating account. No token or cookies in JobInfo. */
    fun clearPending() {
        if (current()) prefs.edit().remove("registration_pending")
            .remove("pending_session").remove("pending_scope").apply()
    }

    fun queueRetry() {
        if (operation != "subscribe" || !current()) return
        prefs.edit().putBoolean("registration_pending", true)
            .putString("pending_session", session).putString("pending_scope", ChatFiles.scope(context)).apply()
        AlertRegistrationJob.scheduleIfPending(context)
    }

    /** Called off the main thread by both foreground setup and the persisted retry. */
    fun post(token: String, cookie: String): HttpReply {
        check(current() && cookie.isNotBlank() && CookieManager.getInstance().getCookie(endpoint) == cookie)
        check(operation == "unsubscribe" || PhoneSync.enabled(context))
        val origin = context.getString(R.string.business_os_origin)
        val connection = URL(endpoint).openConnection() as HttpURLConnection
        try {
            connection.instanceFollowRedirects = false
            connection.connectTimeout = 15000
            connection.readTimeout = 15000
            connection.requestMethod = "POST"
            connection.doOutput = true
            connection.setRequestProperty("Origin", origin)
            connection.setRequestProperty("Content-Type", "application/json")
            connection.setRequestProperty("Cookie", cookie)
            connection.outputStream.use {
                it.write(JSONObject().put("action", operation).put("token", token)
                    .toString().toByteArray(Charsets.UTF_8))
            }
            val status = connection.responseCode
            val input = if (status in 200..299) connection.inputStream else connection.errorStream
            val body = input?.bufferedReader()?.use { it.readText() }.orEmpty()
            val updates = connection.headerFields.entries
                .filter { it.key?.equals("Set-Cookie", true) == true }
                .flatMap { it.value }
            return HttpReply(status, body, updates)
        } finally { connection.disconnect() }
    }

    fun deferred(): JSONObject {
        // Disabling is effective locally even if server cleanup cannot run yet.
        if (operation == "unsubscribe") return JSONObject().put("configured", true).put("subscribed", false)
        queueRetry()
        return saved().put("registrationPending", operation == "subscribe")
            .put("retryable", true)
            .put("registrationMessage", "Alerts will finish connecting when you’re online.")
    }

    fun response(status: Int, body: String, requestCookie: String? = null, updates: List<String> = emptyList()): JSONObject {
        val value = runCatching { JSONObject(body) }.getOrNull()
        if (value?.has("configured") == true && !value.optBoolean("configured")) {
            invalidateConfirmation()
            return JSONObject().put("nativeConfigured", true).put("serverConfigured", false)
                .put("error", "Notifications are not configured on the server.")
        }
        if (status in 200..299 && value != null) {
            if (requestCookie != null && !adoptResponseCookies(requestCookie, updates, value))
                return JSONObject().put("error", "Sign-in changed. Reopen this page.")
            return value.put("nativeConfigured", true)
        }
        // HTML denial from the CDN is not an authenticated API sign-out.
        if (retryableStatus(status) || (status in 200..299 && value == null) ||
            (status in listOf(401,403) && value == null)) return deferred()
        if ((status == 401 || status == 403) && current()) revoke(context, session)
        if (operation == "subscribe") clearPending()
        return JSONObject().put("error", when (status) {
            401, 403 -> "Sign in again in the Android app ($status)"
            else -> "Device registration failed ($status)"
        })
    }

    /** Called on the Activity thread after the HTTP body has been read. A late
     * response cannot overwrite a login completed while that request ran. */
    private fun adoptResponseCookies(original: String, updates: List<String>, value: JSONObject): Boolean {
        val cookies = CookieManager.getInstance()
        if (!current() || original.isBlank() || cookies.getCookie(endpoint) != original) return false
        val verifiedScope = NativeSessionBinding.scope("/api/whatsapp/calling/android-push", value)
        // An older server can still confirm registration, but its response is
        // not identity-bearing and cannot replace authentication cookies.
        if (verifiedScope == null) return !value.has("mobileScope")
        val priorScope = ChatFiles.scope(context)
        if ((scope.isNotBlank() && scope != verifiedScope) ||
            (priorScope.isNotBlank() && priorScope != verifiedScope)) return false
        val applied = mutableListOf<String>()
        for (update in updates) {
            if (generation != prefs.getString("registration_generation", null) ||
                !NativeSessionBinding.matches(original, applied, cookies.getCookie(endpoint).orEmpty())) return false
            cookies.setCookie(endpoint, update)
            applied.add(update)
        }
        val refreshed = cookies.getCookie(endpoint).orEmpty()
        if (!NativeSessionBinding.matches(original, updates, refreshed) ||
            generation != prefs.getString("registration_generation", null)) return false
        val refreshedSession = LocalWork.session(context)
        if (refreshedSession.isBlank() || cookies.getCookie(endpoint) != refreshed) return false
        ChatFiles.bind(context, verifiedScope, refreshedSession)
        if (ChatFiles.scope(context) != verifiedScope || cookies.getCookie(endpoint) != refreshed) return false
        if (priorScope == verifiedScope) advanceVerifiedSession(context, verifiedScope, session, refreshedSession)
        session = refreshedSession
        cookies.flush()
        return current()
    }

    private fun invalidateConfirmation() {
        if (current()) prefs.edit().remove("registered_token").remove("registered_session")
            .remove("registered_scope").putBoolean("registration_pending", false).apply()
    }

    fun accept(token: String, value: JSONObject): JSONObject {
        if (!current()) return JSONObject().put("error", "Sign-in changed. Reopen this page.")
        if (value.optBoolean("subscribed") && !value.optBoolean("registrationPending")) {
            prefs.edit().putBoolean("enabled", true).putString("registered_token", token)
                .putString("registered_session", session).putString("registered_scope", ChatFiles.scope(context))
                .putLong("last_registered_at", System.currentTimeMillis())
                .putBoolean("registration_pending", false).remove("pending_session").remove("pending_scope").apply()
        }
        return value
    }

    companion object {
        /** Only a current authenticated request can retire this phone's alert lease.
         * Transport errors must not be treated as a logout. */
        internal fun revoke(context: Context, session: String) {
            if (session.isBlank() || LocalWork.session(context) != session) return
            val prefs = context.getSharedPreferences("alerts", Context.MODE_PRIVATE)
            prefs.edit().putBoolean("enabled", false).putBoolean("asked", true)
                .remove("last_registered_at").remove("registered_token").remove("registered_session").remove("registered_scope")
                .remove("pending_session").remove("pending_scope").remove("resume_scope")
                .putBoolean("registration_pending", false).remove("registration_generation").apply()
            runCatching { AlertRegistrationJob.cancel(context) }
            runCatching { IncomingRingService.stop() }
            runCatching { context.getSystemService(android.app.NotificationManager::class.java).cancelAll() }
        }

        /** Preserve only the same verified workspace's registration across a
         * successful authenticated cookie refresh. A different account must
         * register independently. No transport failure advances this lease. */
        internal fun advanceVerifiedSession(context: Context, owner: String, previous: String, current: String) {
            if (previous.isBlank() || current.isBlank() || previous == current ||
                current != LocalWork.session(context) || ChatFiles.scope(context) != owner) return
            val prefs = context.getSharedPreferences("alerts", Context.MODE_PRIVATE)
            val edit = prefs.edit()
            if (prefs.getBoolean("enabled", false) && prefs.getString("registered_scope", null) == owner &&
                prefs.getString("registered_session", null) == previous)
                edit.putString("registered_session", current)
            if (prefs.getBoolean("registration_pending", false) &&
                prefs.getString("pending_scope", null) == owner && prefs.getString("pending_session", null) == previous)
                edit.putString("pending_session", current)
            edit.apply()
        }

        /** Native registration repair does not depend on a dashboard WebView
         * running JavaScript. Keep the existing consent and current workspace. */
        internal fun ensureRegistered(context: Context) {
            val owner = ChatFiles.scope(context)
            val session = LocalWork.session(context)
            if (owner.isBlank() || session.isBlank() || !PhoneSync.enabled(context, owner) ||
                !context.getSystemService(android.app.NotificationManager::class.java).areNotificationsEnabled()) return
            if (android.os.Build.VERSION.SDK_INT >= 33 &&
                context.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) !=
                    android.content.pm.PackageManager.PERMISSION_GRANTED) return
            val prefs = context.getSharedPreferences("alerts", Context.MODE_PRIVATE)
            if (hasPending(context)) {
                AlertRegistrationJob.scheduleIfPending(context)
                return
            }
            val confirmed = trustedSavedRegistration(prefs.getBoolean("enabled", false),
                prefs.getString("registered_token", "").orEmpty(), prefs.getString("registered_session", "").orEmpty(),
                prefs.getString("registered_scope", "").orEmpty(), session, owner)
            val age = System.currentTimeMillis() - prefs.getLong("last_registered_at", 0L)
            val previouslyAllowed = prefs.getBoolean("enabled", false) &&
                prefs.getString("registered_scope", null) == owner
            if (!previouslyAllowed && prefs.getBoolean("asked", false)) return
            if (confirmed && age in 0L..86_400_000L) return
            if (com.google.firebase.FirebaseApp.getApps(context).isNotEmpty())
                runCatching { com.google.firebase.messaging.FirebaseMessaging.getInstance().isAutoInitEnabled = true }
            AndroidAlertRegistration(context, "notification_prepare").queueRetry()
        }

        // FCM can start this process with no WebView. The last confirmed
        // registration permits a generic ring only, never access to call data.
        internal fun incomingOwner(context: Context): String? {
            val prefs = context.getSharedPreferences("alerts", Context.MODE_PRIVATE)
            val owner = prefs.getString("registered_scope", null) ?: return null
            val identity = context.getSharedPreferences("mobile_identity", Context.MODE_PRIVATE)
            val currentSession = runCatching { LocalWork.session(context) }.getOrDefault("")
            if (currentSession.isNotEmpty() && identity.getString("session", null) != currentSession) return null
            if (!prefs.getBoolean("enabled", false) ||
                prefs.getString("registered_token", null).isNullOrBlank() ||
                prefs.getString("registered_session", null).isNullOrBlank() ||
                prefs.getString("registered_session", null) != identity.getString("session", null) ||
                owner != identity.getString("scope", null) || owner.length != 73 || owner[36] != ':' ||
                !NativeCallUiPolicy.validConnection(owner.take(36)) ||
                !NativeCallUiPolicy.validConnection(owner.takeLast(36)) ||
                !PhoneSync.enabled(context, owner)) return null
            return owner
        }

        internal fun mayResume(context: Context, owner: String): Boolean {
            if (owner.isBlank() || ChatFiles.scope(context) != owner) return false
            val prefs = context.getSharedPreferences("alerts", Context.MODE_PRIVATE)
            return (prefs.getBoolean("enabled", false) &&
                prefs.getString("registered_scope", null) == owner) ||
                prefs.getString("resume_scope", null) == owner || hasPending(context)
        }

        internal fun resumeAfterSync(context: Context, owner: String): Boolean {
            val prefs = context.getSharedPreferences("alerts", Context.MODE_PRIVATE)
            if (!PhoneSync.enabled(context, owner) || owner != ChatFiles.scope(context) ||
                prefs.getString("resume_scope", null) != owner) return false
            prefs.edit().remove("resume_scope").apply()
            AndroidAlertRegistration(context, "notification_enable").queueRetry()
            return hasPending(context)
        }

        /** A refreshed token is not consent. Only recover this session's prior subscription. */
        fun tokenChanged(context: Context, token: String) {
            val prefs = context.getSharedPreferences("alerts", Context.MODE_PRIVATE)
            if (token.isBlank() || token == prefs.getString("registered_token", null)) return
            val owner = ChatFiles.scope(context)
            val recover = owner.isNotBlank() && prefs.getBoolean("enabled", false) &&
                prefs.getString("registered_session", null) == LocalWork.session(context) &&
                prefs.getString("registered_scope", null) == owner
            if (recover || hasPending(context)) {
                prefs.edit().remove("registered_token").apply()
                AndroidAlertRegistration(context, "notification_status").queueRetry()
            }
        }

        fun hasPending(context: Context): Boolean {
            val prefs = context.getSharedPreferences("alerts", Context.MODE_PRIVATE)
            return prefs.getBoolean("registration_pending", false) &&
                prefs.getString("pending_session", null) == LocalWork.session(context) &&
                prefs.getString("pending_scope", "").orEmpty() == ChatFiles.scope(context)
        }

        internal fun trustedSavedRegistration(
            enabled: Boolean, token: String, registeredSession: String, registeredScope: String,
            currentSession: String, currentScope: String,
        ): Boolean = enabled && token.isNotBlank() && currentSession.isNotBlank() &&
            currentScope.length == 73 && currentScope[36] == ':' &&
            NativeCallUiPolicy.validConnection(currentScope.take(36)) &&
            NativeCallUiPolicy.validConnection(currentScope.takeLast(36)) &&
            registeredSession == currentSession && registeredScope == currentScope

        internal fun retryableStatus(status: Int) = status == 408 || status == 429 || status in 500..599
    }
}
