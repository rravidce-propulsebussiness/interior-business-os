package com.propulse.businessos.hybrid

import android.net.Uri
import java.time.*
import org.json.JSONArray
import org.json.JSONObject

/** Indexes are sealed inside the existing authenticated document, never SQL columns. */
internal class DirectoryQuery(private val name:String,private val uri:Uri,private val now:Instant=Instant.now()) {
    companion object {
        private val fields=mapOf("stage_id" to "stageId","priority" to "priority","lifecycle" to "lifecycle",
            "branch_id" to "branchId","source_id" to "sourceId")
        private val search=listOf("name","companyName","location","number","email","phone","phoneNormalized")
        fun accepts(uri:Uri):Boolean {
            if(uri.encodedPath!="/dashboard/crm/leads")return false
            val keys=uri.queryParameterNames
            if("activity" in keys) {
                if(keys.any { it !in setOf("activity","queue","page") } ||
                    uri.encodedFragment?.let { it!="lead-activities" }==true)return false
            } else if("queue" in keys || uri.encodedFragment!=null)return false
            val from=uri.getQueryParameter("from")
            val until=uri.getQueryParameter("until")
            if(from!=null && until!=null && from>until)return false
            return uri.queryParameterNames.all { key ->
                val value=uri.getQueryParameter(key).orEmpty()
                uri.getQueryParameters(key).size==1 && when(key){
                    "activity" -> value in setOf("visits","followups")
                    "queue" -> value in setOf("today","overdue","upcoming")
                    "due" -> value=="true"
                    "range" -> value in setOf("last_week","last_month","this_month","custom")
                    "from","until" -> value.length==10 && runCatching { LocalDate.parse(value).year>0 }.getOrDefault(false)
                    "view" -> value in listOf("board","list")
                    "page" -> (value.toIntOrNull()?:0) in 1..200
                    "q" -> value.length<=120 && value.none { it.isISOControl() }
                    "priority" -> value in listOf("low","normal","high","urgent")
                    "lifecycle" -> value in listOf("open","lost","won","archived")
                    "sort" -> value in listOf("newest","oldest","updated","followup","budget")
                    "stage_id","branch_id","source_id" -> NativeCallUiPolicy.validConnection(value)
                    else -> false
                }
            }
        }

        fun index(module:String,path:List<String>,rows:JSONArray):JSONArray? {
            if(module==OperationStockWorkspaces.DIRECTORY && path==listOf("options","props","scopes"))return runCatching {OperationStockWorkspaces.scopeInventory(rows)}.getOrNull()
            if(module==OperationInspectionWorkspaces.DIRECTORY && path==listOf("options","props","projects"))return runCatching {OperationInspectionWorkspaces.projectInventory(rows)}.getOrNull()
            if(module==OperationSnagWorkspaces.DIRECTORY && path==listOf("options","props","projects"))return runCatching {OperationSnagWorkspaces.projectInventory(rows)}.getOrNull()
            if(OperationStructureWorkspaces.directoryEntity(module)!=null && path==listOf("options","props","projects"))return runCatching {OperationStructureWorkspaces.projectInventory(rows)}.getOrNull()
            if(OperationStructureWorkspaces.id(module)!=null) {
                if(path==listOf("options","props","creations") || path==listOf("options","props","sources"))return runCatching {OperationStructureSources.inventory(rows,path.last()=="creations")}.getOrNull()
                if(path.size==4 && path.take(3)==listOf("options","props","choices") && path.last() in OperationStructureSources.categories)return runCatching {OperationStructureSources.choiceInventory(path.last(),rows)}.getOrNull()
            }
            if(module==OperationPlanWorkspaces.DIRECTORY && path==listOf("options","props","projects"))return runCatching {OperationPlanWorkspaces.projectInventory(rows)}.getOrNull()
            if(module==OperationHandoverWorkspaces.DIRECTORY && path==listOf("options","props","projects"))return runCatching {OperationHandoverWorkspaces.projectInventory(rows)}.getOrNull()
            if(OperationPlanWorkspaces.id(module)!=null) {
                if(path==listOf("options","props","creations") || path==listOf("options","props","sources"))return runCatching {OperationPlanSources.inventory(rows,path.last()=="creations")}.getOrNull()
                if(path==listOf("options","props","managers"))return runCatching {OperationPlanSources.managerInventory(rows)}.getOrNull()
            }
            if(OperationHandoverWorkspaces.id(module)!=null) {
                if(path==listOf("options","props","creations") || path==listOf("options","props","sources"))return runCatching {OperationHandoverSources.inventory(rows,path.last()=="creations")}.getOrNull()
                if(path==listOf("options","props","templates"))return runCatching {OperationHandoverSources.templateInventory(rows)}.getOrNull()
            }
            if(module==OperationRequestWorkspaces.DIRECTORY && path==listOf("options","props","projects"))return runCatching {OperationRequestWorkspaces.projectInventory(rows)}.getOrNull()
            if(OperationRequestWorkspaces.id(module)!=null) {
                if(path==listOf("options","props","sources"))return runCatching {OperationRequestSources.inventory(rows)}.getOrNull()
                if(path.size==4 && path.take(3)==listOf("options","props","choices") && path.last() in setOf("stores","sites","materials"))
                    return runCatching {OperationRequestSources.choiceInventory(path.last(),rows)}.getOrNull()
            }
            if(module==OperationWorkOrderWorkspaces.DIRECTORY && path==listOf("options","props","projects"))return runCatching {OperationWorkOrderWorkspaces.projectInventory(rows)}.getOrNull()
            if(OperationWorkOrderWorkspaces.id(module)!=null) {
                if(path==listOf("options","props","sources"))return runCatching {OperationWorkOrderSources.inventory(rows)}.getOrNull()
                if(path.size==4 && path.take(3)==listOf("options","props","choices") && path.last() in setOf("plans","vendors","areas"))
                    return runCatching {OperationWorkOrderSources.choiceInventory(path.last(),rows)}.getOrNull()
            }
            if(module=="settings" && path==listOf("options","props","companySettingsSources"))return runCatching {CompanySettingsSources.inventory(rows)}.getOrNull()
            if(module=="settings" && path==listOf("options","props","companySettingsTemplates"))return runCatching {CompanySettingsSources.templates(rows)}.getOrNull()
            if(module in OperationWorkspaces.entities && path==listOf("options","props","records"))
                return runCatching {OperationWorkspaces.inventory(rows,module)}.getOrNull()
            if(ProjectWorkspaces.id(module)!=null && path==listOf("options","props","scheduleSources"))
                return runCatching {ProjectScheduleSources.inventory(rows)}.getOrNull()
            if(ProjectWorkspaces.id(module)!=null && path==listOf("options","props","lifecycleSources"))
                return runCatching {ProjectStageLifecycleSources.inventory(rows)}.getOrNull()
            if(ProjectWorkspaces.id(module)!=null && path==listOf("options","props","stageQcSources"))
                return runCatching {ProjectStageQcSources.inventory(rows)}.getOrNull()
            if(ProjectWorkspaces.id(module)!=null && path==listOf("options","props","materialOrderPermissionMembers"))
                return runCatching {ProjectProcurementSources.memberInventory(rows)}.getOrNull()
            if(ProjectWorkspaces.id(module)!=null && path==listOf("options","props","materialCashSources"))
                return runCatching {ProjectProcurementSources.cashInventory(rows)}.getOrNull()
            if(ProjectWorkspaces.id(module)!=null && path==listOf("options","props","materialTransitionSources"))
                return runCatching {ProjectMaterialTransitionSources.inventory(rows)}.getOrNull()
            if(ProjectWorkspaces.id(module)!=null && path==listOf("options","props","stageFieldSources"))
                return runCatching {ProjectStageFieldSources.inventory(rows)}.getOrNull()
            if(ProjectWorkspaces.id(module)!=null && path==listOf("options","props","stageFieldPhotos"))
                return runCatching {ProjectStageFieldSources.photoInventory(rows)}.getOrNull()
            if(ProjectWorkspaces.id(module)!=null && path==listOf("options","props","stageQcPhotos"))
                return runCatching {ProjectStageQcSources.photoInventory(rows)}.getOrNull()
            if(ProjectWorkspaces.id(module)!=null && path==listOf("options","props","marketplaceRequestSources"))
                return runCatching {ProjectMarketplaceRequestSources.inventory(rows)}.getOrNull()
            if(ProjectWorkspaces.id(module)!=null && path==listOf("options","props","marketplaceRequestOffers"))
                return runCatching {ProjectMarketplaceRequestSources.offerInventory(rows)}.getOrNull()
            val keys=when {
                module=="gst" && path.size==4 && path.take(3)==listOf("options","props","gstReports") &&
                    path.last() in setOf("sales","purchases")->listOf("date")
                module=="leads" && path==listOf("options","props","scheduled")->listOf("date","kind","meeting")
                module=="leads" && path==listOf("options","props","rows") ->
                    fields.values+search+listOf("id","createdAt","updatedAt","nextFollowUpAt","budgetMax","budgetMin")
                module=="sites" && path==listOf("options","props","projects")->listOf("id")
                module=="sites" && path.size==3 && path.take(2)==listOf("options","props") && path.last() in listOf("reports","checks")->listOf("project_id")
                module=="payments" && path==listOf("options","props","ledger","payments")->listOf("contract_id")
                module=="quotations" && path==listOf("options","props","records")->listOf("id","quotationNumber","hasIssued","issuedShared")
                module=="operations" && path==listOf("options","props","details")->listOf("id")
                ProjectWorkspaces.id(module)!=null && path==listOf("options","props","details")->listOf("id")
                LeadWorkspaces.id(module)!=null && path==listOf("options","props","details")->listOf("id")
                LeadWorkspaces.id(module)!=null && path==listOf("options","props","activities")->listOf("id")
                QuotationWorkspaces.id(module)!=null && path==listOf("options","props","details")->listOf("id")
                OperationWorkspaces.id(module)!=null && path==listOf("options","props","details")->listOf("id")
                module in setOf("projects","cutlist") && path==listOf("options","props","projects")->listOf("id")
                module in ModuleRuntime.registers && path==listOf("options","props","records")->listOf("id","project_id")
                else -> return null
            }
            return JSONArray((0 until rows.length()).map { i ->
                val row=rows.getJSONObject(i)
                val entry=JSONObject()
                for(key in keys)if(!row.isNull(key))entry.put(key,row.optString(key))
                if(module=="quotations" && path==listOf("options","props","records"))QuotationWorkspaces.index(row)?.let { ids ->
                    for(key in ids.keys())entry.put(key,ids.get(key))
                }
                entry
            })
        }
    }

