package com.propulse.businessos.hybrid

import java.net.URI

/** Navigation and expiry checks for the native renderer, independent of Android UI. */
internal object NativeDirectoryPolicy {
    private val path = Regex("/dashboard(?:/[A-Za-z0-9_-]+)*/?")
    private val version = Regex("[a-f0-9]{64}")

    fun destination(value: String): String? {
        if (value.length > 2048 || value.any { it.isISOControl() || it == '\\' }) return null
        val uri = runCatching { URI(value) }.getOrNull() ?: return null
        if (uri.isAbsolute || uri.rawAuthority != null || uri.rawFragment != null ||
            !path.matches(uri.rawPath.orEmpty())) return null
        return value
    }

    private const val leads = "/dashboard/crm/leads"
    private val detail = Regex("/dashboard/crm/leads/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
    private val listKeys = setOf("q", "page", "stage_id", "lifecycle", "sort", "priority",
        "branch_id", "source_id", "view")

    /** Only routes with a real native renderer. The existing reader separately
     * validates parameter values and record access. */
    fun module(value: String): String? {
        val uri = URI(destination(value) ?: return null)
        NativeRegister.routes[value]?.let { return it }
        NativeProjects.module(value)?.let { return it }
        val query = uri.rawQuery?.split('&').orEmpty()
        val keys = query.map { it.substringBefore('=') }
        if (keys.distinct().size != keys.size || query.any { !it.contains('=') }) return null
        return when {
            uri.rawPath == "/dashboard" && query.isEmpty() -> "dashboard"
            uri.rawPath == "/dashboard/quotations" && keys.all { it in setOf("q", "page", "status") } &&
                query.all {
                    when (it.substringBefore('=')) {
                        "page" -> it.substringAfter('=').matches(Regex("[0-9]{1,3}")) &&
                            it.substringAfter('=').toInt() in 1..200
                        "status" -> it == "status=shared" || it == "status="
                        else -> true // QuotationDirectory also validates the decoded search term.
                    }
                } -> "quotations"
            uri.rawPath == leads && keys.all { it in listKeys } &&
                query.none { it.startsWith("view=") && it != "view=list" } -> "leads"
            detail.matches(uri.rawPath.orEmpty()) && keys.all { it == "page" } ->
                "lead-workspaces:" + uri.rawPath.substringAfterLast('/')
            else -> null
        }
    }

    fun current(issued: Long, expires: Long, now: Long, savedVersion: String): Boolean =
        issued > 0 && issued <= now && expires > now &&
            expires - issued in 1L..604800000L && version.matches(savedVersion)
}
