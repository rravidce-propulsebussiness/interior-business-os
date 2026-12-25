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
    val registers = setOf(
        "inventory_lots","inventory_lot_costs","inventory_movements","inventory_counts","material_issue_request_items","task_dependencies","subcontractor_work_order_costs","work_measurement_costs","project_execution_events","execution_plan_revisions",
        "project_execution_members","execution_plans","work_packages","project_milestones","project_tasks","inventory_locations","material_issue_requests","inventory_transactions","vendor_execution_profiles","subcontractor_work_orders","work_measurements","inspection_templates","project_inspections","project_snags","handover_templates","handover_records")
    private val number = "(?:[1-9]|[1-9][0-9]|1[0-9]{2}|200)"
    private val register = Regex("/dashboard/operations/([a-z_]+)(?:/$uuid|(?:[?]project=$uuid(?:&page=$number)?|[?]page=$number)?)")
    private val execution = Regex("/dashboard/operations(?:[?]project=$uuid|[?]page=$number)?")
    private val quotations = Regex("/dashboard/quotations[?]page=$number")
    val directories = mapOf(
        "/dashboard/marketplace" to "marketplace",
        "/dashboard/marketplace/orders" to "orders",
        "/dashboard/quotations/packages" to "packages",
        "/dashboard/projects" to "projects",
        "/dashboard/site-projects" to "projects",
        "/dashboard/quotations" to "quotations",
        "/dashboard/employees" to "employees",
        "/dashboard/finance" to "finance",
        "/dashboard/finance?tab=invoices" to "finance",
        "/dashboard/finance?tab=expenses" to "expenses",
        "/dashboard/execution/boq" to "boq",
        "/dashboard/execution/boq/pricing" to "ratecard",
        "/dashboard/execution/interior" to "cutlist",
        "/dashboard/pricing/construction" to "rates",
        "/dashboard/whatsapp" to "whatsapp",
        "/dashboard/settings" to "settings",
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
            execution.matches(value) -> "operations"
            register.matches(value) -> register.matchEntire(value)?.groupValues?.get(1)?.takeIf { it in registers }
            quotations.matches(value) -> "quotations"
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