    private var total:Int?=null
    private var sharingAvailable=false
    private val page=uri.getQueryParameter(if(name=="payments")"payment_page" else "page")?.toIntOrNull()?:1
    private fun param(key:String)=uri.getQueryParameter(key).orEmpty()

    private var zone=ZoneId.of("Asia/Kolkata")
    private var activityTotal:Int?=null
    private fun instant(text:String)=runCatching { OffsetDateTime.parse(text).toInstant() }.getOrNull()
    private fun bounds():Pair<LocalDate?,LocalDate?> {
        val today=now.atZone(zone).toLocalDate()
        val month=today.withDayOfMonth(1)
        val monday=today.with(DayOfWeek.MONDAY)
        return when(param("range")){
            "last_week" -> monday.minusWeeks(1) to monday.minusDays(1)
            "last_month" -> month.minusMonths(1) to month.minusDays(1)
            "this_month" -> month to today
            else -> uri.getQueryParameter("from")?.let { LocalDate.parse(it) } to
                uri.getQueryParameter("until")?.let { LocalDate.parse(it) }
        }
    }
    private var gstStart=""
    private var gstEnd=""
    fun prepare(props:JSONObject?) {
        if(name=="settings" && props!=null)props.optJSONArray("companySettingsSources")?.let {sources->
            // Authenticated legacy inline snapshots have no row index. Remove
            // their large/private raw forms from the listing as well.
            val index=CompanySettingsSources.inventory(sources)
            props.remove("companySettingsSources")
            props.put("companySettingsSourceIndex",index)
        }
        if(name=="gst" && props!=null){
            gstStart=uri.getQueryParameter("from")?:props.getString("gstFrom")
            gstEnd=uri.getQueryParameter("to")?:props.getString("gstTo")
            if(gstStart<props.optString("gstSavedFrom",props.getString("gstFrom")) || gstEnd>props.getString("gstTo"))gstEnd=""
        }
        if(name=="leads")zone=runCatching { ZoneId.of(props?.optString("timeZone").orEmpty()) }.getOrDefault(zone)
        sharingAvailable=props?.optBoolean("sharingAvailable")==true
    }

