package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

/** Detailed leads have independent grants. Directory membership alone never
 * grants their history, quotations, editable fields or previously assigned work. */
internal object LeadWorkspaces {
    const val PREFIX="lead-workspaces:"
    private val hash=Regex("[0-9a-f]{64}")
    fun id(name:String):String?=name.removePrefix(PREFIX).takeIf {
        name.startsWith(PREFIX) && NativeCallUiPolicy.validConnection(it)
    }
    fun module(uri:Uri):String? {
        val path=uri.encodedPath?:return null
        if(!path.startsWith('/'))return null
        val parts=path.substring(1).split('/')
        if(parts.size!=4 || parts.take(3)!=listOf("dashboard","crm","leads") ||
            !NativeCallUiPolicy.validConnection(parts[3]))return null
        if(uri.queryParameterNames.any { it!="page" || uri.getQueryParameters(it).size!=1 })return null
        if("page" in uri.queryParameterNames && (uri.getQueryParameter("page")?.toIntOrNull()?:0) !in 1..200)return null
        return PREFIX+parts[3].lowercase()
    }

    fun permits(header:JSONObject,uri:Uri,owner:String):Boolean {
        val target=module(uri)?.let(::id)?:return false
        val access=header.optJSONObject("leadAccess")?:return false
        return header.optString("module")==PREFIX+target && header.optString("mobileScope")==owner &&
            access.optString("leadId")==target && access.optString("organizationId")==owner.substringAfter(':') &&
            access.optJSONObject("permissions")?.opt("view")==true
    }

    fun select(props:JSONObject,uri:Uri,projected:Int?=null):JSONObject?=runCatching {
        val target=module(uri)?.let(::id)?:return null
        val details=props.getJSONArray("details")
        require(details.length()==1)
        val row=details.getJSONObject(0)
        val data=row.getJSONObject("data")
        val lead=data.getJSONObject("lead")
        val access=props.getJSONObject("access")
        val permissions=data.getJSONObject("permissions")
        val grant=access.getJSONObject("permissions")
        require(row.getString("id")==target && lead.getString("id")==target &&
            access.getString("leadId")==target && lead.getString("organization_id")==access.getString("organizationId") &&
            permissions.opt("view")==true && grant.opt("view")==true &&
            permissions.keys().asSequence().toSet()==grant.keys().asSequence().toSet() &&
            permissions.keys().asSequence().all { permissions.get(it)==grant.get(it) })
        val history=props.getJSONArray("activities")
        val count=data.getInt("historyTotal")
        val page=uri.getQueryParameter("page")?.toIntOrNull()?:1
        require(count in 0..5000 && (projected?:history.length())==count && (page==1 || (page-1)*25<count))
        val start=if(projected==null)(page-1)*25 else 0
        val rows=(start until minOf(start+25,history.length())).map { history.getJSONObject(it) }
        require(rows.size==minOf(25,(count-(page-1)*25).coerceAtLeast(0)))
        val ids=rows.map { it.getString("id") }
        require(ids.distinct().size==ids.size && ids.all(NativeCallUiPolicy::validConnection))
        JSONObject(data.toString()).put("history",JSONArray(rows)).put("historyTotal",count).put("historyPage",page)
    }.getOrNull()

    fun member(c:Context,base:String,owner:String,lead:String):Boolean {
        if(!NativeCallUiPolicy.validConnection(lead))return false
        val uri=Uri.parse("/dashboard/crm/leads/$lead")
        val saved=LocalWork.directory(c,"$base:module:leads",DirectoryQuery("leads",uri))
        val duration=saved.optLong("leaseMs",OfflineGrant.DAY)
        if(saved.optString("mobileScope")!=owner || !hash.matches(saved.optString("version")) ||
            duration>OfflineGrant.duration("leads",Long.MAX_VALUE) || !OfflineGrant.valid(saved.optLong("verified"),duration,System.currentTimeMillis()))return false
        val options=saved.optJSONObject("options")?:return false
        if(options.optString("module")!="leads")return false
        val props=options.getJSONObject("props")
        if(!props.optBoolean("directoryComplete"))return false
        val rows=props.getJSONArray("rows")
        return (0 until rows.length()).any { rows.getJSONObject(it).optString("id")==lead } &&
            base==QuotationRuntime.key(c) && owner==ChatFiles.scope(c)
    }

    fun pending(leads:JSONArray,after:String,limit:Int=12):List<String> {
        require(limit in 1..5000)
        val ids=(0 until leads.length()).map { leads.getJSONObject(it).getString("id").lowercase() }
        require(ids.size<=5000 && ids.distinct().size==ids.size && ids.all(NativeCallUiPolicy::validConnection))
        if(ids.isEmpty())return emptyList()
        val start=(ids.indexOf(after)+1).coerceAtLeast(0)%ids.size
        return (0 until minOf(limit,ids.size)).map { ids[(start+it)%ids.size] }
    }
}
