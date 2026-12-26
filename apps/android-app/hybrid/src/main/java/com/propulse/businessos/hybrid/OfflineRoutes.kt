package com.propulse.businessos.hybrid

/** Route aliases mirror the website's redirect-only pages. Never follow an
 * arbitrary HTTP redirect or grab every href from a user's document. */
internal object OfflineRoutes {
    private const val uuid="[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}"
    private const val document="operations/documents/(?:material_issue|inventory_movement|inspection|handover|work_order)/$uuid"
    private val media=Regex("/dashboard/(?:projects/$uuid/site/media/$uuid|finance/payment-proofs/$uuid/file|(?:quotations|billing|finance/requests|finance/invoices)/$uuid/pdf|$document/pdf)")
    fun cacheMedia(path:String,query:String?):Boolean =
        media.matches(path) && (query==null || path.endsWith("/pdf") &&
            (query=="view=1" || path.startsWith("/dashboard/quotations/") &&
                Regex("(?:view=1&)?version=[1-9][0-9]{0,8}|version=[1-9][0-9]{0,8}&view=1|view=1&_pdf=[1-9][0-9]{12}").matches(query)))
    fun printable(path:String)=path.endsWith("/preview") || path=="/dashboard/reports" ||
        path.startsWith("/dashboard/reports/") || path=="/dashboard/execution/cutlist" ||
        path.startsWith("/dashboard/execution/cutlist/") || path=="/dashboard/billing/gst-reports"
    fun documents(html:String):List<String> = link.findAll(html)
        .map { it.groupValues[1].replace("&amp;","&") }
        .filter { val path=it.substringBefore('?')
            path.endsWith("/pdf") && cacheMedia(path,if('?' in it)it.substringAfter('?') else null)
        }.distinct().take(10).toList()
    // Compare displayed content, ignoring per-request nonces, CSS and Next's
    // script payloads. This covers changes outside the recent-record sample.
    private val markup=Regex("""(?is)<(?:script|style)\b[^>]*>.*?</(?:script|style)>|<[^>]*>""")
    private val whitespace=Regex("""\s+""")
    fun displayText(html:String):String {
        val start=html.indexOf("<body",ignoreCase=true)
        val body=if(start<0)html else html.substring(start)
        return whitespace.replace(markup.replace(body," ")," ").trim()
    }
    private val release=Regex("""<html\b[^>]{0,8192}?\bdata-dpl-id="([a-zA-Z0-9_-]{1,160})"""", RegexOption.IGNORE_CASE)
    fun deployment(html:String)=release.find(html.take(9000))?.groupValues?.get(1)
    fun cacheDocument(html:String):Boolean {
        if(!html.contains("/_next/static/") || !html.contains("</html>") ||
            html.contains("NEXT_REDIRECT") || html.contains("NEXT_HTTP_ERROR_FALLBACK"))return false
        val text=displayText(html)
        return !text.contains("Unable to load this page") && !text.contains("Connection interrupted")
    }
    private val primary=listOf("/dashboard","/dashboard/crm/leads","/dashboard/quotations",
        "/dashboard/crm/leads?panel=add","/dashboard/projects","/dashboard/execution/boq","/dashboard/quotations/new","/dashboard/execution/boq/new",
        "/dashboard/whatsapp","/dashboard/finance","/dashboard/settings",
        "/dashboard/execution/cutlist","/dashboard/execution/cutlist/new","/dashboard/execution/cutlist/settings",
        "/dashboard/billing/new?kind=sales_invoice","/dashboard/billing/new?kind=purchase_bill")
    fun isPrimary(route:String)=route in primary
    fun priority(route:String)=primary.indexOf(route).takeIf { it>=0 }?:primary.size

    // Next can reference a page chunk only in the embedded Flight stream.
    private val assetTags=Regex("""(?:src|href)="(/_next/static/[^"]+)"""")
    private val chunks=Regex("""(?:^|["'])(?:/_next/)?(static/chunks/[a-zA-Z0-9_./%()@+~-]+[.](?:js|css)(?:[?][a-zA-Z0-9_=&.-]+)?)["']""")
    fun assets(html:String):Set<String> {
        val paths=assetTags.findAll(html).map { it.groupValues[1].replace("&amp;","&") }.toMutableSet()
        val stream=html.replace("\\\"","\"")
        chunks.findAll(stream).forEach { paths.add("/_next/"+it.groupValues[1]) }
        return paths
    }

    private val account=Regex("/dashboard/customers/($uuid)")
    private val gallery=Regex("/dashboard/website/$uuid")
    private val link=Regex("""<a\s[^>]{0,2048}?\bhref="(/dashboard[^"#]{0,480})(?:#[^"]*)?"""")
    private val project=Regex("/dashboard/projects/$uuid")
    private val detail=Regex(
        "/dashboard/(?:crm/leads/$uuid|projects/$uuid(?:/(?:timeline|milestones|overview|procurement|designs|documents|payments|labour|execution|team|checks|site))?"+
        "|quotations/$uuid/(?:preview|studio)|billing/(?:$uuid|new|labour|gst-reports)|reports/(?:[a-z_]+|snapshots/$uuid)"+
        "|finance/(?:contracts|payment_schedules|invoices|payments|requests|change_orders|payment_methods|tax_codes)(?:/(?:new|$uuid))?"+
        "|execution/cutlist/(?:new|settings|hardware|boards|labels|cutlist|$uuid/(?:cabinets|cutlist|hardware|boards|labels))"+
        "|catalog/$uuid|catalog/(?:items|categories|suppliers|units|materials)(?:/(?:new|$uuid))?"+
        "|marketplace/(?:orders|products)(?:/$uuid)?|company/team|employees/$uuid"+
        "|website/$uuid/(?:layout|settings)|execution/(?:boq|cutlist|purchase_orders)/$uuid"+
        "|$document/preview|operations/command/[a-z_]{3,60}"+
        "|operations/(?:stock|scope|materials|closure|work_packages)"+
        "|operations/(?:project_tasks|project_milestones|project_inspections|handover_records|project_snags|inventory_lots|material_issue_requests|inventory_transactions|execution_plans|execution_plan_revisions)(?:/$uuid)?)"
    )
    private val filters=setOf("industry","month","payment_page","tab","kind","page","view","predecessor","plan","status","section","activity","queue","range","lifecycle",
        "sort","priority","stage_id","source_id","branch_id","from","until","due","step","project","projectId",
        "revision_id","invoice_id","customer_id","contract","project_id","contract_id","period","customer","to","mode","group","package","floors","source","category")
    private val value=Regex("[a-zA-Z0-9_-]{1,64}")
    fun filter(name:String,values:List<String>):Boolean =
        values.size==1 && when(name) {
            "panel" -> values.first()=="add"
            "source" -> value.matches(values.first()) || Regex("lead:$uuid").matches(values.first())
            "open", "lead", "id", "connectionId", "contactId" -> Regex(uuid).matches(values.first())
            "waId" -> Regex("[1-9][0-9]{7,14}").matches(values.first())
            "version" -> values.first().toIntOrNull()?.let { it>0 }==true
            else -> name in filters && value.matches(values.first())
        }

    // Only these pages reconstruct selection from the full browser URL.
    fun editorShell(path:String,params:Map<String,String>):String? {
        val boq="/dashboard/execution/boq"
        val quote="/dashboard/quotations/new"
        if(params.any { !filter(it.key,listOf(it.value)) })return null
        if(path==boq && params.isNotEmpty() && params.keys.all { it in setOf("open","mode","project") }
            && (params["mode"]?: "view") in setOf("edit","view","new"))return boq
        if(path=="$boq/new" && params.keys.all { it=="project" })return boq
        if(path==quote && params.keys==setOf("lead"))return quote
        if(path=="/dashboard/execution/cutlist/new" && params.keys==setOf("source"))return path
        return null
    }

    fun resolve(route:String):String {
        val path=route.substringBefore('?').trimEnd('/')
        if(path=="/dashboard/crm/leads/new")return "/dashboard/crm/leads?panel=add"
        if(path=="/dashboard/site-projects" || path=="/dashboard/customers")return "/dashboard/projects"
        if(path.endsWith("/site") && project.matches(path.removeSuffix("/site")))
            return path.removeSuffix("/site")
        if(path=="/dashboard/execution/interior")return "/dashboard/execution/cutlist"
        if(gallery.matches(path))return "/dashboard/website"
        account.matchEntire(path)?.let { return "/dashboard/projects?customer="+it.groupValues[1] }
        return route
    }

    private val record=Regex("/dashboard/(?:projects/$uuid|crm/leads/$uuid|quotations/$uuid/studio|execution/cutlist/$uuid/(?:cutlist|cabinets)|finance/(?:contracts|payments|payment_schedules|invoices)/$uuid|billing/$uuid|catalog/$uuid|reports/(?:[a-z_-]+|snapshots/$uuid)|operations/command/[a-z_]{3,60})")
    // Index the actual links visible on register pages, including read-only
    // records that do not carry an edit descriptor in the workspace API.
    fun registerLinks(source:String,html:String):List<String>{
        val root=source.substringBefore('?')
        if(!root.startsWith("/dashboard/operations/") && root !in setOf("/dashboard/operations","/dashboard/catalog","/dashboard/reports","/dashboard/projects","/dashboard/crm/leads","/dashboard/quotations",
            "/dashboard/execution/cutlist","/dashboard/finance","/dashboard/finance/contracts",
            "/dashboard/finance/invoices","/dashboard/finance/payments","/dashboard/finance/payment_schedules"))return emptyList()
        if(root.startsWith("/dashboard/operations/command/"))return emptyList()
        return link.findAll(html).map { it.groupValues[1].replace("&amp;","&") }
            .filter { record.matches(it.substringBefore('?')) && (it.startsWith("$root/") ||
                root=="/dashboard/finance" && it.startsWith("/dashboard/billing/") ||
                root.startsWith("/dashboard/operations/") && !root.startsWith("/dashboard/operations/command/") && it.startsWith("/dashboard/operations/command/")) }
            .distinct().take(120).toList()
    }
    fun photos(html:String):List<String> = Regex("""(?:src|href)="(/dashboard/(?:projects/$uuid/site/media/$uuid|finance/payment-proofs/$uuid/file))"""")
        .findAll(html).map { it.groupValues[1] }.distinct().take(30).toList()

    // Only links actually rendered for this user, one level deep. Client
    // filters, external links, download/export and action URLs are excluded.
    fun related(source:String,html:String):List<String>{
        val path=source.substringBefore('?')
        val family=path.split('/').getOrNull(2)?:return emptyList()
        return link.findAll(html).map { it.groupValues[1].replace("&amp;","&") }
            .filter { target ->
                val next=target.substringBefore('?')
                val same=next==path && target!=source && '?' in target
                val child=detail.matches(next) && (
                    next.startsWith("/dashboard/$family/") ||
                    family=="finance" && next.startsWith("/dashboard/billing/") ||
                    family=="project-management" && next.startsWith("/dashboard/operations/")
                )
                (same||child) && (!project.matches(path)||next==path||next.startsWith("$path/"))
            }.distinct().take(10).toList()
    }
    fun sectionFor(path:String,links:List<Pair<String,String>>):String? {
        val resolved=resolve(path).substringBefore('?')
        val selected=links.filter { (_,url) ->
            val root=resolve(url).substringBefore('?')
            root!="/dashboard" && (resolved==root||resolved.startsWith("$root/"))
        }.maxByOrNull { it.second.length }
        if(selected!=null)return selected.first
        val fallback=when {
            resolved.startsWith("/dashboard/billing")->"Finance"
            resolved.startsWith("/dashboard/operations/") -> "Projects"
            resolved=="/dashboard" -> "Dashboard"
            else -> return null
        }
        return links.firstOrNull {it.first==fallback}?.first
    }
}
