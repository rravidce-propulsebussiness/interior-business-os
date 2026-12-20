package com.propulse.businessos.hybrid

import android.content.Context
import android.webkit.CookieManager
import org.json.JSONObject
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

    fun deferred(): JSONObject {
        // Disabling is effective locally even if server cleanup cannot run yet.
        if (operation == "unsubscribe") return JSONObject().put("configured", true).put("subscribed", false)
        if (current() && operation == "subscribe") {
            prefs.edit().putBoolean("registration_pending", true)
                .putString("pending_session", session).putString("pending_scope", ChatFiles.scope(context)).apply()
        }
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
        if (retryableStatus(status) || (status in 200..299 && value == null)) return deferred()
        if (status == 401 || status == 403) invalidateConfirmation()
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
                .putBoolean("registration_pending", false).remove("pending_session").remove("pending_scope").apply()
        }
        return value
    }

    companion object {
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
