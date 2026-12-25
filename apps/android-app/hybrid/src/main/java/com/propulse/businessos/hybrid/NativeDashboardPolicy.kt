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

    private const val leads = "/dashboard/crm/leads"
    private val detail = Regex("/dashboard/crm/leads/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
    private const val uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
    private val project = Regex("/dashboard/projects/$uuid")
    private val studio = Regex("/dashboard/quotations/$uuid/studio")
    val directories = mapOf(
        "/dashboard/projects" to "projects",
        "/dashboard/site-projects" to "projects",
        "/dashboard/quotations" to "quotations",
        "/dashboard/employees" to "employees",
        "/dashboard/finance" to "finance",
        "/dashboard/finance?tab=invoices" to "finance",
        "/dashboard/finance?tab=expenses" to "expenses",
        "/dashboard/execution/boq" to "boq",
        "/dashboard/execution/interior" to "cutlist",
        "/dashboard/reports" to "reports",
    )
    private val listKeys = setOf("q", "page", "stage_id", "lifecycle", "sort", "priority",
        "branch_id", "source_id", "view")

    /** Only routes with a real native renderer. The existing reader separately
     * validates parameter values and record access. */
    fun module(value: String): String? {
        val uri = URI(destination(value) ?: return null)
        val query = uri.rawQuery?.split('&').orEmpty()
        val keys = query.map { it.substringBefore('=') }
        if (keys.distinct().size != keys.size || query.any { !it.contains('=') }) return null
        return when {
            value in directories -> directories[value]
            project.matches(value) -> "project-workspaces:" + value.substringAfterLast('/')
            studio.matches(value) -> "quotation-workspaces:" + value.split('/')[3]
            uri.rawPath == "/dashboard" && query.isEmpty() -> "dashboard"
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
