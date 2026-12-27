package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import android.webkit.WebResourceResponse
import org.json.JSONObject

/** Bundled on validation builds and explicitly selected upgrade builds. Pages are shared React components, never cached HTML. */
internal object ModuleRuntime {
    val registers = setOf(
        "inventory_lots","inventory_lot_costs","inventory_movements","inventory_counts","material_issue_request_items","task_dependencies","subcontractor_work_order_costs","work_measurement_costs","project_execution_events","execution_plan_revisions",
        "project_execution_members","execution_plans","work_packages","project_milestones","project_tasks","inventory_locations","material_issue_requests","inventory_transactions","vendor_execution_profiles","subcontractor_work_orders","work_measurements","inspection_templates","project_inspections","project_snags","handover_templates","handover_records")
    private val routes = registers.associateBy { "/dashboard/operations/$it" } + mapOf(
        "/dashboard/operations" to "operations",
        "/dashboard/operations/stock" to "inventory_transactions",
        "/dashboard/execution/boq/pricing" to "ratecard",
        "/dashboard/pricing/construction" to "rates",
        "/dashboard/employees" to "employees",
        "/dashboard/marketplace/orders" to "orders",
        "/dashboard/marketplace" to "marketplace",
        "/dashboard/quotations/packages" to "packages",
        "/dashboard/quotations" to "quotations",
        "/dashboard" to "dashboard", "/dashboard/crm/leads" to "leads",
        "/dashboard/site-projects" to "projects",
        "/dashboard/projects" to "projects", "/dashboard/execution/boq" to "boq",
        "/dashboard/execution/interior" to "cutlist", "/dashboard/finance" to "finance",
        "/dashboard/reports" to "reports", "/dashboard/settings" to "settings",
        "/dashboard/whatsapp" to "whatsapp"
    )
    private val tools = Regex("/dashboard/execution/cutlist(/(settings|new|cutlist|hardware|boards|labels|[a-fA-F0-9-]{36}/(cabinets|cutlist|hardware|boards|labels)))?")
    private val hash = Regex("[a-f0-9]{64}")
    fun enabled(c:Context) = c.resources.getBoolean(R.bool.business_os_local_first)
    fun module(uri:Uri,indexed:Boolean=false):String? {
        if(indexed && uri.encodedPath==OperationAdminSources.RECOVERY_PATH)return if(uri.encodedQuery==null && uri.encodedFragment==null)OperationAdminSources.RECOVERY else null
        if(indexed && OperationAdminSources.routeFamily(uri))return OperationAdminSources.route(uri)?.module
        if(indexed && OperationStockWorkspaces.routeFamily(uri))return OperationStockWorkspaces.module(uri)
        if(indexed && uri.encodedPath==OperationStockBalances.PATH)return OperationStockBalances.route(uri)?.module
        if(indexed && OperationStructureWorkspaces.routeFamily(uri))return OperationStructureWorkspaces.module(uri)
        if(indexed && OperationPlanWorkspaces.chooser(uri))return OperationPlanWorkspaces.CHOOSER
        if(indexed && OperationInspectionWorkspaces.chooser(uri))return OperationInspectionWorkspaces.CHOOSER
        if(indexed && OperationSnagWorkspaces.chooser(uri))return OperationSnagWorkspaces.CHOOSER
        if(indexed && OperationInspectionWorkspaces.routeFamily(uri))return OperationInspectionWorkspaces.module(uri)
        if(indexed && OperationSnagWorkspaces.routeFamily(uri))return OperationSnagWorkspaces.module(uri)
        if(indexed && OperationHandoverWorkspaces.chooser(uri))return OperationHandoverWorkspaces.CHOOSER
        if(indexed && OperationPlanWorkspaces.routeFamily(uri))return OperationPlanWorkspaces.module(uri)
        if(indexed && OperationHandoverWorkspaces.routeFamily(uri))return OperationHandoverWorkspaces.module(uri)
        if(indexed && OperationWorkOrderWorkspaces.chooser(uri))return OperationWorkOrderWorkspaces.CHOOSER
        if(indexed && OperationWorkOrderWorkspaces.routeFamily(uri))return OperationWorkOrderWorkspaces.module(uri)
        if(indexed && OperationRequestWorkspaces.chooser(uri))return OperationRequestWorkspaces.CHOOSER
        if(indexed && OperationRequestWorkspaces.routeFamily(uri))return OperationRequestWorkspaces.module(uri)
        if(indexed && (OperationCreation.route(uri)!=null || ClosureWorkspace.project(uri)!=null))return "operations"
        if(indexed && uri.encodedPath=="/dashboard/crm/leads")return if(DirectoryQuery.accepts(uri))"leads" else null
        if(indexed && uri.encodedPath=="/dashboard/settings")return if(CompanySettingsSources.routePage(uri))"settings" else null
        if(QuotationDirectory.accepts(uri))return "quotations"
        BillingWorkspaces.module(uri)?.let { return it }
        ProjectWorkspaces.module(uri)?.let { return it }
        LeadWorkspaces.module(uri)?.let { return it }
        QuotationWorkspaces.module(uri)?.let { return it }
        OperationWorkspaces.module(uri)?.let { return it }
        val path = uri.encodedPath ?: return null
        if (path=="/dashboard/execution/cutlist/new" && uri.encodedFragment!=null) {
            val fragment=uri.encodedFragment.orEmpty()
            if (uri.encodedQuery!=null || !fragment.startsWith("local-") ||
                !NativeCallUiPolicy.validConnection(fragment.removePrefix("local-"))) return null
        }
        if(path.startsWith("/dashboard/projects/") && uri.encodedQuery==null){
            val parts=path.split('/')
            if(parts.size==5 && NativeCallUiPolicy.validConnection(parts[3]) && parts[4] in setOf("checks","execution"))return "sites"
            return null
        }
        if(path=="/dashboard/operations"){
            if(uri.queryParameterNames.any { it !in setOf("project","query","page") || uri.getQueryParameters(it).size!=1 })return null
            if("project" in uri.queryParameterNames && !NativeCallUiPolicy.validConnection(uri.getQueryParameter("project").orEmpty()))return null
            if(uri.getQueryParameter("query").orEmpty().length>100)return null
            if("page" in uri.queryParameterNames && (uri.getQueryParameter("page")?.toIntOrNull()?:0) !in 1..10)return null
            return "operations"
        }
        if (path.startsWith("/dashboard/operations/")) {
            val parts=path.split('/')
            val entity=parts.getOrNull(3) ?: return null
            if (entity !in registers) return null
            if (parts.size==5) return entity.takeIf { uri.encodedQuery==null && NativeCallUiPolicy.validConnection(parts[4]) }
            if (parts.size!=4) return null
            val names=uri.queryParameterNames
            if (names.any { it !in setOf("project","page") || uri.getQueryParameters(it).size!=1 }) return null
            if ("project" in names && !NativeCallUiPolicy.validConnection(uri.getQueryParameter("project").orEmpty())) return null
            if ("page" in names && (uri.getQueryParameter("page")?.toIntOrNull() ?: 0) !in 1..200) return null
            return entity
        }
        if (path=="/dashboard/customers" && uri.encodedQuery==null) return "projects"
        if (path.startsWith("/dashboard/customers/") && uri.encodedQuery==null) {
            val parts=path.split('/')
            if((parts.size==4 || parts.size==5 && parts[4]=="activity") &&
                NativeCallUiPolicy.validConnection(parts[3]))return "projects"
            return null
        }
        if (path=="/dashboard/crm/leads" && uri.encodedQuery in setOf("view=board","view=list")) return "leads"
        if(indexed && path=="/dashboard/marketplace/orders") {
            if(uri.encodedFragment!=null)return null
            for(key in uri.queryParameterNames) {
                val value=uri.getQueryParameter(key).orEmpty()
                if(uri.getQueryParameters(key).size!=1)return null
                when(key) {
                    "q" -> if(value.length>80 || value.any { it.isISOControl() })return null
                    "status" -> if(value !in setOf("requested","accepted","rejected"))return null
                    "page" -> if(value !in setOf("1","2","3","4"))return null
                    "order" -> if(!NativeCallUiPolicy.validConnection(value))return null
                    else -> return null
                }
            }
            return "orders"
        }
        if(path=="/dashboard/marketplace" && uri.encodedQuery!=null) {
            if(uri.queryParameterNames.any { it !in setOf("q","industry") || uri.getQueryParameters(it).size!=1 })return null
            val industry=uri.getQueryParameter("industry").orEmpty()
            if(industry.isNotEmpty() && !NativeCallUiPolicy.validConnection(industry))return null
            val search=uri.getQueryParameter("q").orEmpty()
            if(search.length>80 || search.any { it.isISOControl() })return null
            return "marketplace"
        }
        if(path.startsWith("/dashboard/reports/snapshots/")){
            val id=path.removePrefix("/dashboard/reports/snapshots/")
            return if(uri.encodedQuery==null && uri.encodedFragment==null && NativeCallUiPolicy.validConnection(id)) "reports" else null
        }
        if(path=="/dashboard/reports" && uri.encodedQuery!=null) {
            val names=uri.queryParameterNames
            if(names.any { it !in setOf("period","from","to","projectId") || uri.getQueryParameters(it).size!=1 })return null
            val period=uri.getQueryParameter("period") ?: "month"
            if(period !in setOf("today","week","month","quarter","year","custom"))return null
            val project=uri.getQueryParameter("projectId").orEmpty()
            if(project.isNotEmpty() && !NativeCallUiPolicy.validConnection(project))return null
            if("from" in names || "to" in names) {
                if(period!="custom")return null
                val iso=Regex("[0-9]{4}-[0-9]{2}-[0-9]{2}")
                if(!listOf("from","to").all { iso.matches(uri.getQueryParameter(it).orEmpty()) })return null
            }
            return "reports"
        }
        if (path=="/dashboard/billing/new") {
            if (uri.queryParameterNames!=setOf("kind") || uri.getQueryParameters("kind").size!=1) return null
            val fragment=uri.encodedFragment
            if (fragment!=null && (!fragment.startsWith("bill-") || !NativeCallUiPolicy.validConnection(fragment.removePrefix("bill-")))) return null
            return when(uri.getQueryParameter("kind")) {
                "purchase_bill" -> "expenses"
                "sales_invoice" -> "finance"
                else -> null
            }
        }
        if (path=="/dashboard/finance") {
            val names=uri.queryParameterNames
            if(names.any { uri.getQueryParameters(it).size!=1 })return null
            if("period" in names && uri.getQueryParameter("period") !in setOf("all","month","quarter","year"))return null
            val tab=uri.getQueryParameter("tab") ?: "invoices"
            return when(tab) {
                "invoices","expenses" -> {
                    if(names.any { it !in setOf("tab","period","q") })return null
                    val q=uri.getQueryParameter("q").orEmpty()
                    if(q.length>80 || q.any { it.isISOControl() })return null
                    if(tab=="expenses")"expenses" else "finance"
                }
                "gst" -> {
                    if(names.any { it !in setOf("tab","period","from","to") })return null
                    if("from" in names || "to" in names) {
                        val iso=Regex("[0-9]{4}-[0-9]{2}-[0-9]{2}")
                        if(!listOf("from","to").all { iso.matches(uri.getQueryParameter(it).orEmpty()) })return null
                    }
                    "gst"
                }
                "salaries" -> {
                    if(uri.encodedFragment!=null || names.any { it !in setOf("tab","period","month") })return null
                    if("month" in names && !Regex("[0-9]{4}-(0[1-9]|1[0-2])").matches(uri.getQueryParameter("month").orEmpty()))return null
                    "salaries"
                }
                "payments" -> {
                    if(names.any { it !in setOf("tab","contract_id","payment_page","period") })return null
                    val contract=uri.getQueryParameter("contract_id").orEmpty()
                    if (contract.isNotEmpty() && !NativeCallUiPolicy.validConnection(contract)) return null
                    if ("payment_page" in names && (uri.getQueryParameter("payment_page")?.toIntOrNull() ?: 0) !in 1..200) return null
                    "payments"
                }
                else -> null
            }
        }
        if (path=="/dashboard/projects" && uri.encodedQuery!=null) {
            if (uri.queryParameterNames!=setOf("customer") || uri.getQueryParameters("customer").size!=1) return null
            return if (NativeCallUiPolicy.validConnection(uri.getQueryParameter("customer").orEmpty())) "projects" else null
        }
        if (path=="/dashboard/whatsapp" && uri.encodedQuery!=null) {
            val names=uri.queryParameterNames
            if (names.any { it !in setOf("tab","connectionId","waId","contactId") || uri.getQueryParameters(it).size!=1 }) return null
            if (uri.getQueryParameter("tab") !in listOf(null,"inbox","chats","calling")) return null
            if (!NativeCallUiPolicy.validConnection(uri.getQueryParameter("connectionId").orEmpty())) return null
            if ("waId" in names && !NativeCallUiPolicy.validNumber(uri.getQueryParameter("waId").orEmpty())) return null
            if ("contactId" in names && !NativeCallUiPolicy.validConnection(uri.getQueryParameter("contactId").orEmpty())) return null
            return "whatsapp"
        }
        if (path in setOf("/dashboard/execution/boq","/dashboard/execution/boq/new") && uri.encodedQuery!=null) {
            val names=uri.queryParameterNames
            if (names.any { it !in setOf("open","mode","project") || uri.getQueryParameters(it).size!=1 }) return null
            if (uri.getQueryParameter("mode") !in listOf(null,"new","edit","view")) return null
            if (names.any { it!="mode" && !NativeCallUiPolicy.validConnection(uri.getQueryParameter(it).orEmpty()) }) return null
            if ("open" in names && (path.endsWith("/new") || uri.getQueryParameter("mode")=="new")) return null
            return "boq"
        }
        if (path in setOf("/dashboard/execution/cutlist","/dashboard/execution/cutlist/new") && uri.encodedQuery!=null) {
            val key=if (path.endsWith("/new")) "source" else "project"
            if (uri.queryParameterNames!=setOf(key) || uri.getQueryParameters(key).size!=1) return null
            val source=uri.getQueryParameter(key).orEmpty()
            return if (NativeCallUiPolicy.validConnection(source.removePrefix("lead:"))) "cutlist" else null
        }
        if (uri.encodedQuery != null) return null
        if (tools.matches(path)) return "cutlist"
        if (path == "/dashboard/execution/boq/new") return "boq"
        return routes[path]
    }

    internal fun salaryPage(props:JSONObject,uri:Uri):Boolean {
        if(module(uri)!="salaries" || props.opt("canPayments")!=true || props.optString("tab")!="salaries")return false
        val ledger=props.optJSONObject("ledger")?:return false
        val selected=ledger.optString("selected")
        return ledger.optJSONArray("rows")!=null && Regex("[0-9]{4}-(0[1-9]|1[0-2])").matches(selected) &&
            (uri.getQueryParameter("month")?:selected)==selected
    }

    fun projectFilter(entity:String,uri:Uri)=if(entity in setOf("inventory_lots","inventory_lot_costs","inventory_counts","inventory_locations","vendor_execution_profiles","inspection_templates","handover_templates"))null else uri.getQueryParameter("project")

    fun executionPage(props:JSONObject,uri:Uri):JSONObject? {
        val project=uri.getQueryParameter("project").orEmpty()
        val query=uri.getQueryParameter("query").orEmpty().trim()
        val page=uri.getQueryParameter("page")?.toIntOrNull()?:1
        val list=props.getJSONArray("options")
        val rows=(0 until list.length()).map {list.getJSONObject(it)}
        if(project.isNotEmpty() && rows.none { it.getString("id")==project })return null
        val matches=rows.filter { it.getString("label").contains(query,true) }
        val start=(page-1)*25
        if(page>1 && start>=matches.size)return null
        val details=props.getJSONArray("details")
        val detail=if(project.isEmpty())props.getJSONObject("empty") else
            (0 until details.length()).map { details.getJSONObject(it) }.singleOrNull {
                it.getString("id")==project && it.getJSONObject("selected").getString("id")==project
            } ?: return null
        return JSONObject().put("projects",JSONObject().put("rows",org.json.JSONArray(matches.drop(start).take(25)))
            .put("has_more",matches.size>start+25)).put("requestedId",project).put("query",query).put("page",page).put("detail",detail)
    }

