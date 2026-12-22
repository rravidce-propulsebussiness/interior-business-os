package com.propulse.businessos.hybrid

import android.content.Context

/** Restore only known section roots for the same account. Never persist a customer,
 * conversation, call, query string, form or authentication callback here. */
internal object DashboardResume {
    private const val HOME = "/dashboard"
    private val sections = setOf("/dashboard/whatsapp", "/dashboard/projects", "/dashboard/finance",
        "/dashboard/crm/leads", "/dashboard/quotations", "/dashboard/company/team", "/dashboard/notifications",
        "/dashboard/execution/boq", "/dashboard/execution/cutlist", "/dashboard/operations")

    fun fastSection(path: String?) = path == HOME || path == "/dashboard/settings" || path in sections

    private fun preferences(c: Context) = c.getSharedPreferences("workspace_resume", Context.MODE_PRIVATE)

    fun remember(c: Context, path: String) {
        val owner = ChatFiles.scope(c)
        if (owner.isBlank()) return
        val section = sections.firstOrNull { path == it || path.startsWith("$it/") } ?: HOME
        preferences(c).edit().putString("section", section)
            .putString("section_owner", LocalWork.digest(owner)).apply()
    }

    fun fresh(session: String, savedSession: String, savedAt: Long, now: Long): Boolean =
        session.isNotEmpty() && savedSession == session && savedAt > 0 && now - savedAt in 0L until 120_000L

    fun section(c: Context): String {
        val owner = ChatFiles.scope(c)
        val prefs = preferences(c)
        if (owner.isBlank() || prefs.getString("section_owner", null) != LocalWork.digest(owner)) return HOME
        return prefs.getString("section", null)?.takeIf { it in sections } ?: HOME
    }
}