    fun projection(path:List<String>,index:JSONArray?):Pair<String,JSONArray>? {
        if(name!="settings" || path!=listOf("options","props","companySettingsSources"))return null
        // A missing or malformed Settings index must not fall back to opening
        // every source body. Refresh can replace it; it is never a write grant.
        return "companySettingsSourceIndex" to CompanySettingsSources.inventory(requireNotNull(index),true)
    }

    fun select(path:List<String>,index:JSONArray):List<Int> {
        val all=(0 until index.length()).toList()
        fun eq(field:String,value:String)=all.filter { index.getJSONObject(it).optString(field)==value }
        if(name==OperationRequestWorkspaces.DIRECTORY && path==listOf("options","props","projects"))return all
        OperationRequestWorkspaces.id(name)?.let {return all}
        if(name==OperationWorkOrderWorkspaces.DIRECTORY && path==listOf("options","props","projects"))return all
        OperationWorkOrderWorkspaces.id(name)?.let {return all}
        if(name==OperationStockWorkspaces.DIRECTORY && path==listOf("options","props","scopes"))return all
        if(name==OperationInspectionWorkspaces.DIRECTORY && path==listOf("options","props","projects"))return all
        if(name==OperationSnagWorkspaces.DIRECTORY && path==listOf("options","props","projects"))return all
        if(OperationStructureWorkspaces.directoryEntity(name)!=null && path==listOf("options","props","projects"))return all
        OperationStructureWorkspaces.id(name)?.let {return all}
        if(name==OperationPlanWorkspaces.DIRECTORY && path==listOf("options","props","projects"))return all
        OperationPlanWorkspaces.id(name)?.let {return all}
        if(name==OperationHandoverWorkspaces.DIRECTORY && path==listOf("options","props","projects"))return all
        OperationHandoverWorkspaces.id(name)?.let {return all}
        ProjectWorkspaces.id(name)?.let { return if(path.last() in setOf("materialOrderPermissionMembers","materialCashSources","materialTransitionSources","scheduleSources","lifecycleSources","marketplaceRequestSources","marketplaceRequestOffers","stageQcSources","stageQcPhotos","stageFieldSources","stageFieldPhotos"))all else eq("id",it) }
        QuotationWorkspaces.id(name)?.let { return eq("id",it) }
        OperationWorkspaces.id(name)?.let { return eq("id",it) }
        LeadWorkspaces.id(name)?.let { lead ->
            if(path.last()=="details")return eq("id",lead)
            if(path.last()=="activities") {
                total=index.length()
                return all.drop((page-1)*25).take(25)
            }
        }
        if(name=="gst" && path.last() in setOf("sales","purchases"))
            return all.filter { index.getJSONObject(it).getString("date") in gstStart..gstEnd }
        if(name=="leads" && path.last()=="scheduled"){
            val activity=param("activity")
            if(activity.isEmpty())return emptyList()
            val today=now.atZone(zone).toLocalDate()
            val queue=param("queue")
            val matches=all.filter { i->
                val row=index.getJSONObject(i)
                val date=instant(row.optString("date"))?:return@filter false
                val kind=row.optString("kind")
                (if(activity=="visits")kind=="visit" || row.optBoolean("meeting") else kind=="followup") &&
                    when(queue){
                        "overdue" -> date<now
                        "today" -> date.atZone(zone).toLocalDate()==today
                        "upcoming" -> date.atZone(zone).toLocalDate()>today
                        else -> true
                    }
            }
            activityTotal=matches.size
            return matches.drop((page-1)*25).take(25)
        }
        if(name=="leads" && param("activity").isNotEmpty())return emptyList()
        if(name=="leads")LeadWorkspaces.module(uri)?.let(LeadWorkspaces::id)?.let { lead ->
            // Earlier lead indexes did not include IDs. Keep their authenticated
            // full-reader fallback until the manifest has been rewritten.
            return if(all.any { !index.getJSONObject(it).has("id") })all else eq("id",lead)
        }
        if(name=="cutlist" && path.last()=="projects") {
            val id=uri.pathSegments.getOrNull(3)
            return when {
                id=="new" || id=="settings" || uri.getQueryParameter("project")!=null -> emptyList()
                id!=null && NativeCallUiPolicy.validConnection(id) -> eq("id",id)
                else -> all
            }
        }
        if(name=="projects") {
            val pathParts=uri.pathSegments
            return if(pathParts.size>=3 && pathParts[1]=="projects" && NativeCallUiPolicy.validConnection(pathParts[2]))
                eq("id",pathParts[2].lowercase()) else all
        }
        val matches=when(name) {
            "quotations" -> QuotationDirectory.positions(index,uri,sharingAvailable)
            "operations" ->return eq("id",param("project"))
            "sites" ->return eq(if(path.last()=="projects")"id" else "project_id",uri.pathSegments[2])
            "payments" -> {
                if(param("contract_id").isEmpty())all else {
                    require(all.all { index.getJSONObject(it).has("contract_id") })
                    eq("contract_id",param("contract_id"))
                }
            }
            "leads" -> {
                val (from,until)=bounds()
                val due=param("due")=="true"
                val query=param("q").trim()
                val exact=fields.filterKeys { param(it).isNotEmpty() }.map { (k,v)->v to param(k) }
                val list=all.filter { i->
                    val row=index.getJSONObject(i)
                    if(due && instant(row.optString("nextFollowUpAt"))?.let { it<=now }!=true)return@filter false
                    if(from!=null || until!=null){
                        val raw=row.optString("createdAt")
                        val date=instant(raw)?.atZone(ZoneOffset.UTC)?.toLocalDate()
                            ?:runCatching { LocalDate.parse(raw) }.getOrNull()?:return@filter false
                        if((from!=null && date<from) || (until!=null && date>until))return@filter false
                    }
                    exact.all { row.optString(it.first)==it.second } &&
                        (query.isEmpty() || search.any { row.optString(it).contains(query,true) })
                }
                when(param("sort")){
                    "oldest" ->list.sortedBy { index.getJSONObject(it).optString("createdAt") }
                    "updated" ->list.sortedByDescending { index.getJSONObject(it).optString("updatedAt") }
                    "followup" ->list.sortedBy { index.getJSONObject(it).optString("nextFollowUpAt").ifEmpty { "~" } }
                    "budget" ->list.sortedByDescending { val row=index.getJSONObject(it);row.optDouble("budgetMax",row.optDouble("budgetMin",0.0)) }
                    else -> list
                }
            }
            else -> {
                uri.pathSegments.getOrNull(3)?.let { return eq("id",it) }
                if(ModuleRuntime.projectFilter(name,uri)==null)all else eq("project_id",param("project"))
            }
        }
        total=matches.size
        return matches.drop((page-1)*25).take(25)
    }