    fun registerPage(props:JSONObject,uri:Uri,projected:Int?=null):JSONObject? {
        val entity=module(uri) ?: return null
        if (entity !in registers || props.optString("entity")!=entity) return null
        val list=props.getJSONArray("records")
        val id=uri.pathSegments.getOrNull(3)
        val project=projectFilter(entity,uri)
        val rows=(0 until list.length()).map { list.getJSONObject(it) }
        val out=JSONObject().put("entity",entity)
        if(entity=="inventory_transactions")props.optJSONObject("actions")?.optJSONArray("stock")?.let {actions->
            require(actions.length()<=OperationStockSources.operations.size && (0 until actions.length()).all {actions.optString(it) in OperationStockSources.operations} && (0 until actions.length()).map {actions.getString(it)}.distinct().size==actions.length())
            out.put("actions",JSONObject().put("stock",org.json.JSONArray(actions.toString())))
        }
        if(entity=="project_snags")props.optJSONObject("actions")?.optJSONArray("snag")?.let {actions->
            require(actions.length()<=OperationSnagSources.operations.size && (0 until actions.length()).all {actions.optString(it) in OperationSnagSources.operations} && (0 until actions.length()).map {actions.getString(it)}.distinct().size==actions.length())
            out.put("actions",JSONObject().put("snag",org.json.JSONArray(actions.toString())))
        }
        if (id!=null) {
            val row=rows.singleOrNull { it.optString("id")==id } ?: return null
            if(entity==OperationWorkspaces.ENTITY)out.put("milestoneProgress",OperationWorkspaces.canOpen(props,row))
            val actions=JSONObject()
            for(type in OperationWorkspaces.actionsForEntity(entity))actions.put(type.flag,OperationWorkspaces.canOpen(props,row,type.action))
            if(actions.length()>0)out.put("actions",actions)
            return out.put("row",row)
        }
        val matches=rows.filter { project==null || it.optString("project_id")==project }
        val page=uri.getQueryParameter("page")?.toIntOrNull() ?: 1
        val offset=(page-1)*25
        val total=projected?:matches.size
        if (offset>=total && (page>1 || project!=null)) return null
        return out.put("project",project).put("result",JSONObject().put("total",total)
            .put("page",page).put("rows",org.json.JSONArray(matches.drop(if(projected==null)offset else 0).take(25))))
    }

    fun selectSite(props:JSONObject,id:String):JSONObject? {
        val projects=props.getJSONArray("projects")
        val project=(0 until projects.length()).map { projects.getJSONObject(it) }.singleOrNull { it.optString("id")==id } ?: return null
        val site=JSONObject().put("role",project.getString("role")).put("stage",project.getString("stage"))
        for (name in listOf("reports","checks")){
            val rows=props.getJSONArray(name)
            site.put(name,org.json.JSONArray((0 until rows.length()).map { rows.getJSONObject(it) }.filter { it.optString("project_id")==id }))
        }
        return JSONObject().put("project",project).put("site",site)
    }

    fun receiptPage(ledger:JSONObject,uri:Uri,projected:Int?=null):Boolean {
        if(module(uri)!="payments") return false
        val selected=uri.getQueryParameter("contract_id").orEmpty()
        val contracts=ledger.getJSONArray("contracts")
        if(selected.isNotEmpty() && (0 until contracts.length()).none { contracts.getJSONObject(it).optString("id")==selected })return false
        val page=uri.getQueryParameter("payment_page")?.toIntOrNull() ?: 1
        val payments=ledger.getJSONArray("payments")
        val rows=(0 until payments.length()).map { payments.getJSONObject(it) }
        if(selected.isNotEmpty() && rows.any { !it.has("contract_id") })return false
        val filtered=rows.filter { selected.isEmpty() || it.optString("contract_id")==selected }
        val offset=(page-1)*25
        val total=projected?:filtered.size
        if(page>1 && offset>=total)return false
        ledger.put("payments",org.json.JSONArray(filtered.drop(if(projected==null)offset else 0).take(25)))
            .put("selected",selected).put("safePage",page).put("total",total)
        return true
    }

    fun filterProjects(props:JSONObject,customer:String):Boolean {
        val list=props.getJSONArray("projects")
        val matches=(0 until list.length()).map { list.getJSONObject(it) }.filter { it.optString("customerId")==customer }
        val customers=props.getJSONArray("customers")
        val selected=(0 until customers.length()).map { customers.getJSONObject(it) }.find { it.optString("id")==customer }
        if (selected==null && matches.isEmpty()) return false
        val name=selected?.optString("name")?.takeIf { it.isNotBlank() } ?: matches.firstOrNull()?.optString("client")
        props.put("projects",org.json.JSONArray(matches)).put("clientId",customer).put("clientName",name.orEmpty().ifBlank { "Client" })
        return true
    }

    fun quotationChanged(c:Context,owner:String,menu:String,id:String) {
        if(!enabled(c))return
        runCatching { QuotationRefresh.changed(c,owner,"editor:$owner:$menu:quotation-options",id) }
    }
    fun leadChanged(c:Context,owner:String,menu:String,id:String) {
        if(!enabled(c))return
        runCatching {OperationRefresh.changedLead(c,owner,"editor:$owner:$menu:quotation-options",id)}
    }
    fun operationChanged(c:Context,owner:String,menu:String,id:String,project:String,action:String=OperationWorkspaces.ACTION) {
        if(!enabled(c))return
        runCatching {OperationRefresh.changed(c,owner,"editor:$owner:$menu:quotation-options",id,project,action)}
    }
    fun operationCreated(c:Context,owner:String,menu:String,row:JSONObject) {
        if(!enabled(c))return
        runCatching {OperationRefresh.created(c,owner,"editor:$owner:$menu:quotation-options",row)}
    }
    fun operationRequestChanged(c:Context,owner:String,menu:String,projectId:String) {
        if(!enabled(c))return
        runCatching {OperationRefresh.changedRequest(c,owner,"editor:$owner:$menu:quotation-options",projectId)}
    }
    fun operationWorkOrderChanged(c:Context,owner:String,menu:String,projectId:String) {
        if(!enabled(c))return
        runCatching {OperationRefresh.changedWorkOrder(c,owner,"editor:$owner:$menu:quotation-options",projectId)}
    }
    fun operationStructureChanged(c:Context,owner:String,menu:String,projectId:String) {
        if(!enabled(c))return
        runCatching {OperationRefresh.changedStructure(c,owner,"editor:$owner:$menu:quotation-options",projectId)}
    }
    fun operationPlanChanged(c:Context,owner:String,menu:String,projectId:String) {
        if(!enabled(c))return
        runCatching {OperationRefresh.changedPlan(c,owner,"editor:$owner:$menu:quotation-options",projectId)}
    }
    fun operationStockChanged(c:Context,owner:String,menu:String,projectId:String?) {
        if(!enabled(c))return
        runCatching {OperationRefresh.changedStock(c,owner,"editor:$owner:$menu:quotation-options",projectId)}
    }
    fun operationInspectionChanged(c:Context,owner:String,menu:String,projectId:String) {
        if(!enabled(c))return
        runCatching {OperationRefresh.changedInspection(c,owner,"editor:$owner:$menu:quotation-options",projectId)}
    }
    fun operationSnagChanged(c:Context,owner:String,menu:String,projectId:String) {
        if(!enabled(c))return
        runCatching {OperationRefresh.changedSnag(c,owner,"editor:$owner:$menu:quotation-options",projectId)}
    }
    fun operationHandoverChanged(c:Context,owner:String,menu:String,projectId:String) {
        if(!enabled(c))return
        runCatching {OperationRefresh.changedHandover(c,owner,"editor:$owner:$menu:quotation-options",projectId)}
    }
    fun projectScheduleChanged(c:Context,owner:String,menu:String,projectId:String) {
        if(!enabled(c))return
        runCatching {OperationRefresh.changedProject(c,owner,"editor:$owner:$menu:quotation-options",projectId)}
    }
    fun projectGateChanged(c:Context,owner:String,menu:String,projectId:String) =
        projectScheduleChanged(c,owner,menu,projectId)
    internal fun available(menu:org.json.JSONArray):Set<String> {
        val allowed = mutableSetOf<String>()
        for (i in 0 until menu.length()) {
            val item = menu.getJSONObject(i)
            routes[item.optString("href")]?.let { allowed.add(it) }
            val children = item.optJSONArray("children") ?: continue
            for (j in 0 until children.length()) routes[children.getJSONObject(j).optString("href")]?.let { allowed.add(it) }
        }
        if ("finance" in allowed) allowed.addAll(listOf("expenses","payments","gst","salaries"))
        if("operations" in allowed)allowed.addAll(registers)
        if ("projects" in allowed) {
            allowed.add("sites")
            allowed.addAll(registers)
        }
        for(entity in OperationStructureSources.entities)if(entity in allowed)allowed.add(OperationStructureWorkspaces.directory(entity))
        if("execution_plans" in allowed || "execution_plan_revisions" in allowed)allowed.add(OperationPlanWorkspaces.DIRECTORY)
        if("inventory_transactions" in allowed)allowed.add(OperationStockWorkspaces.DIRECTORY)
        if("project_inspections" in allowed)allowed.add(OperationInspectionWorkspaces.DIRECTORY)
        if("project_snags" in allowed)allowed.add(OperationSnagWorkspaces.DIRECTORY)
        if("handover_records" in allowed)allowed.add(OperationHandoverWorkspaces.DIRECTORY)
        if("material_issue_requests" in allowed)allowed.add(OperationRequestWorkspaces.DIRECTORY)
        if("subcontractor_work_orders" in allowed)allowed.add(OperationWorkOrderWorkspaces.DIRECTORY)
        return allowed
    }

