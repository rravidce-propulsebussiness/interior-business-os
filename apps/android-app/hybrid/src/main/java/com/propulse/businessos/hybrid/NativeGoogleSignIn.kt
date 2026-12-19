package com.propulse.businessos.hybrid

import android.app.Activity
import androidx.credentials.ClearCredentialStateRequest
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.URL
import javax.net.ssl.HttpsURLConnection

/** Tokens/nonces stay in this Activity's canceled-on-destroy coroutine only.
 * The fixed website endpoint establishes the existing Supabase SSR cookies;
 * no token is put in a URL, Intent, JavaScript, preference, or log. */
internal class NativeGoogleSignIn(private val activity: Activity, private val origin: String) {
    val endpoint = NativeGoogleSignInPolicy.endpoint(origin)
    private val manager = CredentialManager.create(activity.applicationContext)

    class Session(val destination: String, val cookies: List<String>)

    suspend fun clearCredentialState() {
        manager.clearCredentialState(ClearCredentialStateRequest())
    }

    suspend fun configuration(cookie: String?): NativeGoogleSignInPolicy.Configuration = withContext(Dispatchers.IO) {
        connect("GET", cookie) { connection ->
            val status = connection.responseCode
            if (status == 404 || status == 405) {
                NativeGoogleSignInPolicy.Configuration.Disabled
            } else {
                val body = response(connection)
                NativeGoogleSignInPolicy.configuration(status, body.opt("enabled"), body.opt("clientId"))
            }
        }
    }

    suspend fun idToken(clientId: String, rawNonce: String): String {
        val option = GetSignInWithGoogleOption.Builder(clientId)
            .setNonce(NativeGoogleSignInPolicy.sha256Hex(rawNonce)).build()
        val request = GetCredentialRequest.Builder().addCredentialOption(option).build()
        // Keep a foreground Activity context. The owner cancels on destruction,
        // but not on pause/stop while Google's account picker covers the app.
        val credential = manager.getCredential(activity, request).credential
        check(credential is CustomCredential &&
            credential.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
            "Unexpected sign-in credential."
        }
        return GoogleIdTokenCredential.createFrom(credential.data).idToken
    }

    suspend fun exchange(idToken: String, rawNonce: String, audience: String, cookie: String?): Session =
        withContext(Dispatchers.IO) {
            NativeGoogleSignInPolicy.requireExchangeInput(idToken, rawNonce, audience)
            connect("POST", cookie) { connection ->
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/json")
                val payload = JSONObject().put("idToken", idToken).put("nonce", rawNonce)
                    .put("audience", audience).toString().toByteArray(Charsets.UTF_8)
                connection.setFixedLengthStreamingMode(payload.size)
                connection.outputStream.use { it.write(payload) }
                val body = response(connection)
                val destination = NativeGoogleSignInPolicy.destination(body.opt("destination"))
                val cookies = connection.headerFields.entries
                    .filter { it.key?.equals("Set-Cookie", true) == true }
                    .flatMap { it.value }
                check(cookies.isNotEmpty() && cookies.size <= 32 && cookies.sumOf { it.length } <= 65536) {
                    "Missing or invalid sign-in session."
                }
                Session(destination, cookies)
            }
        }

    private fun response(connection: HttpsURLConnection): JSONObject {
        check(connection.responseCode == 200 &&
            connection.contentType?.substringBefore(';')?.trim()?.equals("application/json", true) == true &&
            connection.contentLengthLong <= NativeGoogleSignInPolicy.MAX_RESPONSE_BYTES) {
            "Native sign-in is unavailable."
        }
        return connection.inputStream.use { JSONObject(NativeGoogleSignInPolicy.readResponse(it)) }
    }

    private fun <T> connect(method: String, cookie: String?, block: (HttpsURLConnection) -> T): T {
        val connection = URL(endpoint).openConnection() as HttpsURLConnection
        try {
            connection.instanceFollowRedirects = false
            connection.useCaches = false
            connection.connectTimeout = 15000
            connection.readTimeout = 15000
            connection.requestMethod = method
            connection.setRequestProperty("Accept", "application/json")
            connection.setRequestProperty("Origin", origin)
            if (!cookie.isNullOrBlank()) connection.setRequestProperty("Cookie", cookie)
            return block(connection)
        } finally {
            connection.disconnect()
        }
    }
}