    fun projectedTotal()=total

    fun leads(props:JSONObject):Boolean {
        if(param("activity").isNotEmpty() && props.optBoolean("directoryComplete")){
            props.put("rows",JSONArray()).put("page",page)
                .put("params",JSONObject(uri.queryParameterNames.associateWith { param(it) }))
            val raw=props.optJSONArray("scheduled")?:return true
            if(activityTotal==null){
                prepare(props)
                val path=listOf("options","props","scheduled")
                val positions=select(path,requireNotNull(index(name,path,raw)))
                props.put("scheduled",JSONArray(positions.map { raw.getJSONObject(it) }))
            }
            val count=requireNotNull(activityTotal)
            val next=Uri.parse("/dashboard/crm/leads").buildUpon().appendQueryParameter("activity",param("activity"))
            if(param("queue").isNotEmpty())next.appendQueryParameter("queue",param("queue"))
            props.put("activityTotal",count).put("activityNext",if(page*25<count)
                next.appendQueryParameter("page",(page+1).toString()).fragment("lead-activities").build().toString() else JSONObject.NULL)
            return true
        }
        props.remove("scheduled")
        if(!props.optBoolean("directoryComplete")) {
            if(uri.queryParameterNames.any { it!="view" })return false
            if(param("view").isNotEmpty()) props.getJSONObject("params").put("view",param("view"))
            return true
        }
        var rows=props.getJSONArray("rows")
        if(total==null) {
            prepare(props)
            val raw=rows
            val positions=select(listOf("rows"),requireNotNull(index("leads",listOf("options","props","rows"),raw)))
            rows=JSONArray(positions.map { raw.getJSONObject(it) })
            props.put("rows",rows)
        }
        val count=requireNotNull(total)
        if(page>1 && rows.length()==0)return false
        val params=JSONObject()
        for(k in uri.queryParameterNames)params.put(k,param(k))
        fun link(to:Int,tab:Uri?=null):String {
            val result=Uri.parse("/dashboard/crm/leads").buildUpon()
            for(k in uri.queryParameterNames)if(k!="page" && (tab==null || k !in setOf("stage_id","lifecycle")))
                result.appendQueryParameter(k,param(k))
            if(tab!=null)for(k in listOf("stage_id","lifecycle"))tab.getQueryParameter(k)?.let {result.appendQueryParameter(k,it)}
            if(to>1)result.appendQueryParameter("page",to.toString())
            return result.build().toString()
        }
        val tabs=props.optJSONArray("tabs")?:JSONArray()
        for(i in 0 until tabs.length()){
            val tab=tabs.getJSONObject(i)
            val target=Uri.parse(tab.getString("href"))
            val active=listOf("stage_id","lifecycle").all { target.getQueryParameter(it).orEmpty()==param(it) }
            tab.put("href",link(1,target)).put("active",active)
            if(active)tab.put("count",count)
        }
        val stats=props.optJSONArray("stats")?:JSONArray()
        for(i in 0 until stats.length()){
            val stat=stats.getJSONObject(i)
            if(stat.optString("icon")=="quotations")stat.put("value",(0 until rows.length()).count { rows.getJSONObject(it).optBoolean("quoteShared") }.toString())
        }
        props.put("count",count).put("page",page).put("params",params)
            .put("nextHref",if(page*25<count)link(page+1) else JSONObject.NULL)
            .put("prevHref",if(page>1)link(page-1) else JSONObject.NULL)
        return true
    }
}