    fun refresh(c:Context,active:()->Boolean,priority:Uri?=null) {
        if (!enabled(c) || !active()) return
        val owner = ChatFiles.scope(c)
        val base = QuotationRuntime.key(c) ?: return
        val session=LocalWork.session(c)
        var authenticationDenied=false
        fun current() = !authenticationDenied && active() && owner == ChatFiles.scope(c) && base == QuotationRuntime.key(c) && session==LocalWork.session(c) && PhoneSync.enabled(c,owner)
        val snapshot = LocalWork.read(c,"snapshot")
        if (snapshot.optString("scope") != owner) return
        val allowed=available(snapshot.getJSONArray("menu"))
        val changes=runCatching { QuotationRefresh.snapshot(c,owner,base) }.getOrDefault(JSONObject())
        val operationChanges=runCatching {OperationRefresh.snapshot(c,owner,base)}.getOrDefault(JSONObject())
        val domainChanges=runCatching { DomainFeedSync.snapshot(c,owner) }.getOrDefault(JSONObject())
        val attempted=mutableSetOf<String>()
        val refreshed=mutableSetOf<String>()
        fun refreshOne(name:String,force:Boolean=false) {
            if (!current() || name in attempted) return
            val key = "$base:module:$name"
            val hint=QuotationRefresh.token(changes,name)
            val operationHint=OperationRefresh.token(operationChanges,name)
            val domainHint=DomainFeedSync.pendingTokenForModule(domainChanges,name)
            fun acknowledged() {
                if(!current())return
                refreshed.add(name)
                if(OperationStockWorkspaces.id(name)!=null || OperationStockBalances.id(name)!=null)runCatching {OperationStockWorkspaces.remember(c,base,name,::current)}
                runCatching { QuotationRefresh.acknowledge(c,owner,base,name,hint) }
                runCatching {OperationRefresh.acknowledge(c,owner,base,name,operationHint)}
                runCatching { DomainFeedSync.acknowledgeModule(c,owner,name,domainHint) }
            }
            var observed:JSONObject?=null
            try {
                val prior = LocalWork.header(c,key)
                observed=prior
                val now = System.currentTimeMillis()
                if (!force && hint==null && operationHint==null && domainHint==null && now-prior.optLong("verified") in 0L..120000L) return
                attempted.add(name)
                val version = prior.optString("version").takeIf { hash.matches(it) && prior.optString("module")==name && prior.optString("mobileScope")==owner } ?: ""
                if (!current()) return
                val api = NativeCallApi(c,"")
                // Check for a changed version before reading and sending the
                // revision list. Older POST endpoints reject this body with 400.
                val response = try {
                    val probe=if(version.isEmpty())null else try {
                        api.module(owner,name,version,ModuleFeed.request(JSONObject().put("probe",true).put("blockSize",64),prior,owner,name,version))
                    }catch(failure:NativeCallApi.Failure){
                        if(failure.status!=400)throw failure
                        null
                    }
                    if(!current())return
                    if(probe?.opt("changed")==true)require(!probe.has("checkpoint")) {"A changed-only probe cannot advance the checkpoint"}
                    if(probe!=null && (ModuleFeed.retired(probe,prior,owner,name) ||
                        probe.has("feedReset") && probe.optJSONObject("options")!=null || probe.getString("version")==version))probe
                    else {
                        val header=if(version.isEmpty()) JSONObject() else LocalWork.header(c,key,true)
                        if(version.isNotEmpty() && !ModuleFeed.same(prior,header))return
                        if(!current())return
                        val full=ModuleFeed.request(ModuleChanges.inventory(header),prior,owner,name,version)
                        val blocks=ModuleChanges.compact(full,probe)
                        val compact=if(blocks===full)full else ModuleFeed.request(blocks,prior,owner,name,version)
                        try { api.module(owner,name,version,compact) }
                        catch(e:NativeCallApi.Failure){
                            if(compact===full || e.status !in setOf(400,409) || !current())throw e
                            api.module(owner,name,version,full)
                        }
                    }
                } catch (failure:NativeCallApi.Failure) {
                    if (failure.status != 405 || !current()) throw failure
                    api.module(owner,name,version)
                }
                if (!current()) return
                if(ModuleFeed.retired(response,prior,owner,name)) {
                    if(LocalWork.retireModule(c,key,prior,::current)) {
                        acknowledged()
                        OfflineGrant.invalidated?.invoke(name)
                    }
                    return
                }
                ModuleFeed.validate(response,owner,name,version)
                val next = response.getString("version")
                require(hash.matches(next) && response.getString("mobileScope")==owner)
                val lease = OfflineGrant.duration(name,response.optLong("offlineSeconds",-1))
                val shorter=OfflineGrant.shortened(prior.optLong("verified"),prior.optLong("leaseMs",OfflineGrant.DAY),now,lease)
                val accessKey=when {
                    name==OperationAdminSources.RECOVERY -> "operationAdminRecovery"
                    OperationAdminSources.module(name)!=null -> "operationAdminAccess"
                    name==OperationStockWorkspaces.DIRECTORY -> "stockScopeAccess"
                    OperationStockWorkspaces.id(name)!=null -> "operationStockAccess"
                    OperationStockBalances.id(name)!=null -> "stockBalanceAccess"
                    OperationStructureWorkspaces.directoryEntity(name)!=null -> "structureProjectAccess"
                    OperationStructureWorkspaces.id(name)!=null -> "operationStructureAccess"
                    name==OperationPlanWorkspaces.DIRECTORY -> "planProjectAccess"
                    name==OperationInspectionWorkspaces.DIRECTORY -> "inspectionProjectAccess"
                    name==OperationSnagWorkspaces.DIRECTORY -> "snagProjectAccess"
                    name==OperationHandoverWorkspaces.DIRECTORY -> "handoverProjectAccess"
                    OperationPlanWorkspaces.id(name)!=null -> "operationPlanAccess"
                    OperationInspectionWorkspaces.id(name)!=null -> "operationInspectionAccess"
                    OperationSnagWorkspaces.id(name)!=null -> "operationSnagAccess"
                    OperationHandoverWorkspaces.id(name)!=null -> "operationHandoverAccess"
                    name==OperationRequestWorkspaces.DIRECTORY -> "requestProjectAccess"
                    name==OperationWorkOrderWorkspaces.DIRECTORY -> "workOrderProjectAccess"
                    OperationRequestWorkspaces.id(name)!=null -> "operationRequestAccess"
                    OperationWorkOrderWorkspaces.id(name)!=null -> "operationWorkOrderAccess"
                    ProjectWorkspaces.id(name)!=null -> "projectAccess"
                    LeadWorkspaces.id(name)!=null -> "leadAccess"
                    QuotationWorkspaces.id(name)!=null -> "quotationAccess"
                    OperationWorkspaces.id(name)!=null -> "operationAccess"
                    else -> ""
                }
                val accessChanged=shorter || ((name=="reports" || BillingWorkspaces.id(name)!=null) && version.isNotEmpty() && version!=next) || accessKey.isNotEmpty() && prior.optJSONObject(accessKey)!=null &&
                    prior.optJSONObject(accessKey).toString()!=response.optJSONObject("options")?.optJSONObject("props")?.optJSONObject("access")?.toString()
                fun revokeIfChanged() {
                    val lostProject=name=="cutlist" && version.isNotEmpty() && runCatching {
                        val confirmed=LocalWork.header(c,key)
                        val was=prior.optJSONArray("directoryIds")
                        val nowIds=confirmed.optJSONArray("directoryIds")
                        val available=if(nowIds==null) emptySet<String>() else (0 until nowIds.length()).map { nowIds.getString(it) }.toSet()
                        (prior.optBoolean("cutlistEdit") && !confirmed.optBoolean("cutlistEdit")) ||
                            was==null || (0 until was.length()).any { was.getString(it) !in available }
                    }.getOrDefault(true)
                    if(accessChanged || lostProject)OfflineGrant.invalidated?.invoke(name)
                }
                if(ModuleFeed.unchanged(response,version)) {
                    if(current()) {
                        val renewed=LocalWork.renew(c,key,prior,now,lease,response,::current)
                        val confirmed=LocalWork.header(c,key)
                        if(renewed && confirmed.optString("version")==next && confirmed.optLong("verified")>=now) {
                            if(shorter)OfflineGrant.invalidated?.invoke(name)
                            acknowledged()
                        }
                    }
                    return
                }
                if(version.isNotEmpty()) {
                    val applied=LocalWork.applyModule(c,key,prior,response,now,lease,::current)
                    if(applied!=null) {
                        if(applied) {
                            acknowledged()
                            revokeIfChanged()
                        }
                        return
                    }
                }
                val previous=if(version.isEmpty()) JSONObject() else LocalWork.read(c,key)
                if(version.isNotEmpty() && previous.optString("version")!=version)return
                val value = ModuleChanges.apply(previous,response)
                require(value.getString("mobileScope")==owner && value.getJSONObject("options").getString("module")==name)
                if (current() && LocalWork.saveModule(c,key,prior,value,now,lease,::current)) {
                    acknowledged()
                    revokeIfChanged()
                }
            } catch (e:NativeCallApi.Failure) {
                if (e.apiResponse && e.status in listOf(401,403,404) && current()){
                    // A late denied request cannot erase a newer authorized
                    // projection installed while that request was in flight.
                    val expected=observed
                    val retired=expected!=null && runCatching {LocalWork.retireModule(c,key,expected,::current)}.getOrDefault(false)
                    if(retired || e.status==401)OfflineGrant.invalidated?.invoke(name)
                }
                if (e.status==401) { authenticationDenied=true; return }
            } catch (_:Exception) { /* Keep the last verified snapshot until its lease expires. */ }
        }
        var projectRows:org.json.JSONArray?=null
        var leadRows:org.json.JSONArray?=null
        var quotationRows:org.json.JSONArray?=null
        val operationRows=mutableMapOf<String,JSONObject>()
        // Opening a current record should not wait for a large background
        // cursor to reach it. Refresh its parent membership before its detail.
        val requested=priority?.let { module(it,true) }
        if("inventory_transactions" in allowed) {
            if(requested?.let(OperationStockWorkspaces::id)!=null)refreshOne(requested)
            requested?.let(OperationStockBalances::id)?.let {page->
                refreshOne(page.module)
                page.projectId?.let {refreshOne(OperationStockSources.module(it))}
            }
            if(requested==OperationStockWorkspaces.CHOOSER)refreshOne(OperationStockWorkspaces.DIRECTORY)
        }
        if(requested==OperationAdminSources.RECOVERY || requested?.let(OperationAdminSources::module)!=null || runCatching {OperationAdminDrafts.scopes(c,owner).isNotEmpty()}.getOrDefault(false))refreshOne(OperationAdminSources.RECOVERY)
        if(requested?.let(OperationAdminSources::module)!=null)refreshOne(requested)
        runCatching {
            val names=OperationAdminDrafts.scopes(c,owner).map {it.module}.sorted()
            val cursorKey="$base:operation-admin-cursor";val cursor=LocalWork.read(c,cursorKey).optString("after")
            for(name in (names.filter {it>cursor}+names.filter {it<=cursor}).take(12)){if(!current())return;refreshOne(name);if(current())LocalWork.save(c,cursorKey,JSONObject().put("after",name))}
        }
        requested?.let(OperationStructureWorkspaces::id)?.let {if(it.first in allowed)refreshOne(requested)}
        if(requested!=null && requested in allowed && OperationStructureWorkspaces.directoryEntity(requested)!=null)refreshOne(requested)
        if(("execution_plans" in allowed || "execution_plan_revisions" in allowed) && requested?.let(OperationPlanWorkspaces::id)!=null)refreshOne(requested)
        if("project_inspections" in allowed && requested?.let(OperationInspectionWorkspaces::id)!=null)refreshOne(requested)
        if("project_snags" in allowed && requested?.let(OperationSnagWorkspaces::id)!=null)refreshOne(requested)
        if("handover_records" in allowed && requested?.let(OperationHandoverWorkspaces::id)!=null)refreshOne(requested)
        if("material_issue_requests" in allowed && requested?.let(OperationRequestWorkspaces::id)!=null)refreshOne(requested)
        if("subcontractor_work_orders" in allowed && requested?.let(OperationWorkOrderWorkspaces::id)!=null)refreshOne(requested)
        if(OperationPlanWorkspaces.DIRECTORY in allowed && requested==OperationPlanWorkspaces.CHOOSER)refreshOne(OperationPlanWorkspaces.DIRECTORY)
        if(OperationInspectionWorkspaces.DIRECTORY in allowed && requested==OperationInspectionWorkspaces.CHOOSER)refreshOne(OperationInspectionWorkspaces.DIRECTORY)
        if(OperationSnagWorkspaces.DIRECTORY in allowed && requested==OperationSnagWorkspaces.CHOOSER)refreshOne(OperationSnagWorkspaces.DIRECTORY)
        if(OperationHandoverWorkspaces.DIRECTORY in allowed && requested==OperationHandoverWorkspaces.CHOOSER)refreshOne(OperationHandoverWorkspaces.DIRECTORY)
        if(OperationRequestWorkspaces.DIRECTORY in allowed && requested==OperationRequestWorkspaces.CHOOSER)refreshOne(OperationRequestWorkspaces.DIRECTORY)
        if(OperationWorkOrderWorkspaces.DIRECTORY in allowed && requested==OperationWorkOrderWorkspaces.CHOOSER)refreshOne(OperationWorkOrderWorkspaces.DIRECTORY)
        val parent=when {
            requested==null -> null
            requested==OperationStockWorkspaces.CHOOSER || OperationStockWorkspaces.id(requested)!=null || OperationStockBalances.id(requested)!=null -> null
            OperationStructureWorkspaces.id(requested)!=null || OperationStructureWorkspaces.directoryEntity(requested)!=null -> null
            BillingWorkspaces.id(requested)!=null -> "finance"
            requested==OperationPlanWorkspaces.CHOOSER || OperationPlanWorkspaces.id(requested)!=null -> null
            requested==OperationInspectionWorkspaces.CHOOSER || OperationInspectionWorkspaces.id(requested)!=null -> null
            requested==OperationAdminSources.RECOVERY || OperationAdminSources.module(requested.orEmpty())!=null -> null
            requested==OperationSnagWorkspaces.CHOOSER || OperationSnagWorkspaces.id(requested)!=null -> null
            requested==OperationHandoverWorkspaces.CHOOSER || OperationHandoverWorkspaces.id(requested)!=null -> null
            requested==OperationRequestWorkspaces.CHOOSER || OperationRequestWorkspaces.id(requested)!=null -> null
            requested==OperationWorkOrderWorkspaces.CHOOSER || OperationWorkOrderWorkspaces.id(requested)!=null -> null
            ProjectWorkspaces.id(requested)!=null -> "projects"
            LeadWorkspaces.id(requested)!=null -> "leads"
            QuotationWorkspaces.id(requested)!=null -> "quotations"
            OperationWorkspaces.id(requested)!=null -> requireNotNull(OperationWorkspaces.forModule(requested)).entity
            else -> requested
        }
        if(parent!=null && parent in allowed && current()) {
            fun member(name:String)=runCatching {
                BillingWorkspaces.id(name)?.let { return@runCatching BillingWorkspaces.header(c,base,owner)?.optJSONObject("billingIndex")?.has(it)==true }
                ProjectWorkspaces.id(name)?.let { return@runCatching ProjectWorkspaces.member(c,base,owner,it) }
                LeadWorkspaces.id(name)?.let { return@runCatching LeadWorkspaces.member(c,base,owner,it) }
                QuotationWorkspaces.id(name)?.let { return@runCatching QuotationWorkspaces.member(c,base,owner,it) }
                OperationWorkspaces.id(name)?.let { return@runCatching OperationWorkspaces.member(c,base,owner,it,action=requireNotNull(OperationWorkspaces.forModule(name)).action) }
                false
            }.getOrDefault(false)
            val detail=requested?.takeIf { it!=parent }
            refreshOne(parent,detail!=null && (OperationWorkspaces.id(detail)!=null || !member(detail)))
            if(parent in OperationWorkspaces.entities && current())runCatching {
                operationRows[parent]=reconcileOperations(c,base,owner,::current,parent)
            }
            if(detail!=null && current() && member(detail)) {
                refreshOne(detail)
            }
        }
        for(name in allowed) {
            if(!current())return
            refreshOne(name)
            if(name=="projects" && current())projectRows=runCatching { reconcileProjects(c,base,owner,::current) }.getOrNull()
            if(name=="leads" && current())leadRows=runCatching { reconcileLeads(c,base,owner,::current) }.getOrNull()
            if(name=="quotations" && current())quotationRows=runCatching { reconcileQuotations(c,base,owner,::current) }.getOrNull()
            if(name in OperationWorkspaces.entities && current())runCatching {
                operationRows[name]=reconcileOperations(c,base,owner,::current,name)
            }
        }
        if("finance" in allowed && current())runCatching {
            val index=BillingWorkspaces.header(c,base,owner)?.getJSONObject("billingIndex")?:return@runCatching
            val key="$base:billing-sync"
            val cursor=LocalWork.read(c,key)
            val previous=cursor.optJSONObject("index")?:JSONObject()
            for(id in previous.keys().asSequence()) {
                if(!current())return
                val name=BillingWorkspaces.PREFIX+id
                if(BillingWorkspaces.id(name)!=null && previous.optString(id)!=index.optString(id)){
                    try { if(!index.has(id))LocalWork.forget(c,"$base:module:$name") }
                    finally { OfflineGrant.invalidated?.invoke(name) }
                }
            }
            val domainInvoiceIds=DomainFeedSync.pendingUpsertIds(domainChanges,"invoice").filter {index.has(it)}
            for(id in (domainInvoiceIds+BillingWorkspaces.pending(index,cursor.optString("after"))).distinct().take(12)) {
                if(!current())return
                refreshOne(BillingWorkspaces.PREFIX+id)
                cursor.put("after",id)
            }
            if(current())LocalWork.save(c,key,cursor.put("index",index))
        }
        if("projects" in allowed && current())runCatching {
            val projects=projectRows?:return@runCatching
            val cursorKey="$base:project-sync"
            val savedCursor=LocalWork.read(c,cursorKey)
            val cursor=savedCursor.optString("after")
            val members=ProjectWorkspaces.pending(projects,"",250).toSet()
            val domainProjectIds=DomainFeedSync.pendingUpsertIds(domainChanges,"project")
            val priorityIds=(OperationRefresh.projects(operationChanges)+domainProjectIds).filter {it in members}
            for(id in (priorityIds+ProjectWorkspaces.pending(projects,cursor)).distinct().take(12)) {
                if(!current())return
                refreshOne(ProjectWorkspaces.PREFIX+id)
                if(current())LocalWork.save(c,cursorKey,savedCursor.put("after",id))
            }
        }
        if("material_issue_requests" in allowed && current())runCatching {
            val directory=LocalWork.header(c,"$base:module:${OperationRequestWorkspaces.DIRECTORY}")
            val ids=OperationRequestWorkspaces.directoryMembers(directory,owner,System.currentTimeMillis())
            val menu=base.removePrefix("editor:$owner:").removeSuffix(":quotation-options")
            val originals=runCatching {OperationRequestWorkspaces.retainedProjects(owner,menu,LocalWork.read(c,"editor:$owner:menu-history")) {LocalWork.editorSnapshot(c,it).value}}.getOrDefault(emptyList())
            val selected=if(requested=="material_issue_requests" && priority!=null)runCatching {
                val data=LocalWork.directory(c,"$base:module:material_issue_requests",DirectoryQuery("material_issue_requests",priority))
                registerPage(data.getJSONObject("options").getJSONObject("props"),priority)?.optJSONObject("row")?.optString("project_id")?.takeIf(OperationRequestSources::uuid)
            }.getOrNull() else null
            val wanted=(OperationRefresh.requests(operationChanges)+listOfNotNull(selected)).distinct()
            val known=(ids+originals+wanted).distinct().sorted()
            val cursorKey="$base:request-project-sync";val cursor=LocalWork.read(c,cursorKey)
            val start=(known.indexOf(cursor.optString("after"))+1).coerceAtLeast(0)
            val background=if(known.isEmpty())emptyList() else (0 until minOf(known.size,12)).map {known[(start+it)%known.size]}
            for(id in (wanted+background).distinct().take(12)) {
                if(!current())return
                refreshOne(OperationRequestWorkspaces.PREFIX+id);cursor.put("after",id)
            }
            // Absence from a navigation directory is not a request-read denial.
            // Only the dedicated module response may retire that scoped grant.
            if(current())LocalWork.save(c,cursorKey,cursor)
        }
        if("subcontractor_work_orders" in allowed && current())runCatching {
            val directory=LocalWork.header(c,"$base:module:${OperationWorkOrderWorkspaces.DIRECTORY}")
            val ids=OperationWorkOrderWorkspaces.directoryMembers(directory,owner,System.currentTimeMillis())
            val menu=base.removePrefix("editor:$owner:").removeSuffix(":quotation-options")
            val originals=runCatching {OperationWorkOrderWorkspaces.retainedProjects(owner,menu,LocalWork.read(c,"editor:$owner:menu-history")) {LocalWork.editorSnapshot(c,it).value}}.getOrDefault(emptyList())
            val selected=if(requested=="subcontractor_work_orders" && priority!=null)runCatching {
                val data=LocalWork.directory(c,"$base:module:subcontractor_work_orders",DirectoryQuery("subcontractor_work_orders",priority))
                registerPage(data.getJSONObject("options").getJSONObject("props"),priority)?.optJSONObject("row")?.optString("project_id")?.takeIf(OperationWorkOrderSources::uuid)
            }.getOrNull() else null
            val wanted=(OperationRefresh.workOrders(operationChanges)+listOfNotNull(selected)).distinct()
            val known=(ids+originals+wanted).distinct().sorted()
            val cursorKey="$base:work-order-project-sync";val cursor=LocalWork.read(c,cursorKey)
            val start=(known.indexOf(cursor.optString("after"))+1).coerceAtLeast(0)
            val background=if(known.isEmpty())emptyList() else (0 until minOf(known.size,12)).map {known[(start+it)%known.size]}
            for(id in (wanted+background).distinct().take(12)) {
                if(!current())return
                refreshOne(OperationWorkOrderWorkspaces.PREFIX+id);cursor.put("after",id)
            }
            // Absence from a navigation directory is not a request-read denial.
            // Only the dedicated module response may retire that scoped grant.
            if(current())LocalWork.save(c,cursorKey,cursor)
        }
        for(entity in OperationStructureSources.entities)if(entity in allowed && current())runCatching {
            val directory=LocalWork.header(c,"$base:module:${OperationStructureWorkspaces.directory(entity)}")
            val ids=OperationStructureWorkspaces.directoryMembers(directory,owner,entity,System.currentTimeMillis())
            val menu=base.removePrefix("editor:$owner:").removeSuffix(":quotation-options")
            val originals=runCatching {OperationStructureWorkspaces.retainedProjects(owner,menu,entity,LocalWork.read(c,"editor:$owner:menu-history")) {LocalWork.editorSnapshot(c,it).value}}.getOrDefault(emptyList())
            val selected=if(requested==entity && priority!=null)runCatching {
                val data=LocalWork.directory(c,"$base:module:$entity",DirectoryQuery(entity,priority))
                registerPage(data.getJSONObject("options").getJSONObject("props"),priority)?.optJSONObject("row")?.optString("project_id")?.takeIf(OperationStructureSources::uuid)
            }.getOrNull() else null
            val wanted=(OperationRefresh.structures(operationChanges,entity)+listOfNotNull(selected)).distinct()
            val known=(ids+originals+wanted).distinct().sorted();val cursorKey="$base:structure-$entity-project-sync";val cursor=LocalWork.read(c,cursorKey)
            val start=(known.indexOf(cursor.optString("after"))+1).coerceAtLeast(0)
            val background=if(known.isEmpty())emptyList() else (0 until minOf(known.size,12)).map {known[(start+it)%known.size]}
            for(project in (wanted+background).distinct().take(12)) {if(!current())return;refreshOne(OperationStructureSources.module(entity,project));cursor.put("after",project)}
            if(current())LocalWork.save(c,cursorKey,cursor)
        }
        if(("execution_plans" in allowed || "execution_plan_revisions" in allowed) && current())runCatching {
            val directory=LocalWork.header(c,"$base:module:${OperationPlanWorkspaces.DIRECTORY}")
            val ids=OperationPlanWorkspaces.directoryMembers(directory,owner,System.currentTimeMillis())
            val menu=base.removePrefix("editor:$owner:").removeSuffix(":quotation-options")
            val originals=runCatching {OperationPlanWorkspaces.retainedProjects(owner,menu,LocalWork.read(c,"editor:$owner:menu-history")) {LocalWork.editorSnapshot(c,it).value}}.getOrDefault(emptyList())
            val selected=if(requested in setOf("execution_plans","execution_plan_revisions") && priority!=null)runCatching {
                val data=LocalWork.directory(c,"$base:module:$requested",DirectoryQuery(requireNotNull(requested),priority))
                registerPage(data.getJSONObject("options").getJSONObject("props"),priority)?.optJSONObject("row")?.optString("project_id")?.takeIf(OperationPlanSources::uuid)
            }.getOrNull() else null
            val wanted=(OperationRefresh.plans(operationChanges)+listOfNotNull(selected)).distinct()
            val known=(ids+originals+wanted).distinct().sorted()
            val cursorKey="$base:plan-project-sync";val cursor=LocalWork.read(c,cursorKey)
            val start=(known.indexOf(cursor.optString("after"))+1).coerceAtLeast(0)
            val background=if(known.isEmpty())emptyList() else (0 until minOf(known.size,12)).map {known[(start+it)%known.size]}
            for(id in (wanted+background).distinct().take(12)) {
                if(!current())return
                refreshOne(OperationPlanWorkspaces.PREFIX+id);cursor.put("after",id)
            }
            // Absence from a navigation directory is not a plan-read denial.
            // Only the dedicated module response may retire that scoped grant.
            if(current())LocalWork.save(c,cursorKey,cursor)
        }
        if("inventory_transactions" in allowed && current())runCatching {
            val menu=base.removePrefix("editor:$owner:").removeSuffix(":quotation-options")
            val directory=LocalWork.header(c,"$base:module:${OperationStockWorkspaces.DIRECTORY}")
            val scopes=OperationStockWorkspaces.directoryMembers(directory,owner,System.currentTimeMillis())
            val originals=runCatching {OperationStockWorkspaces.retainedScopes(owner,menu,LocalWork.read(c,"editor:$owner:menu-history")) {LocalWork.editorSnapshot(c,it).value}}.getOrDefault(emptyList())
            val cached=runCatching {OperationStockWorkspaces.cachedModules(c,base)}.getOrDefault(emptyList())
            val wanted=OperationRefresh.stocks(operationChanges)
            val known=(scopes+originals+wanted+cached.mapNotNull(OperationStockWorkspaces::id)).distinct().sortedBy {it.key}
            val cursorKey="$base:stock-scope-sync";val cursor=LocalWork.read(c,cursorKey)
            val start=(known.indexOfFirst {it.key==cursor.optString("after")}+1).coerceAtLeast(0)
            val background=if(known.isEmpty())emptyList() else (0 until minOf(known.size,12)).map {known[(start+it)%known.size]}
            for(scope in (wanted+background).distinct().take(12)) {
                if(!current())return
                refreshOne(OperationStockSources.module(scope));cursor.put("after",scope.key)
            }
            val pages=OperationRefresh.stockBalances(operationChanges)
            for(page in pages.take(12)) {if(!current())return;refreshOne(page.module)}
            if(current())LocalWork.save(c,cursorKey,cursor)
        }
        if("project_inspections" in allowed && current())runCatching {
            val directory=LocalWork.header(c,"$base:module:${OperationInspectionWorkspaces.DIRECTORY}")
            val ids=OperationInspectionWorkspaces.directoryMembers(directory,owner,System.currentTimeMillis())
            val menu=base.removePrefix("editor:$owner:").removeSuffix(":quotation-options")
            val originals=runCatching {OperationInspectionWorkspaces.retainedProjects(owner,menu,LocalWork.read(c,"editor:$owner:menu-history")) {LocalWork.editorSnapshot(c,it).value}}.getOrDefault(emptyList())
            val selected=if(requested=="project_inspections" && priority!=null)runCatching {
                val data=LocalWork.directory(c,"$base:module:project_inspections",DirectoryQuery("project_inspections",priority))
                registerPage(data.getJSONObject("options").getJSONObject("props"),priority)?.optJSONObject("row")?.optString("project_id")?.takeIf(OperationInspectionSources::uuid)
            }.getOrNull() else null
            val wanted=(OperationRefresh.inspections(operationChanges)+listOfNotNull(selected)).distinct()
            val known=(ids+originals+wanted).distinct().sorted()
            val cursorKey="$base:inspection-project-sync";val cursor=LocalWork.read(c,cursorKey)
            val start=(known.indexOf(cursor.optString("after"))+1).coerceAtLeast(0)
            val background=if(known.isEmpty())emptyList() else (0 until minOf(known.size,12)).map {known[(start+it)%known.size]}
            for(id in (wanted+background).distinct().take(12)) {
                if(!current())return
                refreshOne(OperationInspectionWorkspaces.PREFIX+id);cursor.put("after",id)
            }
            // Absence from a navigation directory is not a inspection-read denial.
            // Only the dedicated module response may retire that scoped grant.
            if(current())LocalWork.save(c,cursorKey,cursor)
        }
        if("project_snags" in allowed && current())runCatching {
            val directory=LocalWork.header(c,"$base:module:${OperationSnagWorkspaces.DIRECTORY}")
            val ids=OperationSnagWorkspaces.directoryMembers(directory,owner,System.currentTimeMillis())
            val menu=base.removePrefix("editor:$owner:").removeSuffix(":quotation-options")
            val originals=runCatching {OperationSnagWorkspaces.retainedProjects(owner,menu,LocalWork.read(c,"editor:$owner:menu-history")) {LocalWork.editorSnapshot(c,it).value}}.getOrDefault(emptyList())
            val selected=if(requested=="project_snags" && priority!=null)runCatching {
                val data=LocalWork.directory(c,"$base:module:project_snags",DirectoryQuery("project_snags",priority))
                registerPage(data.getJSONObject("options").getJSONObject("props"),priority)?.optJSONObject("row")?.optString("project_id")?.takeIf(OperationSnagSources::uuid)
            }.getOrNull() else null
            val wanted=(OperationRefresh.snags(operationChanges)+listOfNotNull(selected)).distinct()
            val known=(ids+originals+wanted).distinct().sorted()
            val cursorKey="$base:snag-project-sync";val cursor=LocalWork.read(c,cursorKey)
            val start=(known.indexOf(cursor.optString("after"))+1).coerceAtLeast(0)
            val background=if(known.isEmpty())emptyList() else (0 until minOf(known.size,12)).map {known[(start+it)%known.size]}
            for(id in (wanted+background).distinct().take(12)) {
                if(!current())return
                refreshOne(OperationSnagWorkspaces.PREFIX+id);cursor.put("after",id)
            }
            // Absence from a navigation directory is not a snag-read denial.
            // Only the dedicated module response may retire that scoped grant.
            if(current())LocalWork.save(c,cursorKey,cursor)
        }
        if("handover_records" in allowed && current())runCatching {
            val directory=LocalWork.header(c,"$base:module:${OperationHandoverWorkspaces.DIRECTORY}")
            val ids=OperationHandoverWorkspaces.directoryMembers(directory,owner,System.currentTimeMillis())
            val menu=base.removePrefix("editor:$owner:").removeSuffix(":quotation-options")
            val originals=runCatching {OperationHandoverWorkspaces.retainedProjects(owner,menu,LocalWork.read(c,"editor:$owner:menu-history")) {LocalWork.editorSnapshot(c,it).value}}.getOrDefault(emptyList())
            val selected=if(requested=="handover_records" && priority!=null)runCatching {
                val data=LocalWork.directory(c,"$base:module:handover_records",DirectoryQuery("handover_records",priority))
                registerPage(data.getJSONObject("options").getJSONObject("props"),priority)?.optJSONObject("row")?.optString("project_id")?.takeIf(OperationHandoverSources::uuid)
            }.getOrNull() else null
            val wanted=(OperationRefresh.handovers(operationChanges)+listOfNotNull(selected)).distinct()
            val known=(ids+originals+wanted).distinct().sorted()
            val cursorKey="$base:handover-project-sync";val cursor=LocalWork.read(c,cursorKey)
            val start=(known.indexOf(cursor.optString("after"))+1).coerceAtLeast(0)
            val background=if(known.isEmpty())emptyList() else (0 until minOf(known.size,12)).map {known[(start+it)%known.size]}
            for(id in (wanted+background).distinct().take(12)) {
                if(!current())return
                refreshOne(OperationHandoverWorkspaces.PREFIX+id);cursor.put("after",id)
            }
            // Absence from a navigation directory is not a handover-read denial.
            // Only the dedicated module response may retire that scoped grant.
            if(current())LocalWork.save(c,cursorKey,cursor)
        }
        if("leads" in allowed && current())runCatching {
            val leads=leadRows?:return@runCatching
            val cursorKey="$base:lead-sync"
            val savedCursor=LocalWork.read(c,cursorKey)
            val members=LeadWorkspaces.pending(leads,"",5000).toSet()
            val changed=OperationRefresh.leads(operationChanges)
            if("leads" in refreshed)for(id in changed.filter {it !in members}) {
                if(!current())return
                val name=LeadWorkspaces.PREFIX+id
                OperationRefresh.acknowledge(c,owner,base,name,OperationRefresh.token(operationChanges,name))
            }
            val domainLeadIds=DomainFeedSync.pendingUpsertIds(domainChanges,"lead")
            val priorityIds=(changed+domainLeadIds).filter {it in members}
            for(id in (priorityIds+LeadWorkspaces.pending(leads,savedCursor.optString("after"))).distinct().take(12)) {
                if(!current())return
                refreshOne(LeadWorkspaces.PREFIX+id)
                if(current())LocalWork.save(c,cursorKey,savedCursor.put("after",id))
            }
        }
        if("quotations" in allowed && current())runCatching {
            val rows=quotationRows?:return@runCatching
            val cursorKey="$base:quotation-sync"
            val savedCursor=LocalWork.read(c,cursorKey)
            val candidates=QuotationWorkspaces.pending(rows,"",5000).toSet()
            val changed=QuotationRefresh.revisions(changes)
            if("quotations" in refreshed)for(id in changed.filter {it !in candidates}) {
                if(!current())return
                val name=QuotationWorkspaces.PREFIX+id
                QuotationRefresh.acknowledge(c,owner,base,name,QuotationRefresh.token(changes,name))
            }
            val domainQuoteIds=DomainFeedSync.pendingUpsertIds(domainChanges,"quotation")
            val priorityIds=(changed+domainQuoteIds).filter {it in candidates && QuotationWorkspaces.PREFIX+it !in attempted}
            val background=QuotationWorkspaces.pending(rows,savedCursor.optString("after"))
            for(id in (priorityIds+background).distinct().take(12)) {
                if(!current())return
                refreshOne(QuotationWorkspaces.PREFIX+id)
                if(current())LocalWork.save(c,cursorKey,savedCursor.put("after",id))
            }
        }
        for(type in OperationWorkspaces.definitions)if(type.entity in allowed && current())runCatching {
            val source=operationRows[type.entity]?:return@runCatching
            val rows=source.getJSONArray("rows")
            val members=(0 until rows.length()).map {rows.getJSONObject(it).getString("id")}.toSet()
            val cursorKey=operationCursor(base,type.action)
            val cursor=LocalWork.read(c,cursorKey)
            val changed=OperationRefresh.targets(operationChanges,type.action)
            if(type.entity in refreshed)for(id in changed.filter {it !in members}) {
                val name=type.name(id)
                if(current())OperationRefresh.acknowledge(c,owner,base,name,OperationRefresh.token(operationChanges,name))
            }
            // Explicit acknowledgements may request the now-completed view.
            // Progress actions exclude final rows. Notes on final tasks still
            // depend on their independent plan-aware form grant.
            val priorityIds=changed.filter {it in members && type.name(it) !in attempted}
            val background=if(source.getJSONObject("actions").opt(type.flag)==true)OperationWorkspaces.pending(rows,cursor.optString("after"),action=type.action) else emptyList()
            for(id in (priorityIds+background).distinct().take(12)) {
                if(!current())return
                refreshOne(type.name(id))
                if(current())LocalWork.save(c,cursorKey,cursor.put("after",id))
            }
        }
    }

