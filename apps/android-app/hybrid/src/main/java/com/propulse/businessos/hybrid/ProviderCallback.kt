package com.propulse.businessos.hybrid

import java.net.URI
import java.net.URLDecoder

/** Validates the same PKCE callback whether Android App Links or Auth Tab
 * delivers it. Only an authorization code may cross this boundary. The
 * verifier stays in the WebView's cookie jar and the server exchanges it. */
internal object ProviderCallback {
    const val PATH = "/auth/android/callback"
    private const val MAX_AGE_MS = 600_000L
    private val codePattern = Regex("[A-Za-z0-9._~-]{1,1024}")

    fun isCallback(origin: String, address: String): Boolean = runCatching {
        val expected = URI(origin)
        val actual = URI(address)
        expected.scheme.equals("https", true) && expected.host != null &&
            expected.userInfo == null && expected.port in setOf(-1, 443) &&
            expected.rawPath.isNullOrEmpty() && expected.rawQuery == null && expected.rawFragment == null &&
            actual.scheme.equals("https", true) && actual.host.equals(expected.host, true) &&
            actual.userInfo == null && actual.port in setOf(-1, 443) && actual.rawPath == PATH
    }.getOrDefault(false)

    fun isPending(startedAt: Long, now: Long): Boolean =
        startedAt > 0 && now >= startedAt && now - startedAt <= MAX_AGE_MS

    fun code(origin: String, address: String, startedAt: Long, now: Long): String? = runCatching {
        if (address.length > 4096 || !isPending(startedAt, now) || !isCallback(origin, address))
            return@runCatching null
        val uri = URI(address)
        // Implicit-flow tokens and arbitrary parameters must never enter the
        // website callback. Reject fragments, duplicates and encoded aliases.
        if (uri.rawFragment != null) return@runCatching null
        val query = uri.rawQuery ?: return@runCatching null
        val parameters = query.split('&')
        if (parameters.size != 1) return@runCatching null
        val pair = parameters.single().split('=', limit = 2)
        if (pair.size != 2 || pair[0] != "code") return@runCatching null
        URLDecoder.decode(pair[1], "UTF-8").takeIf { codePattern.matches(it) }
    }.getOrNull()
}
