package com.propulse.businessos.hybrid

import java.net.URI

/** Navigation and expiry checks for the native renderer, independent of Android UI. */
internal object NativeDashboardPolicy {
    private val path = Regex("/dashboard(?:/[A-Za-z0-9_-]+)*/?")
    private val version = Regex("[a-f0-9]{64}")

    fun destination(value: String): String? {
        if (value.length > 2048 || value.any { it.isISOControl() || it == '\\' }) return null
        val uri = runCatching { URI(value) }.getOrNull() ?: return null
        if (uri.isAbsolute || uri.rawAuthority != null || uri.rawFragment != null ||
            !path.matches(uri.rawPath.orEmpty())) return null
        return value
    }

    fun current(issued: Long, expires: Long, now: Long, savedVersion: String): Boolean =
        issued > 0 && issued <= now && expires > now &&
            expires - issued in 1L..604800000L && version.matches(savedVersion)
}