    internal fun operationCursor(base:String,action:String)=if(OperationWorkspaces.definition(action).action==OperationWorkspaces.ACTION)"$base:operation-sync" else "$base:operation-sync:$action"
    private fun reconcileOperations(c:Context,base:String,owner:String,current:()->Boolean,entity:String):JSONObject {
        val types=OperationWorkspaces.actionsForEntity(entity);require(types.isNotEmpty())
        val source=OperationWorkspaces.registerEntity(c,base,owner,entity)
        val rows=source.getJSONArray("rows")
        val currentRows=(0 until rows.length()).map {rows.getJSONObject(it)}.associateBy {it.getString("id")}
        // Keep the original milestone/note cursor as the entity membership
        // checkpoint. Additional actions retain only their own cursor/rights.
        val sharedKey=operationCursor(base,types.first().action)
        val shared=LocalWork.read(c,sharedKey)
        val previous=shared.optJSONArray("members")?:org.json.JSONArray()
        val removedOrChanged=(0 until previous.length()).map {previous.getJSONObject(it)}.filter {
            NativeCallUiPolicy.validConnection(it.optString("id")) && EditorRecovery.fingerprint(it)!=EditorRecovery.fingerprint(currentRows[it.getString("id")])
        }.map {it.getString("id")}
        var changed=removedOrChanged.isNotEmpty()
        for(type in types) {
            val cursorKey=operationCursor(base,type.action)
            val cursor=if(cursorKey==sharedKey)shared else LocalWork.read(c,cursorKey)
            val submit=source.getJSONObject("actions").opt(type.flag)==true
            if(cursor.has("submit") && cursor.opt("submit")!=submit)changed=true
            for(id in removedOrChanged)if(current()) {
                try {LocalWork.forget(c,"$base:module:${type.name(id)}")}
                finally {OfflineGrant.invalidated?.invoke(type.name(id))}
            }
            if(current()) {
                if(cursorKey==sharedKey)cursor.put("members",rows)
                LocalWork.save(c,cursorKey,cursor.put("submit",submit))
            }
        }
        if(current() && changed)OfflineGrant.invalidated?.invoke(entity)
        return source
    }

