package com.propulse.businessos.hybrid

import org.json.JSONObject

internal val leadFields = linkedMapOf("name" to "Name", "phone" to "Phone",
    "location" to "Location", "notes" to "Requirement summary")

internal val projectFields = linkedMapOf("name" to "Name", "site_address" to "Site address",
    "city" to "City", "region" to "State or region", "notes" to "Notes")

internal fun JSONObject.label(field: String): String = when (val value = opt(field)) {
    is String, is Number -> value.toString()
    else -> ""
}

private fun JSONObject.join(vararg fields: String) =
    fields.map { label(it) }.filter { it.isNotBlank() }.joinToString(" · ")

private fun JSONObject.rows(field: String): List<JSONObject> {
    val array = optJSONArray(field) ?: return emptyList()
    return (0 until array.length()).mapNotNull { array.optJSONObject(it) }
}

internal data class Entry(val title: String, val text: String = "", val link: String? = null,
    val progress: Int? = null, val heading: Boolean = false)

internal data class BusinessPage(val title: String, val entries: List<Entry>, val editable: Boolean = false)

internal fun businessPage(route: String, data: JSONObject, pending: JSONObject?, projectEdit: JSONObject? = null): BusinessPage? {
    val module = NativeDashboardPolicy.module(route) ?: return null
    val entries = mutableListOf<Entry>()
    var editable = false
    fun section(title: String) { entries.add(Entry(title, heading = true)) }
    fun row(title: String, text: String = "", href: String = "", progress: Int? = null) {
        if (title.isBlank() && text.isBlank()) return
        entries.add(Entry(title, text, href.takeIf { NativeDashboardPolicy.module(it) != null },
            progress?.takeIf { it in 0..100 }))
    }
    fun fields(record: JSONObject, labels: Map<String, String>) {
        labels.forEach { (key, label) -> record.label(key).takeIf { it.isNotBlank() }?.let { row(label, it) } }
    }
    fun pager(page: Int, more: Boolean, root: String) {
        val prefix = root + (if ('?' in root) "&page=" else "?page=")
        if (page in 2..200) row("Previous page", "", prefix + (page - 1))
        if (more && page in 1..199) row("Next page", "", prefix + (page + 1))
    }
    val title = when {
        module == "dashboard" -> {
            val metrics = data.rows("metrics")
            if (metrics.isNotEmpty()) section("Business overview")
            metrics.forEach { row(it.label("title"), it.join("value", "detail"), it.label("href")) }
            data.optJSONObject("team")?.let { team ->
                if (!team.isNull("active")) row("Active team members", team.label("active") +
                    if (team.isNull("total")) "" else " of " + team.label("total"))
            }
            val links = data.rows("navigation") + data.rows("actions")
            section("Workspace")
            links.distinctBy { it.label("href") }.forEach {
                val url = it.label("href")
                if (NativeDashboardPolicy.module(url) != null && url != route)
                    row(it.label("label").ifBlank { it.label("title") }, it.label("detail"), url)
            }
            section("Needs attention")
            val attention = data.rows("attention")
            if (attention.isEmpty()) row("Nothing needs attention")
            attention.forEach { row(it.label("title"), it.join("detail", "status"), it.label("href")) }
            if (data.rows("projects").isNotEmpty()) section("Project progress")
            data.rows("projects").forEach {
                row(it.label("name"), "", "/dashboard/projects/" + it.label("id"), it.optInt("step", -1))
            }
            data.optJSONObject("finance")?.let { finance ->
                section("Finance")
                row("Invoiced", finance.label("invoiced"), "/dashboard/finance?tab=invoices")
                row("Recorded expenses", finance.label("expenses"), "/dashboard/finance?tab=expenses")
                fields(finance, mapOf("issuedCount" to "Invoices issued", "recordedCount" to "Bills recorded"))
                val graph = finance.rows("graph")
                val max = graph.maxOfOrNull { it.optDouble("total", 0.0) }?.coerceAtLeast(1.0) ?: 1.0
                if (graph.isNotEmpty()) section("Invoice value")
                graph.forEach { row(it.label("name"), it.label("total"),
                    progress = (it.optDouble("total", 0.0) / max * 100).toInt()) }
                for (key in listOf("invoices", "expenses")) {
                    if (data.rows(key).isNotEmpty()) section("Recent $key")
                    data.rows(key).forEach { row(it.label("party"), it.join("number", "date", "total", "status"),
                        "/dashboard/finance?tab=$key") }
                }
            }
            data.label("accountLabel").ifBlank { "Dashboard" }
        }
        module == "leads" -> {
            if (data.optBoolean("directoryComplete")) {
                data.rows("tabs").forEach {
                    if (NativeDashboardPolicy.module(it.label("href")) == "leads")
                        row(it.label("label"), it.label("count"), it.label("href"))
                }
            }
            section("Lead records")
            if (data.rows("rows").isEmpty()) row("No leads in this view")
            data.rows("rows").forEach {
                row(it.label("name"), it.join("number", "stageName", "priority", "phone", "location", "category"),
                    "/dashboard/crm/leads/" + it.label("id"))
            }
            if (data.optBoolean("directoryComplete")) {
                for ((field, name) in mapOf("prevHref" to "Previous page", "nextHref" to "Next page")) {
                    if (NativeDashboardPolicy.module(data.label(field)) == "leads") row(name, "", data.label(field))
                }
            }
            "Leads & CRM"
        }
        module.startsWith("lead-workspaces:") -> {
            val lead = data.optJSONObject("lead") ?: return null
            val permissions = data.optJSONObject("permissions") ?: return null
            val state = data.optJSONObject("state") ?: return null
            if (permissions.opt("view") != true || module != "lead-workspaces:" + lead.label("id")) return null
            editable = permissions.opt("manage") == true && pending == null && lead.optInt("version") > 0
            if (pending != null && permissions.opt("manage") == true) {
                section(if (pending.has("error")) "Saved edit needs review" else "Saved on phone · sync pending")
                pending.optJSONObject("body")?.optJSONObject("fields")?.let { fields(it, leadFields) }
            }
            row("Stage", state.label("stageName"))
            fields(lead, leadFields + mapOf("email" to "Email", "company_name" to "Company",
                "project_size" to "Project size", "service_type" to "Service", "next_follow_up_at" to "Next follow-up"))
            if (permissions.opt("viewQuote") == true && data.rows("quotes").isNotEmpty()) {
                section("Quotations")
                data.rows("quotes").forEach { row(it.label("number"), it.join("status", "amount")) }
            }
            section("Activity history")
            data.rows("history").forEach { row(it.label("title"), it.join("body", "at")) }
            val page = data.optInt("historyPage", 1)
            val root = route.substringBefore('?')
            if (page > 1) row("Previous activity page", "", "$root?page=" + (page - 1))
            if (page in 1..199 && page * 25 < data.optInt("historyTotal"))
                row("Next activity page", "", "$root?page=" + (page + 1))
            lead.label("name")
        }
        module == "projects" -> {
            data.rows("projects").forEach {
                row(it.label("name"), it.join("code", "client", "status", "address"),
                    "/dashboard/projects/" + it.label("id"), it.optInt("progress", -1))
            }
            "Projects"
        }
        module.startsWith("project-workspaces:") -> {
            val project = data.optJSONObject("data")?.optJSONObject("project") ?: return null
            if (module != "project-workspaces:" + project.label("id") || data.label("id") != project.label("id")) return null
            fields(project, mapOf("code" to "Project code", "client" to "Client", "status" to "Status",
                "address" to "Address", "industry" to "Industry", "projectType" to "Type"))
            val record = data.getJSONObject("data")
            val raw = record.optJSONObject("projectRaw")
            if (record.optJSONObject("permissions")?.opt("manage") == true && projectEdit != null &&
                raw != null && raw.label("id") == project.label("id") &&
                projectEdit.label("id") == project.label("id") && projectEdit.label("kind") == "projects" &&
                projectEdit.optInt("version") > 0 && projectEdit.optInt("version") == raw.optInt("version") &&
                projectEdit.optJSONObject("fields") != null) {
                editable = pending == null
                if (pending != null) {
                    section(if (pending.has("error")) "Saved edit needs review" else "Saved on phone · sync pending")
                    pending.optJSONObject("body")?.optJSONObject("fields")?.let { fields(it, projectFields) }
                }
            }
            project.label("name")
        }
        module == "quotations" -> {
            data.rows("records").forEach { record ->
                val latest = record.optJSONObject("latest")?.optJSONObject("row") ?: return@forEach
                row(record.label("quotationNumber"), latest.join("customer_name", "status", "amount"),
                    "/dashboard/quotations/" + latest.label("id") + "/studio")
            }
            data.optJSONObject("selection")?.let {
                val page = it.optInt("page", 1)
                pager(page, page * 25 < it.optInt("total"), "/dashboard/quotations")
            }
            "Quotations"
        }
        module.startsWith("quotation-workspaces:") -> {
            val permissions = data.optJSONObject("permissions") ?: return null
            if (permissions.opt("view") != true || module != "quotation-workspaces:" + data.label("revisionId")) return null
            row("Revision", data.join("revisionNumber", "revisionStatus"))
            val prices = permissions.opt("price") == true
            if (prices) row("Total", data.join("currency", "total"))
            section("Line items")
            data.rows("lines").forEach {
                row(it.label("name"), if (prices) it.join("description", "quantity", "unit", "rate", "amount")
                    else it.join("description", "quantity", "unit"))
            }
            data.label("quoteNumber")
        }
        module == "finance" || module == "expenses" -> {
            val sales = module == "finance"
            data.rows(if (sales) "invoiceRows" else "expenseRows").forEach {
                row(it.label("partyName"), it.join("number", "date", "status", "total"))
            }
            if (sales) "Invoices" else "Expenses"
        }
        module == "employees" -> {
            data.rows("employees").forEach { row(it.label("name"), it.join("code", "role", "department", "workLocation", "status")) }
            "Employees"
        }
        module == "boq" -> {
            data.rows("documents").forEach { row(it.label("title"), it.join("status", "updated_at")) }
            "Bills of quantities"
        }
        module == "cutlist" -> {
            data.rows("projects").forEach { row(it.label("title"), it.label("updated_at")) }
            "Interior projects"
        }
        module == "marketplace" -> {
            row("Order requests", "", "/dashboard/marketplace/orders")
            data.rows("products").forEach { row(it.label("name"), it.join("seller", "category", "sku")) }
            "Marketplace"
        }
        module == "orders" -> {
            data.rows("orders").forEach { row(it.label("productName"), it.join("sellerName", "quantity", "currency", "total", "status")) }
            "Order requests"
        }
        module == "packages" -> {
            for (key in listOf("construction", "other")) {
                data.rows(key).forEach {
                    val rate = it.label("ratePerSqft")
                    val price = if (key == "construction" && rate.isNotBlank())
                        data.label("currency") + " " + rate + " / sq ft" else it.join("currency", "basePrice", "pricingBasis")
                    row(it.label("name"), listOf(it.join("code", "status"), price).filter { value -> value.isNotBlank() }.joinToString(" · "))
                }
            }
            "Quotation packages"
        }
        module == "operations" -> {
            val projects = data.optJSONObject("projects") ?: return null
            val detail = data.optJSONObject("detail") ?: return null
            val selected = data.label("requestedId")
            if (selected != route.substringAfter("?project=", "")) return null
            if (selected.isNotEmpty()) {
                val project = detail.optJSONObject("selected") ?: return null
                if (project.label("id") != selected) return null
                section(project.label("label").ifBlank { "Selected project" })
                detail.optJSONObject("summary")?.let {
                    fields(it, mapOf("progress" to "Progress", "blocked_tasks" to "Blocked tasks"))
                }
            }
            detail.optJSONArray("allSections")?.let { allowed ->
                for (i in 0 until allowed.length()) {
                    val entity = allowed.optString(i)
                    if (entity !in NativeDashboardPolicy.registers) continue
                    val company = entity in setOf("inventory_lots", "inventory_lot_costs", "inventory_counts",
                        "inventory_locations", "vendor_execution_profiles", "inspection_templates", "handover_templates")
                    val suffix = if (selected.isEmpty() || company) "" else "?project=$selected"
                    row(entity.replace('_', ' ').replaceFirstChar { it.uppercase() },
                        if (company) "Company register" else "", "/dashboard/operations/$entity$suffix")
                }
            }
            section("Projects")
            projects.rows("rows").forEach {
                row(it.label("label"), "", "/dashboard/operations?project=" + it.label("id"))
            }
            pager(data.optInt("page", 1), projects.optBoolean("has_more"), "/dashboard/operations")
            "Operations"
        }
        module in NativeDashboardPolicy.registers -> {
            if (data.label("entity") != module) return null
            val root = "/dashboard/operations/$module"
            val record = data.optJSONObject("row")
            val labels = listOf("title", "name", "number", "plan_number", "request_number", "label")
            fun caption(item: JSONObject) = labels.map { item.label(it) }.firstOrNull { it.isNotBlank() }
                ?: module.replace('_', ' ') + " · " + item.label("id").take(8)
            if (record != null) {
                if (route != root + "/" + record.label("id")) return null
                fields(record, mapOf("code" to "Code", "status" to "Status", "kind" to "Type",
                    "priority" to "Priority", "description" to "Description", "notes" to "Notes",
                    "planned_start" to "Planned start", "planned_end" to "Planned end",
                    "quantity" to "Quantity", "unit" to "Unit",
                    "completion_percentage" to "Completion (%)",
                    "created_at" to "Created", "updated_at" to "Updated"))
                caption(record)
            } else {
                if (route.substringBefore('?') != root) return null
                val result = data.optJSONObject("result") ?: return null
                val filter = data.label("project")
                if (filter != route.substringAfter("?project=", "").substringBefore('&')) return null
                result.rows("rows").forEach {
                    if (filter.isNotEmpty() && it.label("project_id") != filter) return null
                    row(caption(it), it.join("status", "priority", "kind", "quantity", "unit", "planned_end"),
                        root + "/" + it.label("id"), it.optInt("completion_percentage", -1))
                }
                val page = result.optInt("page", 1)
                pager(page, page * 25 < result.optInt("total"), root + if (filter.isEmpty()) "" else "?project=$filter")
                module.replace('_', ' ').replaceFirstChar { it.uppercase() }
            }
        }
        module == "reports" -> {
            val kinds = data.optJSONArray("allowedKinds") ?: return null
            val allowed = (0 until kinds.length()).map { kinds.optString(it) }.toSet()
            data.rows("saved").filter { it.label("kind") in allowed }.forEach {
                row(it.label("kind").replace('_', ' '), it.label("createdAt"))
            }
            "Saved reports"
        }
        module == "rates" -> {
            data.rows("rates").forEach {
                val price = listOf(it.label("ratePerSqft").takeIf { v -> v.isNotBlank() }?.let { v -> "$v / sq ft" }.orEmpty(),
                    it.join("unitPrice", "priceUnit")).filter { v -> v.isNotBlank() }.joinToString(" · ")
                row(it.label("name"), listOf(it.join("category", "status"), price, it.label("specification"))
                    .filter { v -> v.isNotBlank() }.joinToString(" · "))
            }
            "Construction rates"
        }
        module == "ratecard" -> {
            data.label("savedLengthUnit").takeIf { it.isNotBlank() }?.let { row("Length unit", it) }
            val saved = data.optJSONArray("saved")
            if (saved != null) {
                if (saved.length() > 0) section("Rate card items")
                for (i in 0 until saved.length()) {
                    val item = saved.optJSONObject(i) ?: continue
                    row(item.label("name").ifBlank { item.label("title").ifBlank { item.label("label") } },
                        item.join("category", "rate", "price", "unit"))
                }
            }
            "BOQ rate card"
        }
        module == "whatsapp" -> {
            data.rows("connections").forEach {
                row(it.label("name").ifBlank { "WhatsApp Business" }, it.join("phone", "status"))
            }
            "WhatsApp lines"
        }
        module == "settings" -> {
            data.optJSONObject("preferences")?.let { prefs ->
                section("Company preferences")
                fields(prefs, mapOf("currency" to "Currency", "timeZone" to "Time zone", "status" to "Status"))
                if (prefs.opt("connected") == true) row("ProPulse link", "Connected")
            }
            val sections = data.optJSONArray("sections")
            if (sections != null && sections.length() > 0) {
                section("Available sections")
                for (i in 0 until sections.length()) {
                    val text = sections.optString(i).trim()
                    if (text.isNotEmpty()) row(text.replace('_', ' ').replaceFirstChar { it.uppercase() })
                }
            }
            data.optJSONObject("notificationSettings")?.let {
                section("Notifications")
                row("Notification preferences", "Synced on phone")
            }
            "Settings"
        }
        else -> return null
    }
    return BusinessPage(title, entries, editable)
}
