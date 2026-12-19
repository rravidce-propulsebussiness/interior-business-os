package com.propulse.businessos.hybrid

import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.URI
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64

/** Input/response limits, not identity verification. Supabase verifies the ID token. */
internal object NativeGoogleSignInPolicy {
    const val PATH = "/auth/android/google"
    const val MAX_RESPONSE_BYTES = 4096
    private val clientIdPattern = Regex("[0-9]+-[A-Za-z0-9_-]+\\.apps\\.googleusercontent\\.com")
    private val tokenPattern = Regex("[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+")
    private val noncePattern = Regex("[A-Za-z0-9_-]{32,256}")

    sealed class Configuration {
        object Disabled : Configuration()
        data class Enabled(val clientId: String) : Configuration()
    }

    /** Session-end signal only; it never grants authentication or permissions. */
    class SessionNavigation {
        private var authenticatedPageSeen = false

        fun finished(path: String?): Boolean {
            val current = path?.trimEnd('/') ?: return false
            if (current == "/login" || current == "/client/login") {
                val clear = authenticatedPageSeen
                authenticatedPageSeen = false
                return clear
            }
            if (current == "/dashboard" || current.startsWith("/dashboard/") ||
                current == "/client" || current.startsWith("/client/")) authenticatedPageSeen = true
            return false
        }
    }

    fun shouldTryNative(provider: String, forceBrowser: Boolean) = provider == "google" && !forceBrowser

    fun endpoint(origin: String): String {
        val uri = URI(origin)
        require(uri.scheme == "https" && uri.host != null && uri.rawAuthority == uri.host &&
            uri.rawPath.orEmpty().isEmpty() && uri.rawQuery == null && uri.rawFragment == null)
        return origin + PATH
    }

    fun configuration(status: Int, enabled: Any?, clientId: Any?): Configuration {
        // Older deployed websites do not have the optional native endpoint.
        if (status == 404 || status == 405) return Configuration.Disabled
        require(status == 200) { "Native sign-in is unavailable." }
        if (enabled == false) return Configuration.Disabled
        require(enabled == true && clientId is String && clientId.length <= 256 &&
            clientIdPattern.matches(clientId)) { "Invalid native sign-in configuration." }
        return Configuration.Enabled(clientId)
    }

    fun newNonce(): String = ByteArray(32).let {
        SecureRandom().nextBytes(it)
        Base64.getUrlEncoder().withoutPadding().encodeToString(it)
    }

    fun sha256Hex(rawNonce: String): String = MessageDigest.getInstance("SHA-256")
        .digest(rawNonce.toByteArray(Charsets.UTF_8))
        .joinToString("") { "%02x".format(it.toInt() and 0xff) }

    fun requireExchangeInput(idToken: String, nonce: String, audience: String) {
        require(idToken.length <= 8192 && tokenPattern.matches(idToken) && noncePattern.matches(nonce) &&
            audience in setOf("business", "client")) { "Invalid native sign-in input." }
    }

    fun destination(value: Any?): String {
        require(value == "/dashboard" || value == "/client") { "Invalid sign-in destination." }
        return value as String
    }

    fun readResponse(input: InputStream): String {
        val output = ByteArrayOutputStream()
        val buffer = ByteArray(1024)
        while (true) {
            val read = input.read(buffer)
            if (read == -1) break
            require(output.size() + read <= MAX_RESPONSE_BYTES) { "Sign-in response is too large." }
            output.write(buffer, 0, read)
        }
        return Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
            .onUnmappableCharacter(CodingErrorAction.REPORT)
            .decode(ByteBuffer.wrap(output.toByteArray())).toString()
    }
}