    private fun reconcileQuotations(c:Context,base:String,owner:String,current:()->Boolean):org.json.JSONArray {
        val key="$base:module:quotations"
        val header=LocalWork.header(c,key)
        val duration=header.optLong("leaseMs",OfflineGrant.DAY)
        require(header.optString("mobileScope")==owner && hash.matches(header.optString("version")) &&
            header.optString("module")=="quotations" && header.optBoolean("directoryComplete") &&
            duration<=OfflineGrant.duration("quotations",Long.MAX_VALUE) && OfflineGrant.valid(header.optLong("verified"),duration,System.currentTimeMillis()))
        val rows=header.optJSONArray("directoryRevisionIds")?:QuotationWorkspaces.inventory(
            LocalWork.read(c,key).getJSONObject("options").getJSONObject("props").getJSONArray("records"),false)
        require(LocalWork.header(c,key).optString("version")==header.getString("version"))
        val ids=QuotationWorkspaces.pending(rows,"",5000).toSet()
        val cursorKey="$base:quotation-sync"
        val cursor=LocalWork.read(c,cursorKey)
        val previous=cursor.optJSONArray("ids")?:org.json.JSONArray()
        for(i in 0 until previous.length()) {
            val id=previous.getString(i)
            if(NativeCallUiPolicy.validConnection(id) && id !in ids && current()) {
                try { LocalWork.forget(c,"$base:module:${QuotationWorkspaces.PREFIX}$id") }
                finally { OfflineGrant.invalidated?.invoke(QuotationWorkspaces.PREFIX+id) }
            }
        }
        if(current())LocalWork.save(c,cursorKey,cursor.put("ids",org.json.JSONArray(ids)))
        return rows
    }

    private fun reconcileLeads(c:Context,base:String,owner:String,current:()->Boolean):org.json.JSONArray {
        val key="$base:module:leads"
        val header=LocalWork.header(c,key)
        val duration=header.optLong("leaseMs",OfflineGrant.DAY)
        require(header.optString("mobileScope")==owner && hash.matches(header.optString("version")) &&
            header.optString("module")=="leads" && header.optBoolean("directoryComplete") &&
            duration<=OfflineGrant.duration("leads",Long.MAX_VALUE) && OfflineGrant.valid(header.optLong("verified"),duration,System.currentTimeMillis()))
        val indexed=header.optJSONArray("directoryIds")
        val leads=if(indexed!=null)org.json.JSONArray((0 until indexed.length()).map { JSONObject().put("id",indexed.getString(it)) })
            else LocalWork.read(c,key).getJSONObject("options").getJSONObject("props").getJSONArray("rows")
        require(LocalWork.header(c,key).optString("version")==header.getString("version"))
        val ids=LeadWorkspaces.pending(leads,"",5000).toSet()
        val cursorKey="$base:lead-sync"
        val cursor=LocalWork.read(c,cursorKey)
        val previous=cursor.optJSONArray("ids")?:org.json.JSONArray()
        for(i in 0 until previous.length()) {
            val id=previous.getString(i)
            if(NativeCallUiPolicy.validConnection(id) && id !in ids && current()) {
                try { LocalWork.forget(c,"$base:module:${LeadWorkspaces.PREFIX}$id") }
                finally { OfflineGrant.invalidated?.invoke(LeadWorkspaces.PREFIX+id) }
            }
        }
        if(current())LocalWork.save(c,cursorKey,cursor.put("ids",org.json.JSONArray(ids)))
        return leads
    }

    private fun reconcileProjects(c:Context,base:String,owner:String,current:()->Boolean):org.json.JSONArray {
        val source=LocalWork.read(c,"$base:module:projects")
        require(source.optString("mobileScope")==owner && hash.matches(source.optString("version")) &&
            source.getJSONObject("options").getString("module")=="projects")
        val duration=source.optLong("leaseMs",OfflineGrant.DAY)
        require(duration<=OfflineGrant.duration("projects",Long.MAX_VALUE) &&
            OfflineGrant.valid(source.optLong("verified"),duration,System.currentTimeMillis()))
        val projects=source.getJSONObject("options").getJSONObject("props").getJSONArray("projects")
        val ids=ProjectWorkspaces.pending(projects,"",250).toSet()
        val cursorKey="$base:project-sync"
        val cursor=LocalWork.read(c,cursorKey)
        val previous=cursor.optJSONArray("ids")?:org.json.JSONArray()
        for(i in 0 until previous.length()) {
            val id=previous.getString(i)
            if(NativeCallUiPolicy.validConnection(id) && id !in ids && current()) {
                try { LocalWork.forget(c,"$base:module:${ProjectWorkspaces.PREFIX}$id") }
                finally { OfflineGrant.invalidated?.invoke(ProjectWorkspaces.PREFIX+id) }
            }
        }
        if(current())LocalWork.save(c,cursorKey,cursor.put("ids",org.json.JSONArray(ids)))
        return projects
    }

    private fun positionKey(uri:Uri)=LocalWork.digest(uri.encodedPath.orEmpty()+"?"+uri.encodedQuery.orEmpty())

    // Encrypted scope/menu-bound state. Preserve only explicit UI preferences,
    // never arbitrary form values, credentials, file paths or action payloads.
    @Synchronized fun remember(c:Context,uri:Uri,base:String,request:JSONObject) {
        val name=module(uri,true) ?: return
        if(name=="whatsapp" || base!=QuotationRuntime.key(c))return
        val version=request.getString("version")
        val header=LocalWork.header(c,"$base:module:$name")
        if(header.optString("version")!=version || !hash.matches(version) ||
            header.optString("mobileScope")!=ChatFiles.scope(c) ||
            !OfflineGrant.valid(header.optLong("verified"),header.optLong("leaseMs",OfflineGrant.DAY),System.currentTimeMillis()))return
        val id="$base:view-state"
        val data=LocalWork.read(c,id)
        val key=positionKey(uri)
        val state=JSONObject().put("y",request.optInt("y").coerceIn(0,10000000))
            .put("saved",System.currentTimeMillis()).put("version",version)
        if(name=="salaries")state.put("filter",request.optString("filter").takeIf {
            it in setOf("all","paid","pending")
        } ?: "all")
        if(name in setOf("settings","projects","salaries"))state.put("search",request.optString("search").take(160))
        if(name=="projects")state.put("filter",request.optString("filter").takeIf {
            it in setOf("all","ongoing","completed","on_hold","other")
        } ?: "all")
        if(name=="packages")request.optJSONObject("packages")?.let { draft ->
            val tab=draft.optString("tab")
            val filter=draft.optString("filter")
            val search=draft.opt("search") as? String
            if(tab in setOf("construction","other") && filter in setOf("all","active","inactive") &&
                search!=null && search.length<=160) {
                state.put("packages",JSONObject().put("tab",tab).put("filter",filter).put("search",search))
            }
        }
        if(name in setOf("marketplace","quotations","orders"))request.optJSONObject("directory")?.let { draft ->
            val query=draft.opt("query") as? String
            val choice=draft.opt("choice") as? String
            val valid=if(name=="orders")choice in setOf("","requested","accepted","rejected")
                else if(name=="quotations")choice=="" || choice=="shared"
                else choice=="" || NativeCallUiPolicy.validConnection(choice.orEmpty())
            if(query!=null && query.length<=(if(name!="quotations") 80 else 160)) {
                if(valid)state.put("directory",JSONObject().put("query",query).put("choice",choice))
            }
        }
        data.put(key,state)
        if(data.length()>40) data.keys().asSequence().minByOrNull { data.getJSONObject(it).optLong("saved") }?.let { data.remove(it) }
        if(base==QuotationRuntime.key(c)) LocalWork.save(c,id,data)
    }

    internal fun pendingBoqMatches(props:JSONObject,row:JSONObject,id:String,project:String?):Boolean {
        if (row.optString("key")!=id || row.optString("kind")!="boq" ||
            row.optString("state")!="pending" || row.has("recovery") || !props.optBoolean("canCreate")) return false
        val input=row.optJSONObject("input") ?: return false
        if (!input.isNull("id")) return false // Existing records require a downloaded document.
        val owner=input.optString("projectId")
        val revision=input.optString("quotationRevisionId")
        if (!NativeCallUiPolicy.validConnection(owner) || !NativeCallUiPolicy.validConnection(revision) ||
            (project!=null && owner!=project)) return false
        val eligible=props.optJSONArray("newProjects") ?: return false
        val quotes=props.optJSONArray("quotes") ?: return false
        return (0 until eligible.length()).any { eligible.optJSONObject(it)?.optString("id")==owner } &&
            (0 until quotes.length()).any {
                val quote=quotes.optJSONObject(it)
                quote?.optString("projectId")==owner && quote.optString("id")==revision
            }
    }

