package com.propulse.businessos.hybrid

import org.json.JSONObject

/** Only consume the scoped props returned by ModuleRuntime. No additional cache. */
internal object NativeProjects {
    private const val uuid = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"
    private val customer = Regex("/dashboard/customers/($uuid)")
    private val filtered = Regex("/dashboard/projects[?]customer=($uuid)")
    private val project = Regex("/dashboard/projects/($uuid)(?:/overview)?")
    private val identifier = Regex(uuid)
    fun clientId(route: String) = (customer.matchEntire(route) ?: filtered.matchEntire(route))?.groupValues?.get(1)
    fun module(route: String): String? = when {
        route == "/dashboard/customers" || route == "/dashboard/projects" || clientId(route) != null -> "projects"
        else -> project.matchEntire(route)?.let { "project-workspaces:" + it.groupValues[1] }
    }
    data class Item(val title: String, val description: String, val target: String)
    data class Page(val title: String, val items: List<Item>, val more: Boolean)
    private fun JSONObject.field(vararg names: String): String =
        names.firstNotNullOfOrNull { (opt(it) as? String)?.trim()?.takeIf(String::isNotEmpty) }.orEmpty()
    fun page(route: String, props: JSONObject, query: String, offset: Int): Page? {
        if (module(route) != "projects" || offset < 0) return null
        val clients = route == "/dashboard/customers"
        val expected = clientId(route)
        if (expected != null && props.field("clientId") != expected) return null
        val records = props.optJSONArray(if (clients) "customers" else "projects") ?: return null
        val items = mutableListOf<Item>()
        var skipped = 0
        val term = query.trim()
        for (i in 0 until records.length()) {
            val record = records.optJSONObject(i) ?: continue
            val id = record.field("id")
            if (!identifier.matches(id) || expected != null && record.field("customerId") != expected) continue
            val name = record.field("name", "projectName", "title").ifBlank { if (clients) "Customer" else "Project" }
            val detail = if (clients) listOf(record.field("companyName"), record.field("location"))
                else listOf(record.field("client"), record.field("location","city"), record.field("status","stage"))
            val description = detail.filter(String::isNotEmpty).joinToString(" · ")
            if (!name.contains(term, true) && !description.contains(term, true)) continue
            if (skipped++ < offset) continue
            val target = if (clients) "/dashboard/customers/$id" else "/dashboard/projects/$id"
            items.add(Item(name, description, target))
            if (items.size > 25) break
        }
        val title = if (clients) "Customers" else if (expected != null)
            props.field("clientName").ifBlank { "Customer" } + " · Projects" else "Projects"
        return Page(title, items.take(25), items.size > 25)
    }
    fun overview(route: String, props: JSONObject): List<Pair<String,String>>? {
        val id = project.matchEntire(route)?.groupValues?.get(1) ?: return null
        val record = props.optJSONObject("data")?.optJSONObject("project") ?: return null
        if (props.field("id") != id || record.field("id") != id) return null
        return listOf("Project" to record.field("name","projectName","title").ifBlank { "Project" },
            "Client" to record.field("client","clientName","customerName"),
            "Status" to record.field("status","stage"), "Location" to record.field("location","siteAddress","city"),
            "Started" to record.field("startDate","start_date"),
            "Target date" to record.field("endDate","end_date","targetDate")).filter { it.second.isNotEmpty() }
    }
}
