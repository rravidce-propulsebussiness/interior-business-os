package com.propulse.businessos.hybrid

import android.app.AlertDialog
import android.text.InputType
import android.view.WindowManager
import android.webkit.CookieManager
import android.widget.*
import androidx.activity.ComponentActivity
import kotlinx.coroutines.*
import org.json.JSONObject
import java.net.URL
import javax.net.ssl.HttpsURLConnection
import kotlin.coroutines.resume

internal class NativeLogin(private val host: ComponentActivity, private val scope: CoroutineScope) {
    private val origin = host.getString(R.string.business_os_origin)
    private val google by lazy { NativeGoogleSignIn(host, origin) }
    private val endpoint = NativeGoogleSignInPolicy.endpoint(origin).removeSuffix("/google") + "/password"
    private val cookies get() = CookieManager.getInstance()
    private var dialog: AlertDialog? = null
    private var attempt: Job? = null

    private suspend fun password(email: String, secret: String): List<String> = withContext(Dispatchers.IO) {
        val request = URL(endpoint).openConnection() as HttpsURLConnection
        try {
            request.instanceFollowRedirects = false
            request.useCaches = false
            request.connectTimeout = 12000
            request.readTimeout = 20000
            request.requestMethod = "POST"
            request.doOutput = true
            request.setRequestProperty("Origin", origin)
            request.setRequestProperty("Content-Type", "application/json")
            request.setRequestProperty("Accept", "application/json")
            val payload = JSONObject().put("email", email).put("password", secret)
                .toString().toByteArray(Charsets.UTF_8)
            request.setFixedLengthStreamingMode(payload.size)
            request.outputStream.use { it.write(payload) }
            if (request.responseCode == 401) throw IllegalArgumentException()
            check(request.responseCode == 200 &&
                request.contentType?.substringBefore(';')?.trim() == "application/json")
            val body = request.inputStream.use { JSONObject(NativeGoogleSignInPolicy.readResponse(it)) }
            check(body.optString("destination") == "/dashboard")
            request.headerFields.entries.filter { it.key?.equals("Set-Cookie", true) == true }
                .flatMap { it.value }
        } finally { request.disconnect() }
    }

    private suspend fun install(values: List<String>) {
        check(values.size in 1..32 && values.sumOf { it.length } <= 65536)
        for (line in values) {
            currentCoroutineContext().ensureActive()
            check(suspendCancellableCoroutine<Boolean> { cont ->
                cookies.setCookie(endpoint, line) { ok -> if (cont.isActive) cont.resume(ok) }
            })
        }
        cookies.flush()
        check(LocalWork.session(host).isNotEmpty())
    }

    fun close() {
        attempt?.cancel()
        dialog?.dismiss()
        dialog = null
    }

    fun show(done: () -> Unit) {
        if (dialog?.isShowing == true || host.isFinishing || host.isDestroyed) return
        val pad = (20 * host.resources.displayMetrics.density).toInt()
        val content = LinearLayout(host).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad, pad, pad)
        }
        val email = EditText(host).apply {
            hint = "Work email"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS
            setSingleLine(true)
        }
        val pass = EditText(host).apply {
            hint = "Password"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            isSaveEnabled = false
            setSingleLine(true)
        }
        val submit = Button(host).apply { text = "Sign in" }
        val provider = Button(host).apply { text = "Continue with Google" }
        val status = TextView(host)
        listOf(email, pass, submit, provider, status).forEach { content.addView(it) }
        val current = AlertDialog.Builder(host).setTitle("Business OS")
            .setView(ScrollView(host).apply { addView(content) })
            .setNegativeButton("Cancel", null).create()
        dialog = current
        current.setOnDismissListener { pass.text.clear(); attempt?.cancel(); dialog = null }
        current.window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        current.show()
        fun start(useGoogle: Boolean) {
            if (attempt?.isActive == true) return
            val address = email.text.toString().trim()
            if (!useGoogle && (!android.util.Patterns.EMAIL_ADDRESS.matcher(address).matches() || pass.text.isEmpty())) {
                status.text = "Enter your work email and password."
                return
            }
            val prior = LocalWork.session(host)
            val secret = if (useGoogle) "" else pass.text.toString()
            pass.text.clear()
            submit.isEnabled = false
            provider.isEnabled = false
            status.text = "Signing in…"
            attempt = scope.launch {
                try {
                    val sessionCookies = if (useGoogle) {
                        val config = google.configuration(null) as? NativeGoogleSignInPolicy.Configuration.Enabled
                        if (config == null) {
                            status.text = "Google sign-in is unavailable. Use email."
                            return@launch
                        }
                        val nonce = NativeGoogleSignInPolicy.newNonce()
                        val token = google.idToken(config.clientId, nonce)
                        val result = google.exchange(token, nonce, "business", null)
                        check(result.destination == "/dashboard")
                        result.cookies
                    } else password(address, secret)
                    ensureActive()
                    check(current.isShowing && prior == LocalWork.session(host))
                    current.setCancelable(false)
                    current.getButton(AlertDialog.BUTTON_NEGATIVE).isEnabled = false
                    install(sessionCookies)
                    current.dismiss()
                    done()
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: IllegalArgumentException) {
                    status.text = "Check your email and password."
                } catch (_: Exception) {
                    status.text = "Could not sign in. Check your connection and account access."
                } finally {
                    if (current.isShowing) {
                        current.setCancelable(true)
                        current.getButton(AlertDialog.BUTTON_NEGATIVE).isEnabled = true
                        submit.isEnabled = true
                        provider.isEnabled = true
                    }
                }
            }
        }
        submit.setOnClickListener { start(false) }
        provider.setOnClickListener { start(true) }
    }
}
