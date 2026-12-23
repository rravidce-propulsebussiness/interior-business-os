package com.propulse.businessos.hybrid

import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

/** Indexes are sealed inside the existing authenticated document, never SQL columns. */
internal class DirectoryQuery(private val name:String,private val uri:Uri) {
    companion object {
        private val fields=mapOf("stage_id" to "stageId","priority" to "priority","lifecycle" to "lifecycle",
            "branch_id" to "branchId","source_id" to "sourceId")
        private val search=listOf("name","companyName","location","number","email","phone","phoneNormalized")
        fun accepts(uri:Uri):Boolean {
            if(uri.encodedPath!="/dashboard/crm/leads")return false
            return uri.queryParameterNames.all { key ->
                val value=uri.getQueryParameter(key).orEmpty()
                uri.getQueryParameters(key).size==1 && when(key){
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
            if(module in OperationWorkspaces.entities && path==listOf("options","props","records"))
                return runCatching {OperationWorkspaces.inventory(rows,module)}.getOrNull()
            if(ProjectWorkspaces.id(module)!=null && path==listOf("options","props","scheduleSources"))
                return runCatching {ProjectScheduleSources.inventory(rows)}.getOrNull()
            val keys=when {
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

    fun prepare(props:JSONObject?) {
        sharingAvailable=props?.optBoolean("sharingAvailable")==true
    }

    fun select(path:List<String>,index:JSONArray):List<Int> {
        val all=(0 until index.length()).toList()
        fun eq(field:String,value:String)=all.filter { index.getJSONObject(it).optString(field)==value }
        ProjectWorkspaces.id(name)?.let { return if(path.last()=="scheduleSources")all else eq("id",it) }
        QuotationWorkspaces.id(name)?.let { return eq("id",it) }
        OperationWorkspaces.id(name)?.let { return eq("id",it) }
        LeadWorkspaces.id(name)?.let { lead ->
            if(path.last()=="details")return eq("id",lead)
            if(path.last()=="activities") {
                total=index.length()
                return all.drop((page-1)*25).take(25)
            }
        }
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
                val query=param("q").trim()
                val exact=fields.filterKeys { param(it).isNotEmpty() }.map { (k,v)->v to param(k) }
                val list=all.filter { i->
                    val row=index.getJSONObject(i)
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
        if(!props.optBoolean("directoryComplete")) {
            if(uri.queryParameterNames.any { it!="view" })return false
            if(param("view").isNotEmpty()) props.getJSONObject("params").put("view",param("view"))
            return true
        }
        var rows=props.getJSONArray("rows")
        if(total==null) {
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