    private fun pendingBoq(c:Context,base:String,uri:Uri,props:JSONObject,id:String):Boolean {
        val scope=ChatFiles.scope(c)
        val menu=c.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).getString("menu",null) ?: return false
        val key=EditorRecovery.store(scope,menu)
        if (base!="$key:quotation-options") return false
        val access=EditorAccess.policy(c,scope,menu)
        if (!access.route(uri)) return false
        val rows=LocalWork.editorSnapshot(c,key).value.optJSONArray("rows") ?: return false
        val row=(0 until rows.length()).map { rows.getJSONObject(it) }.singleOrNull { it.optString("key")==id } ?: return false
        return access.allows(row) && pendingBoqMatches(props,row,id,uri.getQueryParameter("project")) &&
            scope==ChatFiles.scope(c) && base==QuotationRuntime.key(c)
    }

    internal fun reportEntry(props:JSONObject,id:String):JSONObject? {
        if (!props.optBoolean("canExport") || !NativeCallUiPolicy.validConnection(id)) return null
        val kinds=props.optJSONArray("allowedKinds") ?: return null
        val saved=props.optJSONArray("saved") ?: return null
        val item=(0 until saved.length()).mapNotNull { saved.optJSONObject(it) }.singleOrNull { it.optString("id")==id } ?: return null
        val kind=item.optString("kind")
        if (kind.isBlank() || (0 until kinds.length()).none { kinds.optString(it)==kind }) return null
        val body=item.optJSONObject("snapshot") ?: return item
        return item.takeIf { body.optString("id")==id && body.optString("kind")==kind &&
            body.optString("created_at")==item.optString("createdAt") && body.optJSONObject("data")?.optJSONArray("rows")!=null }
    }

    private fun requestChooser(c:Context,base:String):JSONObject?=runCatching {
        val owner=ChatFiles.scope(c);val session=LocalWork.session(c);val key="$base:module:${OperationRequestWorkspaces.DIRECTORY}"
        val snapshot=LocalWork.moduleSnapshot(c,key);val header=snapshot.value
        require(OperationRequestWorkspaces.directoryReadable(header,owner,System.currentTimeMillis()))
        val choices=OperationRequestWorkspaces.projectChoices(header.getJSONArray("requestProjectMembers"))
        require(base==QuotationRuntime.key(c) && owner==ChatFiles.scope(c) && LocalWork.session(c)==session && LocalWork.moduleSnapshot(c,key).stamp==snapshot.stamp)
        JSONObject().put("module",OperationRequestWorkspaces.CHOOSER).put("props",choices).put("version",header.getString("version"))
            .put("verified",header.getLong("verified")).put("expires",header.getLong("verified")+header.optLong("leaseMs",OfflineGrant.DAY))
    }.getOrNull()
    private fun workOrderChooser(c:Context,base:String):JSONObject?=runCatching {
        val owner=ChatFiles.scope(c);val session=LocalWork.session(c);val key="$base:module:${OperationWorkOrderWorkspaces.DIRECTORY}"
        val snapshot=LocalWork.moduleSnapshot(c,key);val header=snapshot.value
        require(OperationWorkOrderWorkspaces.directoryReadable(header,owner,System.currentTimeMillis()))
        val choices=OperationWorkOrderWorkspaces.projectChoices(header.getJSONArray("workOrderProjectMembers"))
        require(base==QuotationRuntime.key(c) && owner==ChatFiles.scope(c) && LocalWork.session(c)==session && LocalWork.moduleSnapshot(c,key).stamp==snapshot.stamp)
        JSONObject().put("module",OperationWorkOrderWorkspaces.CHOOSER).put("props",choices).put("version",header.getString("version"))
            .put("verified",header.getLong("verified")).put("expires",header.getLong("verified")+header.optLong("leaseMs",OfflineGrant.DAY))
    }.getOrNull()

    private fun requestWorkspace(c:Context,base:String,owner:String,project:String):Pair<JSONObject,Long>?=runCatching {
        require(base==QuotationRuntime.key(c) && owner==ChatFiles.scope(c))
        val menu=base.removePrefix("editor:$owner:").removeSuffix(":quotation-options")
        val access=OperationRequestSources.readProject(c,owner,menu,project);val name=OperationRequestWorkspaces.PREFIX+project
        val data=LocalWork.directory(c,"$base:module:$name",DirectoryQuery(name,Uri.parse("/dashboard/operations/command/request_create?project=$project")))
        require(data.optString("version")==access.header.getString("version") && data.optString("mobileScope")==owner)
        val context=OperationRequestWorkspaces.context(data.getJSONObject("options").getJSONObject("props"),owner,project)
        require(context.getJSONObject("access").getBoolean("view") && OperationRequestSources.readProject(c,owner,menu,project).expected==access.expected)
        context to access.header.getLong("verified")+access.header.optLong("leaseMs",OfflineGrant.DAY)
    }.getOrNull()
    private fun workOrderWorkspace(c:Context,base:String,owner:String,project:String):Pair<JSONObject,Long>?=runCatching {
        require(base==QuotationRuntime.key(c) && owner==ChatFiles.scope(c))
        val menu=base.removePrefix("editor:$owner:").removeSuffix(":quotation-options")
        val access=OperationWorkOrderSources.readProject(c,owner,menu,project);val name=OperationWorkOrderWorkspaces.PREFIX+project
        val data=LocalWork.directory(c,"$base:module:$name",DirectoryQuery(name,Uri.parse("/dashboard/operations/command/work_order_create?project=$project")))
        require(data.optString("version")==access.header.getString("version") && data.optString("mobileScope")==owner)
        val context=OperationWorkOrderWorkspaces.context(data.getJSONObject("options").getJSONObject("props"),owner,project)
        require(context.getJSONObject("access").getBoolean("view") && OperationWorkOrderSources.readProject(c,owner,menu,project).expected==access.expected)
        context to access.header.getLong("verified")+access.header.optLong("leaseMs",OfflineGrant.DAY)
    }.getOrNull()

    private fun structureChooser(c:Context,base:String,uri:Uri):JSONObject?=runCatching {
        val selected=requireNotNull(OperationStructureWorkspaces.route(uri));require(selected.projectId==null)
        val owner=ChatFiles.scope(c);val session=LocalWork.session(c);val key="$base:module:${OperationStructureWorkspaces.directory(selected.entity)}"
        val snapshot=LocalWork.moduleSnapshot(c,key);val header=snapshot.value
        require(OperationStructureWorkspaces.directoryReadable(header,owner,selected.entity,System.currentTimeMillis()))
        val props=JSONObject().put("local",true).put("entity",selected.entity).put("action",selected.operation).put("organizationId",owner.substringAfter(':'))
            .put("access",header.getJSONObject("structureProjectAccess")).put("projects",OperationStructureWorkspaces.projectInventory(header.getJSONArray("structureProjectMembers")))
        require(base==QuotationRuntime.key(c) && owner==ChatFiles.scope(c) && LocalWork.session(c)==session && LocalWork.moduleSnapshot(c,key).stamp==snapshot.stamp)
        JSONObject().put("module",OperationStructureWorkspaces.CHOOSER).put("props",props).put("version",header.getString("version")).put("verified",header.getLong("verified"))
            .put("expires",header.getLong("verified")+header.optLong("leaseMs",OfflineGrant.DAY))
    }.getOrNull()
    private fun structureWorkspace(c:Context,base:String,owner:String,entity:String,project:String):Pair<JSONObject,Long>?=runCatching {
        require(base==QuotationRuntime.key(c) && owner==ChatFiles.scope(c));val menu=base.removePrefix("editor:$owner:").removeSuffix(":quotation-options")
        val access=OperationStructureSources.readProject(c,owner,menu,entity,project);val name=OperationStructureSources.module(entity,project)
        val data=LocalWork.directory(c,"$base:module:$name",DirectoryQuery(name,Uri.parse("/dashboard/operations/$entity")))
        require(data.optString("version")==access.header.getString("version") && data.optString("mobileScope")==owner)
        val context=OperationStructureWorkspaces.context(data.getJSONObject("options").getJSONObject("props"),owner,entity,project)
        require(context.getJSONObject("access").getBoolean("view") && OperationStructureSources.readProject(c,owner,menu,entity,project).expected==access.expected)
        context to access.header.getLong("verified")+access.header.optLong("leaseMs",OfflineGrant.DAY)
    }.getOrNull()

    private fun planChooser(c:Context,base:String):JSONObject?=runCatching {
        val owner=ChatFiles.scope(c);val session=LocalWork.session(c);val key="$base:module:${OperationPlanWorkspaces.DIRECTORY}"
        val snapshot=LocalWork.moduleSnapshot(c,key);val header=snapshot.value
        require(OperationPlanWorkspaces.directoryReadable(header,owner,System.currentTimeMillis()))
        val choices=OperationPlanWorkspaces.projectChoices(header.getJSONArray("planProjectMembers"))
        require(base==QuotationRuntime.key(c) && owner==ChatFiles.scope(c) && LocalWork.session(c)==session && LocalWork.moduleSnapshot(c,key).stamp==snapshot.stamp)
        JSONObject().put("module",OperationPlanWorkspaces.CHOOSER).put("props",choices).put("version",header.getString("version"))
            .put("verified",header.getLong("verified")).put("expires",header.getLong("verified")+header.optLong("leaseMs",OfflineGrant.DAY))
    }.getOrNull()

    private fun stockChooser(c:Context,base:String,uri:Uri):JSONObject?=runCatching {
        val owner=ChatFiles.scope(c);val session=LocalWork.session(c);val key="$base:module:${OperationStockWorkspaces.DIRECTORY}"
        val snapshot=LocalWork.moduleSnapshot(c,key);val header=snapshot.value
        require(OperationStockWorkspaces.directoryReadable(header,owner,System.currentTimeMillis()))
        val props=JSONObject().put("organizationId",header.get("stockScopeOrganizationId")).put("actorId",header.get("stockScopeActorId"))
            .put("access",header.getJSONObject("stockScopeAccess")).put("scopes",header.getJSONArray("stockScopeMembers"))
        val choices=OperationStockWorkspaces.chooserProps(props,uri,owner)
        require(base==QuotationRuntime.key(c) && owner==ChatFiles.scope(c) && LocalWork.session(c)==session && LocalWork.moduleSnapshot(c,key).stamp==snapshot.stamp)
        JSONObject().put("module",OperationStockWorkspaces.CHOOSER).put("props",choices).put("version",header.getString("version"))
            .put("verified",header.getLong("verified")).put("expires",header.getLong("verified")+header.optLong("leaseMs",OfflineGrant.DAY))
    }.getOrNull()
    private data class StockWorkspace(val context:JSONObject,val access:OperationStockSources.ReadSnapshot) {
        val expires get()=access.header.getLong("verified")+access.header.optLong("leaseMs",OfflineGrant.DAY)
    }
    private fun stockWorkspace(c:Context,base:String,owner:String,project:String):StockWorkspace?=runCatching {
        require(base==QuotationRuntime.key(c) && owner==ChatFiles.scope(c))
        val menu=base.removePrefix("editor:$owner:").removeSuffix(":quotation-options")
        val access=OperationStockSources.readScope(c,owner,menu,project);val name=OperationStockSources.module(project)
        val data=LocalWork.read(c,"$base:module:$name")
        require(data.optString("version")==access.header.getString("version") && data.optString("mobileScope")==owner)
        val context=OperationStockWorkspaces.context(data.getJSONObject("options").getJSONObject("props"),owner,OperationStockSources.Scope(project))
        require(context.getJSONObject("access").getBoolean("view") && OperationStockSources.readScope(c,owner,menu,project).expected==access.expected)
        StockWorkspace(context,access)
    }.getOrNull()
    private fun stockBalances(c:Context,base:String,uri:Uri,cachedVersion:String):JSONObject?=runCatching {
        val page=requireNotNull(OperationStockBalances.route(uri));val owner=ChatFiles.scope(c);val session=LocalWork.session(c)
        val menu=base.removePrefix("editor:$owner:").removeSuffix(":quotation-options");val key="$base:module:${page.module}"
        val snapshot=LocalWork.moduleSnapshot(c,key);val header=snapshot.value
        require(OperationStockBalances.readable(header,owner,page,System.currentTimeMillis()))
        val data=LocalWork.read(c,key);require(data.getString("version")==header.getString("version") && data.getString("mobileScope")==owner && data.getJSONObject("options").getString("module")==page.module)
        val props=OperationStockBalances.context(data.getJSONObject("options").getJSONObject("props"),owner,page)
        val workspace=page.projectId?.let {stockWorkspace(c,base,owner,it)}
        props.put("stockWorkspace",workspace?.context?:JSONObject.NULL)
        val version=OperationStockBalances.renderedVersion(header.getString("version"),workspace?.access?.header?.getString("version"))
        val expires=minOf(header.getLong("verified")+header.optLong("leaseMs",OfflineGrant.DAY),workspace?.expires?:Long.MAX_VALUE)
        require(base==QuotationRuntime.key(c) && owner==ChatFiles.scope(c) && session==LocalWork.session(c) && LocalWork.moduleSnapshot(c,key).stamp==snapshot.stamp)
        if(workspace!=null)require(OperationStockSources.readScope(c,owner,menu,page.projectId).expected==workspace.access.expected)
        val result=if(version==cachedVersion)JSONObject().put("unchanged",true) else JSONObject().put("module",page.module).put("props",props)
        result.put("version",version).put("verified",header.getLong("verified")).put("expires",expires)
    }.getOrNull()

    private fun inspectionChooser(c:Context,base:String):JSONObject?=runCatching {
        val owner=ChatFiles.scope(c);val session=LocalWork.session(c);val key="$base:module:${OperationInspectionWorkspaces.DIRECTORY}"
        val snapshot=LocalWork.moduleSnapshot(c,key);val header=snapshot.value
        require(OperationInspectionWorkspaces.directoryReadable(header,owner,System.currentTimeMillis()))
        val choices=OperationInspectionWorkspaces.projectChoices(header.getJSONArray("inspectionProjectMembers"))
        require(base==QuotationRuntime.key(c) && owner==ChatFiles.scope(c) && LocalWork.session(c)==session && LocalWork.moduleSnapshot(c,key).stamp==snapshot.stamp)
        JSONObject().put("module",OperationInspectionWorkspaces.CHOOSER).put("props",choices).put("version",header.getString("version"))
            .put("verified",header.getLong("verified")).put("expires",header.getLong("verified")+header.optLong("leaseMs",OfflineGrant.DAY))
    }.getOrNull()

    private fun snagChooser(c:Context,base:String):JSONObject?=runCatching {
        val owner=ChatFiles.scope(c);val session=LocalWork.session(c);val key="$base:module:${OperationSnagWorkspaces.DIRECTORY}"
        val snapshot=LocalWork.moduleSnapshot(c,key);val header=snapshot.value
        require(OperationSnagWorkspaces.directoryReadable(header,owner,System.currentTimeMillis()))
        val choices=OperationSnagWorkspaces.projectChoices(header.getJSONArray("snagProjectMembers"))
        require(base==QuotationRuntime.key(c) && owner==ChatFiles.scope(c) && LocalWork.session(c)==session && LocalWork.moduleSnapshot(c,key).stamp==snapshot.stamp)
        JSONObject().put("module",OperationSnagWorkspaces.CHOOSER).put("props",choices).put("version",header.getString("version"))
            .put("verified",header.getLong("verified")).put("expires",header.getLong("verified")+header.optLong("leaseMs",OfflineGrant.DAY))
    }.getOrNull()

    private fun handoverChooser(c:Context,base:String):JSONObject?=runCatching {
        val owner=ChatFiles.scope(c);val session=LocalWork.session(c);val key="$base:module:${OperationHandoverWorkspaces.DIRECTORY}"
        val snapshot=LocalWork.moduleSnapshot(c,key);val header=snapshot.value
        require(OperationHandoverWorkspaces.directoryReadable(header,owner,System.currentTimeMillis()))
        val choices=OperationHandoverWorkspaces.projectChoices(header.getJSONArray("handoverProjectMembers"))
        require(base==QuotationRuntime.key(c) && owner==ChatFiles.scope(c) && LocalWork.session(c)==session && LocalWork.moduleSnapshot(c,key).stamp==snapshot.stamp)
        JSONObject().put("module",OperationHandoverWorkspaces.CHOOSER).put("props",choices).put("version",header.getString("version"))
            .put("verified",header.getLong("verified")).put("expires",header.getLong("verified")+header.optLong("leaseMs",OfflineGrant.DAY))
    }.getOrNull()

    private fun planWorkspace(c:Context,base:String,owner:String,project:String):Pair<JSONObject,Long>?=runCatching {
        require(base==QuotationRuntime.key(c) && owner==ChatFiles.scope(c))
        val menu=base.removePrefix("editor:$owner:").removeSuffix(":quotation-options")
        val access=OperationPlanSources.readProject(c,owner,menu,project);val name=OperationPlanWorkspaces.PREFIX+project
        val data=LocalWork.directory(c,"$base:module:$name",DirectoryQuery(name,Uri.parse("/dashboard/operations/command/plan_create?project=$project")))
        require(data.optString("version")==access.header.getString("version") && data.optString("mobileScope")==owner)
        val context=OperationPlanWorkspaces.context(data.getJSONObject("options").getJSONObject("props"),owner,project)
        require(context.getJSONObject("access").getBoolean("view") && OperationPlanSources.readProject(c,owner,menu,project).expected==access.expected)
        context to access.header.getLong("verified")+access.header.optLong("leaseMs",OfflineGrant.DAY)
    }.getOrNull()

    private fun inspectionWorkspace(c:Context,base:String,owner:String,project:String):Pair<JSONObject,Long>?=runCatching {
        require(base==QuotationRuntime.key(c) && owner==ChatFiles.scope(c))
        val menu=base.removePrefix("editor:$owner:").removeSuffix(":quotation-options")
        val access=OperationInspectionSources.readProject(c,owner,menu,project);val name=OperationInspectionWorkspaces.PREFIX+project
        val data=LocalWork.directory(c,"$base:module:$name",DirectoryQuery(name,Uri.parse("/dashboard/operations/command/inspection_create?project=$project")))
        require(data.optString("version")==access.header.getString("version") && data.optString("mobileScope")==owner)
        val context=OperationInspectionWorkspaces.context(data.getJSONObject("options").getJSONObject("props"),owner,project)
        require(context.getJSONObject("access").getBoolean("view") && OperationInspectionSources.readProject(c,owner,menu,project).expected==access.expected)
        context to access.header.getLong("verified")+access.header.optLong("leaseMs",OfflineGrant.DAY)
    }.getOrNull()

    private fun snagWorkspace(c:Context,base:String,owner:String,project:String):Pair<JSONObject,Long>?=runCatching {
        require(base==QuotationRuntime.key(c) && owner==ChatFiles.scope(c))
        val menu=base.removePrefix("editor:$owner:").removeSuffix(":quotation-options")
        val access=OperationSnagSources.readProject(c,owner,menu,project);val name=OperationSnagWorkspaces.PREFIX+project
        val data=LocalWork.directory(c,"$base:module:$name",DirectoryQuery(name,Uri.parse("/dashboard/operations/command/snag_create?project=$project")))
        require(data.optString("version")==access.header.getString("version") && data.optString("mobileScope")==owner)
        val context=OperationSnagWorkspaces.context(data.getJSONObject("options").getJSONObject("props"),owner,project)
        require(context.getJSONObject("access").getBoolean("view") && OperationSnagSources.readProject(c,owner,menu,project).expected==access.expected)
        context to access.header.getLong("verified")+access.header.optLong("leaseMs",OfflineGrant.DAY)
    }.getOrNull()

    private fun handoverWorkspace(c:Context,base:String,owner:String,project:String):Pair<JSONObject,Long>?=runCatching {
        require(base==QuotationRuntime.key(c) && owner==ChatFiles.scope(c))
        val menu=base.removePrefix("editor:$owner:").removeSuffix(":quotation-options")
        val access=OperationHandoverSources.readProject(c,owner,menu,project);val name=OperationHandoverWorkspaces.PREFIX+project
        val data=LocalWork.directory(c,"$base:module:$name",DirectoryQuery(name,Uri.parse("/dashboard/operations/command/handover_create?project=$project")))
        require(data.optString("version")==access.header.getString("version") && data.optString("mobileScope")==owner)
        val context=OperationHandoverWorkspaces.context(data.getJSONObject("options").getJSONObject("props"),owner,project)
        require(context.getJSONObject("access").getBoolean("view") && OperationHandoverSources.readProject(c,owner,menu,project).expected==access.expected)
        context to access.header.getLong("verified")+access.header.optLong("leaseMs",OfflineGrant.DAY)
    }.getOrNull()

    fun read(c:Context,uri:Uri,base:String,cachedVersion:String=""):JSONObject? {
        OperationWorkOrderWorkspaces.route(uri)?.takeIf {it.targetId!=null && it.projectId==null}?.let {route->
            if(!enabled(c) || base!=QuotationRuntime.key(c))return null
            val entity=if(route.operation.startsWith("measurement_"))"work_measurements" else "subcontractor_work_orders"
            val detail=Uri.parse("/dashboard/operations/$entity/${route.targetId}")
            val project=runCatching {val data=LocalWork.directory(c,"$base:module:$entity",DirectoryQuery(entity,detail));registerPage(data.getJSONObject("options").getJSONObject("props"),detail)?.getJSONObject("row")?.getString("project_id")}.getOrNull()?.takeIf(OperationWorkOrderSources::uuid)?:return null
            return read(c,Uri.parse("/dashboard/operations/command/${route.operation}?project=$project&id=${route.targetId}"),base,cachedVersion)
        }
        OperationInspectionWorkspaces.route(uri)?.takeIf {it.mode==OperationInspectionSources.RECORD && it.projectId==null}?.let {route->
            if(!enabled(c) || base!=QuotationRuntime.key(c))return null
            val detail=Uri.parse("/dashboard/operations/project_inspections/${route.recordId}")
            val project=runCatching {val data=LocalWork.directory(c,"$base:module:project_inspections",DirectoryQuery("project_inspections",detail));registerPage(data.getJSONObject("options").getJSONObject("props"),detail)?.getJSONObject("row")?.getString("project_id")}.getOrNull()?.takeIf(OperationInspectionSources::uuid)?:return null
            return read(c,Uri.parse("/dashboard/operations/command/${route.operation}?project=$project&id=${route.recordId}"),base,cachedVersion)
        }
        OperationSnagWorkspaces.route(uri)?.takeIf {it.mode==OperationSnagSources.RECORD && it.projectId==null}?.let {route->
            if(!enabled(c) || base!=QuotationRuntime.key(c))return null
            val detail=Uri.parse("/dashboard/operations/project_snags/${route.recordId}")
            val project=runCatching {val data=LocalWork.directory(c,"$base:module:project_snags",DirectoryQuery("project_snags",detail));registerPage(data.getJSONObject("options").getJSONObject("props"),detail)?.getJSONObject("row")?.getString("project_id")}.getOrNull()?.takeIf(OperationSnagSources::uuid)?:return null
            return read(c,Uri.parse("/dashboard/operations/command/${route.operation}?project=$project&id=${route.recordId}"),base,cachedVersion)
        }

        val name = module(uri,true) ?: return null
        if (!enabled(c) || base!=QuotationRuntime.key(c)) return null
        if(name==OperationStockWorkspaces.CHOOSER)return stockChooser(c,base,uri)
        if(OperationStockBalances.id(name)!=null)return stockBalances(c,base,uri,cachedVersion)
        if(OperationStructureWorkspaces.directoryEntity(name)!=null)return structureChooser(c,base,uri)
        if(name==OperationPlanWorkspaces.CHOOSER)return planChooser(c,base)
        if(name==OperationInspectionWorkspaces.CHOOSER)return inspectionChooser(c,base)
        if(name==OperationSnagWorkspaces.CHOOSER)return snagChooser(c,base)
        if(name==OperationHandoverWorkspaces.CHOOSER)return handoverChooser(c,base)
        if(name==OperationRequestWorkspaces.CHOOSER)return requestChooser(c,base)
        if(name==OperationWorkOrderWorkspaces.CHOOSER)return workOrderChooser(c,base)
        ProjectWorkspaces.id(name)?.let {
            if(!ProjectWorkspaces.member(c,base,ChatFiles.scope(c),it))return null
        }
        LeadWorkspaces.id(name)?.let {
            if(!LeadWorkspaces.member(c,base,ChatFiles.scope(c),it))return null
        }
        val billingId=BillingWorkspaces.id(name)
        val reportId=if(name=="reports" && uri.encodedPath?.startsWith("/dashboard/reports/snapshots/")==true)uri.lastPathSegment else null
        val timedLeads=name=="leads" && uri.queryParameterNames.any { it in setOf("activity","due","range") }
        if(!OperationSnagWorkspaces.routeFamily(uri) && name!="project_snags" && !OperationStockWorkspaces.routeFamily(uri) && !OperationInspectionWorkspaces.routeFamily(uri) && name!="project_inspections" && !OperationStructureWorkspaces.routeFamily(uri) && name !in OperationStructureSources.entities && !OperationPlanWorkspaces.chooser(uri) && OperationPlanWorkspaces.id(name)==null && name !in setOf("execution_plans","execution_plan_revisions") && !OperationHandoverWorkspaces.chooser(uri) && OperationHandoverWorkspaces.id(name)==null && name!="handover_records" && name !in setOf("subcontractor_work_orders","work_measurements") && !OperationWorkOrderWorkspaces.chooser(uri) && OperationWorkOrderWorkspaces.id(name)==null && !OperationRequestWorkspaces.chooser(uri) && OperationRequestWorkspaces.id(name)==null && name!="material_issue_requests" && !(name=="salaries" && uri.getQueryParameter("month")!=null) && !timedLeads && billingId==null && reportId==null && name!="whatsapp" && !(name=="boq" && uri.getQueryParameter("open")!=null) && hash.matches(cachedVersion)){
            val header=LocalWork.header(c,"$base:module:$name")
            val verified=header.optLong("verified")
            val lease=header.optLong("leaseMs",OfflineGrant.DAY)
            if(header.optString("version")==cachedVersion && header.optString("module")==name &&
                (name!="quotations" || header.optBoolean("directoryComplete")) &&
                (ProjectWorkspaces.id(name)==null || ProjectWorkspaces.permits(header,uri,ChatFiles.scope(c))) &&
                (LeadWorkspaces.id(name)==null || LeadWorkspaces.permits(header,uri,ChatFiles.scope(c))) &&
                (QuotationWorkspaces.id(name)==null || QuotationWorkspaces.permits(header,uri,ChatFiles.scope(c)) &&
                    QuotationWorkspaces.member(c,base,ChatFiles.scope(c),requireNotNull(QuotationWorkspaces.id(name)),header.getJSONObject("quotationAccess").getString("quotationId"))) &&
                (OperationWorkspaces.id(name)==null || OperationWorkspaces.permits(header,uri,ChatFiles.scope(c)) &&
                    OperationWorkspaces.member(c,base,ChatFiles.scope(c),requireNotNull(OperationWorkspaces.id(name)),header.getJSONObject("operationAccess"))) &&
                lease<=OfflineGrant.duration(name,Long.MAX_VALUE) &&
                OfflineGrant.valid(verified,lease,System.currentTimeMillis()) &&
                header.optString("mobileScope")==ChatFiles.scope(c) && base==QuotationRuntime.key(c)) {
                val result=JSONObject().put("unchanged",true).put("version",cachedVersion)
                    .put("verified",verified).put("expires",verified+lease)
                LeadWorkspaces.id(name)?.let {id ->
                    result.put("leadCategoryState",LeadCategoryCommand.state(ChatFiles.scope(c),id,Edits.read(c))?:JSONObject.NULL)
                }
                return result
            }
        }
        val query=DirectoryQuery(name,uri)
        val data = LocalWork.directory(c,"$base:module:$name",query)
        if (!hash.matches(data.optString("version")) || data.optLong("leaseMs",OfflineGrant.DAY)>OfflineGrant.duration(name,Long.MAX_VALUE) ||
            !OfflineGrant.valid(data.optLong("verified"),data.optLong("leaseMs",OfflineGrant.DAY),System.currentTimeMillis()) ||
            data.optString("mobileScope")!=ChatFiles.scope(c) || base!=QuotationRuntime.key(c)) return null
        val options = data.optJSONObject("options") ?: return null
        if (options.optString("module")!=name) return null
        var parentExpiry=Long.MAX_VALUE
        if(name=="leads" && uri.getQueryParameter("activity")!=null){
            val expiry=data.getLong("verified")+OfflineGrant.DAY
            if(System.currentTimeMillis()>=expiry)options.getJSONObject("props").remove("scheduled")
            else parentExpiry=expiry
        }
        if(billingId!=null){
            val owner=ChatFiles.scope(c)
            val parent=BillingWorkspaces.header(c,base,owner)?:return null
            if(!BillingWorkspaces.permits(options.getJSONObject("props"),billingId,owner,parent.getJSONObject("billingIndex")))return null
            parentExpiry=parent.getLong("verified")+parent.optLong("leaseMs",OfflineGrant.DAY)
        }
        OperationRequestWorkspaces.id(name)?.let {project->
            val owner=ChatFiles.scope(c);val menu=base.removePrefix("editor:$owner:").removeSuffix(":quotation-options")
            val access=runCatching {OperationRequestSources.readProject(c,owner,menu,project)}.getOrNull()?:return null
            if(access.header.optString("version")!=data.optString("version"))return null
            val selected=OperationRequestWorkspaces.select(options.getJSONObject("props"),uri,owner)?:return null
            parentExpiry=access.header.getLong("verified")+access.header.optLong("leaseMs",OfflineGrant.DAY)
            if(OperationRequestSources.readProject(c,owner,menu,project).expected!=access.expected)return null
            options.put("props",selected)
        }
        OperationWorkOrderWorkspaces.id(name)?.let {project->
            val owner=ChatFiles.scope(c);val menu=base.removePrefix("editor:$owner:").removeSuffix(":quotation-options")
            val access=runCatching {OperationWorkOrderSources.readProject(c,owner,menu,project)}.getOrNull()?:return null
            if(access.header.optString("version")!=data.optString("version"))return null
            val selected=OperationWorkOrderWorkspaces.select(options.getJSONObject("props"),uri,owner)?:return null
            parentExpiry=access.header.getLong("verified")+access.header.optLong("leaseMs",OfflineGrant.DAY)
            if(OperationWorkOrderSources.readProject(c,owner,menu,project).expected!=access.expected)return null
            options.put("props",selected)
        }
        OperationStructureWorkspaces.id(name)?.let {(entity,project)->
            val owner=ChatFiles.scope(c);val menu=base.removePrefix("editor:$owner:").removeSuffix(":quotation-options")
            val access=runCatching {OperationStructureSources.readProject(c,owner,menu,entity,project)}.getOrNull()?:return null
            if(access.header.optString("version")!=data.optString("version"))return null
            val selected=OperationStructureWorkspaces.select(options.getJSONObject("props"),uri,owner)?:return null
            parentExpiry=access.header.getLong("verified")+access.header.optLong("leaseMs",OfflineGrant.DAY)
            if(OperationStructureSources.readProject(c,owner,menu,entity,project).expected!=access.expected)return null
            options.put("props",selected)
        }
        OperationPlanWorkspaces.id(name)?.let {project->
            val owner=ChatFiles.scope(c);val menu=base.removePrefix("editor:$owner:").removeSuffix(":quotation-options")
            val access=runCatching {OperationPlanSources.readProject(c,owner,menu,project)}.getOrNull()?:return null
            if(access.header.optString("version")!=data.optString("version"))return null
            val selected=OperationPlanWorkspaces.select(options.getJSONObject("props"),uri,owner)?:return null
            parentExpiry=access.header.getLong("verified")+access.header.optLong("leaseMs",OfflineGrant.DAY)
            if(OperationPlanSources.readProject(c,owner,menu,project).expected!=access.expected)return null
            options.put("props",selected)
        }
        OperationStockWorkspaces.id(name)?.let {scope->
            val owner=ChatFiles.scope(c);val menu=base.removePrefix("editor:$owner:").removeSuffix(":quotation-options")
            val access=runCatching {OperationStockSources.readScope(c,owner,menu,scope)}.getOrNull()?:return null
            if(access.header.optString("version")!=data.optString("version"))return null
            val selected=OperationStockWorkspaces.select(options.getJSONObject("props"),uri,owner)?:return null
            parentExpiry=access.header.getLong("verified")+access.header.optLong("leaseMs",OfflineGrant.DAY)
            if(OperationStockSources.readScope(c,owner,menu,scope).expected!=access.expected)return null
            options.put("props",selected)
        }
        OperationInspectionWorkspaces.id(name)?.let {project->
            val owner=ChatFiles.scope(c);val menu=base.removePrefix("editor:$owner:").removeSuffix(":quotation-options")
            val access=runCatching {OperationInspectionSources.readProject(c,owner,menu,project)}.getOrNull()?:return null
            if(access.header.optString("version")!=data.optString("version"))return null
            val selected=OperationInspectionWorkspaces.select(options.getJSONObject("props"),uri,owner)?:return null
            parentExpiry=access.header.getLong("verified")+access.header.optLong("leaseMs",OfflineGrant.DAY)
            if(OperationInspectionSources.readProject(c,owner,menu,project).expected!=access.expected)return null
            options.put("props",selected)
        }
        OperationAdminSources.module(name)?.let {scope->
            require(OperationAdminSources.route(uri)==scope)
            val context=runCatching { OperationAdminSources.context(options.getJSONObject("props"),ChatFiles.scope(c),scope) }.getOrNull()?:return null
            options.put("props",JSONObject().put("context",context).put("draftId",uri.getQueryParameter("draft")?:JSONObject.NULL))
        }
        OperationSnagWorkspaces.id(name)?.let {project->
            val owner=ChatFiles.scope(c);val menu=base.removePrefix("editor:$owner:").removeSuffix(":quotation-options")
            val access=runCatching {OperationSnagSources.readProject(c,owner,menu,project)}.getOrNull()?:return null
            if(access.header.optString("version")!=data.optString("version"))return null
            val selected=OperationSnagWorkspaces.select(options.getJSONObject("props"),uri,owner)?:return null
            parentExpiry=access.header.getLong("verified")+access.header.optLong("leaseMs",OfflineGrant.DAY)
            if(OperationSnagSources.readProject(c,owner,menu,project).expected!=access.expected)return null
            options.put("props",selected)
        }
        OperationHandoverWorkspaces.id(name)?.let {project->
            val owner=ChatFiles.scope(c);val menu=base.removePrefix("editor:$owner:").removeSuffix(":quotation-options")
            val access=runCatching {OperationHandoverSources.readProject(c,owner,menu,project)}.getOrNull()?:return null
            if(access.header.optString("version")!=data.optString("version"))return null
            val selected=OperationHandoverWorkspaces.select(options.getJSONObject("props"),uri,owner)?:return null
            parentExpiry=access.header.getLong("verified")+access.header.optLong("leaseMs",OfflineGrant.DAY)
            if(OperationHandoverSources.readProject(c,owner,menu,project).expected!=access.expected)return null
            options.put("props",selected)
        }
        if(ProjectWorkspaces.id(name)!=null) {
            val project=ProjectWorkspaces.select(options.getJSONObject("props"),uri) ?: return null
            if(project.getJSONObject("data").optString("org")!=ChatFiles.scope(c).substringAfter(':'))return null
            options.put("props",project)
        }
        if(LeadWorkspaces.id(name)!=null) {
            val lead=LeadWorkspaces.select(options.getJSONObject("props"),uri,query.projectedTotal())?:return null
            if(lead.getJSONObject("lead").optString("organization_id")!=ChatFiles.scope(c).substringAfter(':'))return null
            LeadCategoryCommand.mark(lead,ChatFiles.scope(c),lead.getJSONObject("lead").getString("id"),Edits.read(c))
            options.put("props",lead)
        }
        if(QuotationWorkspaces.id(name)!=null) {
            val studio=QuotationWorkspaces.select(options.getJSONObject("props"),uri)?:return null
            if(studio.optString("organizationId")!=ChatFiles.scope(c).substringAfter(':') ||
                !QuotationWorkspaces.member(c,base,ChatFiles.scope(c),studio.getString("revisionId"),studio.getString("quotationId")))return null
            if(studio.optString("revisionStatus")=="issued" && studio.getJSONObject("permissions").opt("create")==true) {
                val owner=ChatFiles.scope(c)
                val id=studio.getString("revisionId")
                val pending=Edits.read(c).optJSONObject("$owner:cmd_clone_quote:$id")
                if(pending!=null)studio.put("phoneRevisionState",if(pending.has("error"))"review" else "pending")
            }
            options.put("props",studio)
        }
        if(OperationWorkspaces.id(name)!=null) {
            val props=options.getJSONObject("props")
            val form=OperationWorkspaces.select(props,uri)?:return null
            if(form.optString("organizationId")!=ChatFiles.scope(c).substringAfter(':') ||
                !OperationWorkspaces.member(c,base,ChatFiles.scope(c),form.getString("sourceId"),props.getJSONObject("access")))return null
            options.put("props",form)
        }
        if(name=="operations")options.put("props",
            (if(OperationCreation.route(uri)!=null)OperationCreation.select(options.getJSONObject("props"),uri)
            else if(ClosureWorkspace.project(uri)!=null)ClosureWorkspace.select(options.getJSONObject("props"),uri)
            else executionPage(options.getJSONObject("props"),uri)) ?: return null)
        if(name=="sites")options.put("props",selectSite(options.getJSONObject("props"),uri.pathSegments[2]) ?: return null)
        if (name in registers) options.put("props",registerPage(options.getJSONObject("props"),uri,query.projectedTotal()) ?: return null)
        if(name in OperationStructureSources.entities && options.getJSONObject("props").optJSONObject("row")!=null) {
            val props=options.getJSONObject("props");val row=props.getJSONObject("row");val project=row.optString("project_id")
            if(uri.encodedPath=="/dashboard/operations/$name/${row.optString("id")}" && uri.encodedQuery==null && uri.encodedFragment==null && OperationStructureSources.uuid(row.optString("plan_id"))) {
                structureWorkspace(c,base,ChatFiles.scope(c),name,project)?.let {props.put("structureWorkspace",it.first);parentExpiry=minOf(parentExpiry,it.second)}
            }
        }
        if(name=="material_issue_requests" && options.getJSONObject("props").optJSONObject("row")!=null) {
            val props=options.getJSONObject("props");val project=props.getJSONObject("row").optString("project_id")
            requestWorkspace(c,base,ChatFiles.scope(c),project)?.let {props.put("requestWorkspace",it.first);parentExpiry=minOf(parentExpiry,it.second)}
        }
        if(name in setOf("subcontractor_work_orders","work_measurements") && options.getJSONObject("props").optJSONObject("row")!=null) {
            val props=options.getJSONObject("props");val project=props.getJSONObject("row").optString("project_id")
            workOrderWorkspace(c,base,ChatFiles.scope(c),project)?.let {props.put("workOrderWorkspace",it.first);parentExpiry=minOf(parentExpiry,it.second)}
        }
        if(name in setOf("execution_plans","execution_plan_revisions") && options.getJSONObject("props").optJSONObject("row")!=null) {
            val props=options.getJSONObject("props");val project=props.getJSONObject("row").optString("project_id")
            planWorkspace(c,base,ChatFiles.scope(c),project)?.let {props.put("planWorkspace",it.first);parentExpiry=minOf(parentExpiry,it.second)}
        }
        if(name=="project_inspections" && options.getJSONObject("props").optJSONObject("row")!=null) {
            val props=options.getJSONObject("props");val project=props.getJSONObject("row").optString("project_id")
            inspectionWorkspace(c,base,ChatFiles.scope(c),project)?.let {props.put("inspectionWorkspace",it.first);parentExpiry=minOf(parentExpiry,it.second)}
        }
        if(name=="project_snags" && options.getJSONObject("props").optJSONObject("row")!=null) {
            val props=options.getJSONObject("props");val project=props.getJSONObject("row").optString("project_id")
            snagWorkspace(c,base,ChatFiles.scope(c),project)?.let {props.put("snagWorkspace",it.first);parentExpiry=minOf(parentExpiry,it.second)}
        }
        if(name=="handover_records" && options.getJSONObject("props").optJSONObject("row")!=null) {
            val props=options.getJSONObject("props");val project=props.getJSONObject("row").optString("project_id")
            handoverWorkspace(c,base,ChatFiles.scope(c),project)?.let {props.put("handoverWorkspace",it.first);parentExpiry=minOf(parentExpiry,it.second)}
        }
        if (name=="projects") {
            val customer=if(uri.pathSegments.getOrNull(1)=="customers")uri.pathSegments.getOrNull(2) else uri.getQueryParameter("customer")
            if(customer!=null && !filterProjects(options.getJSONObject("props"),customer)) return null
        }
        if(name=="leads") {
            val props=options.getJSONObject("props")
            if(!query.leads(props))return null
            props.optJSONArray("scheduled")?.let { rows ->
                PhoneForms.markResults(rows,data.getString("mobileScope"),Edits.read(c))
            }
        }
        if(name=="quotations") {
            val props=QuotationDirectory.select(options.getJSONObject("props"),uri,query.projectedTotal())?:return null
            if(props.optString("organizationId")!=ChatFiles.scope(c).substringAfter(':'))return null
            options.put("props",props)
        }
        if(name=="salaries" && !salaryPage(options.getJSONObject("props"),uri))return null
        if(name=="payments" && !receiptPage(options.getJSONObject("props").getJSONObject("ledger"),uri,query.projectedTotal())) return null
        if (name=="whatsapp") {
            val lines=options.getJSONObject("props").getJSONArray("connections")
            val requested=uri.getQueryParameter("connectionId")
            if (requested!=null && (0 until lines.length()).none { lines.getJSONObject(it).optString("id")==requested }) return null
            if ((0 until lines.length()).any { !ChatAccess.allowed(c,data.getString("mobileScope"),lines.getJSONObject(it).getString("id")) }) return null
        }
        if(reportId!=null && reportEntry(options.getJSONObject("props"),reportId)==null)return null
        if (uri.encodedPath=="/dashboard/billing/new") {
            val props=options.getJSONObject("props")
            if (!props.optBoolean("canCreate") || props.optJSONObject("billEditor")==null) return null
        }
        if (name=="boq") {
            val props=options.getJSONObject("props")
            for ((parameter,collection) in mapOf("open" to "documents","project" to "projects")) {
                val id=uri.getQueryParameter(parameter) ?: continue
                val records=props.getJSONArray(collection)
                val record=(0 until records.length()).map { records.getJSONObject(it) }.firstOrNull { it.optString("id")==id }
                if (record==null && (parameter!="open" || !pendingBoq(c,base,uri,props,id))) return null
                if (parameter=="open" && record!=null && uri.getQueryParameter("project")?.let { it!=record.optString("project_id") }==true) return null
            }
            val mode=if(uri.encodedPath?.endsWith("/new")==true) "new" else uri.getQueryParameter("mode") ?: "view"
            if (mode=="new" && !props.optBoolean("canCreate") || mode=="edit" && !props.optBoolean("canEdit")) return null
            props.put("initialMode",mode).put("initialOpenId",uri.getQueryParameter("open")).put("initialProjectId",uri.getQueryParameter("project"))
        }
        if (name=="cutlist") {
            val id=uri.pathSegments.getOrNull(3)
            val props=options.getJSONObject("props")
            val source=uri.getQueryParameter(if (id=="new") "source" else "project")
            if ((id=="new" || source!=null) && !props.optBoolean("canCreate")) return null
            if (source!=null) {
                val choices=props.optJSONArray("choices") ?: return null
                if ((0 until choices.length()).none { choices.optJSONObject(it)?.optString("id")==source }) return null
            }
            if (id?.length==36) {
                val projects=props.getJSONArray("projects")
                if ((0 until projects.length()).none { projects.getJSONObject(it).optString("id")==id }) return null
            }
        }
        if(name!="whatsapp")runCatching {
            val state=LocalWork.read(c,"$base:view-state").optJSONObject(positionKey(uri))
            if(state!=null && state.optString("version")==data.getString("version"))
                options.put("viewState",state)
        }
        return options.put("version",data.getString("version")).put("verified",data.getLong("verified"))
            .put("expires",minOf(parentExpiry,data.getLong("verified")+data.optLong("leaseMs",OfflineGrant.DAY)))
    }

    fun serve(c:Context,uri:Uri,main:Boolean):WebResourceResponse? {
        if (!enabled(c)) return null
        if (!main) return when (uri.encodedPath) {
            "/_device/workspace.js" -> QuotationRuntime.response("application/javascript",c.assets.open("studio/workspace.js"))
            "/_device/workspace.css" -> QuotationRuntime.response("text/css",c.assets.open("studio/workspace.css"))
            else -> null
        }
        if(uri.encodedPath==OperationAdminSources.RECOVERY_PATH && (uri.encodedQuery!=null||uri.encodedFragment!=null) || OperationAdminSources.routeFamily(uri) && OperationAdminSources.route(uri)==null || OperationSnagWorkspaces.routeFamily(uri) && OperationSnagWorkspaces.module(uri)==null || OperationStockWorkspaces.routeFamily(uri) && OperationStockWorkspaces.module(uri)==null || uri.encodedPath==OperationStockBalances.PATH && OperationStockBalances.route(uri)==null || OperationInspectionWorkspaces.routeFamily(uri) && OperationInspectionWorkspaces.module(uri)==null || OperationStructureWorkspaces.routeFamily(uri) && OperationStructureWorkspaces.module(uri)==null || OperationPlanWorkspaces.routeFamily(uri) && !OperationPlanWorkspaces.chooser(uri) && OperationPlanWorkspaces.module(uri)==null || OperationWorkspaces.routeFamily(uri) && OperationWorkspaces.module(uri)==null || OperationWorkOrderWorkspaces.routeFamily(uri) && !OperationWorkOrderWorkspaces.chooser(uri) && OperationWorkOrderWorkspaces.module(uri)==null || OperationRequestWorkspaces.routeFamily(uri) && !OperationRequestWorkspaces.chooser(uri) && OperationRequestWorkspaces.module(uri)==null || OperationHandoverWorkspaces.routeFamily(uri) && !OperationHandoverWorkspaces.chooser(uri) && OperationHandoverWorkspaces.module(uri)==null)
            return QuotationRuntime.response("text/html","""<!doctype html><html><head><meta charset="utf-8">
                <meta name="viewport" content="width=device-width,initial-scale=1"></head><body><main>
                <h1>Reopen the operation form</h1><p>This link does not identify one supported operation.</p>
                <a href="/dashboard/operations">Open operations</a></main></body></html>""".byteInputStream(),true)
        val base=QuotationRuntime.key(c) ?: return null
        val owner=ChatFiles.scope(c)
        if (!owner.matches(Regex("[0-9a-fA-F:-]{73}"))) return null
        val requested=module(uri,true) ?: return null
        val saved=runCatching { read(c,uri,base) }.getOrNull()
        if(saved==null) {
            if(requested!=OperationAdminSources.RECOVERY && OperationAdminSources.module(requested)==null && !OperationWorkOrderWorkspaces.routeFamily(uri) && requested!=OperationSnagWorkspaces.CHOOSER && OperationSnagWorkspaces.id(requested)==null && requested!=OperationStockWorkspaces.CHOOSER && OperationStockWorkspaces.id(requested)==null && OperationStockBalances.id(requested)==null && requested!=OperationInspectionWorkspaces.CHOOSER && OperationInspectionWorkspaces.id(requested)==null && OperationStructureWorkspaces.id(requested)==null && OperationStructureWorkspaces.directoryEntity(requested)==null && requested!=OperationPlanWorkspaces.CHOOSER && OperationPlanWorkspaces.id(requested)==null && requested!=OperationHandoverWorkspaces.CHOOSER && OperationHandoverWorkspaces.id(requested)==null && requested!=OperationWorkOrderWorkspaces.CHOOSER && OperationWorkOrderWorkspaces.id(requested)==null && requested!=OperationRequestWorkspaces.CHOOSER && OperationRequestWorkspaces.id(requested)==null && BillingWorkspaces.id(requested)==null && ProjectWorkspaces.id(requested)==null && LeadWorkspaces.id(requested)==null && QuotationWorkspaces.id(requested)==null && OperationWorkspaces.id(requested)==null && requested!="quotations" && OperationCreation.route(uri)==null && ClosureWorkspace.project(uri)==null)return null
            // A supported project route without a current grant must not fall
            // through to an older saved HTML page or reveal financial content.
            val quotation=requested=="quotations" || QuotationWorkspaces.id(requested)!=null
            val operation=OperationWorkspaces.forModule(requested)
            val title=when { requested==OperationAdminSources.RECOVERY || OperationAdminSources.module(requested)!=null -> "Administration"; requested==OperationSnagWorkspaces.CHOOSER || OperationSnagWorkspaces.id(requested)!=null -> "Snag"; requested==OperationStockWorkspaces.CHOOSER || OperationStockWorkspaces.id(requested)!=null || OperationStockBalances.id(requested)!=null -> "Stock"; requested==OperationInspectionWorkspaces.CHOOSER || OperationInspectionWorkspaces.id(requested)!=null -> "Inspection";OperationStructureWorkspaces.id(requested)!=null || OperationStructureWorkspaces.directoryEntity(requested)!=null -> "Plan structure";requested==OperationPlanWorkspaces.CHOOSER || OperationPlanWorkspaces.id(requested)!=null -> "Execution plan";requested==OperationHandoverWorkspaces.CHOOSER || OperationHandoverWorkspaces.id(requested)!=null -> "Handover";OperationWorkOrderWorkspaces.routeFamily(uri) || requested==OperationWorkOrderWorkspaces.CHOOSER || OperationWorkOrderWorkspaces.id(requested)!=null -> "Work order";requested==OperationRequestWorkspaces.CHOOSER || OperationRequestWorkspaces.id(requested)!=null -> "Material request";BillingWorkspaces.id(requested)!=null -> "Billing document";operation!=null -> if(operation.entity==OperationWorkspaces.TASKS)"Task" else "Milestone";LeadWorkspaces.id(requested)!=null -> "Lead";quotation -> "Quotation";else -> "Project" }
            val directory=when { requested==OperationAdminSources.RECOVERY -> "operations"; OperationAdminSources.module(requested)!=null -> "operations/"+OperationAdminSources.module(requested)!!.operation.removePrefix("save_"); requested==OperationSnagWorkspaces.CHOOSER || OperationSnagWorkspaces.id(requested)!=null -> "operations/project_snags"; requested==OperationStockWorkspaces.CHOOSER || OperationStockWorkspaces.id(requested)!=null || OperationStockBalances.id(requested)!=null -> "operations/inventory_transactions"; requested==OperationInspectionWorkspaces.CHOOSER || OperationInspectionWorkspaces.id(requested)!=null -> "operations/project_inspections";OperationStructureWorkspaces.id(requested)!=null -> "operations/${OperationStructureWorkspaces.id(requested)!!.first}";OperationStructureWorkspaces.directoryEntity(requested)!=null -> "operations/${OperationStructureWorkspaces.directoryEntity(requested)}";requested==OperationPlanWorkspaces.CHOOSER || OperationPlanWorkspaces.id(requested)!=null -> "operations/execution_plans";requested==OperationHandoverWorkspaces.CHOOSER || OperationHandoverWorkspaces.id(requested)!=null -> "operations/handover_records";OperationWorkOrderWorkspaces.routeFamily(uri) || requested==OperationWorkOrderWorkspaces.CHOOSER || OperationWorkOrderWorkspaces.id(requested)!=null -> "operations/subcontractor_work_orders";requested==OperationRequestWorkspaces.CHOOSER || OperationRequestWorkspaces.id(requested)!=null -> "operations/material_issue_requests";BillingWorkspaces.id(requested)!=null -> "finance";operation!=null -> "operations/${operation.entity}";LeadWorkspaces.id(requested)!=null -> "crm/leads";quotation -> "quotations";else -> "projects" }
            return QuotationRuntime.response("text/html","""<!doctype html><html><head><meta charset="utf-8">
                <meta name="viewport" content="width=device-width,initial-scale=1"></head><body>
                <main><h1>$title access needs verification</h1><p>Reconnect and sync this workspace. Saved drafts remain on this device.</p>
                <a href="">Refresh access</a> <a href="/dashboard/$directory">${title}s</a></main></body></html>""".byteInputStream(),true)
        }
        val options=saved.put("persistViews",true).put("navigationProtocol",1).toString().replace("<","\\u003c")
        if (base!=QuotationRuntime.key(c) || owner!=ChatFiles.scope(c)) return null
        val html="""<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
        <link rel="stylesheet" href="/_device/workspace.css"></head><body>
        <div id="workspace" data-editor-owner="$owner"></div>
        <script type="application/json" id="options">$options</script><script src="/_device/workspace.js"></script></body></html>"""
        return QuotationRuntime.response("text/html",html.byteInputStream(),true)
    }
}
