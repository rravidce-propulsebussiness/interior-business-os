package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

/** One action on one actual operations register row. A parent register proves
 * current membership, while its independent detail grant supplies permission. */
internal object OperationWorkspaces {
    const val ACTION="milestone_progress"
    const val ENTITY="project_milestones"
    const val PREFIX="operation-workspaces:milestone_progress:"
    const val PATH="/dashboard/operations/command/milestone_progress"
    const val MAX_VERSION=9007199254740990L
    val statuses=setOf("not_started","in_progress","blocked","completed","cancelled")
    val finalStatuses=setOf("completed","cancelled")
    private val hash=Regex("[a-f0-9]{64}")
    private val accessKeys=setOf("schemaVersion","action","sourceEntity","sourceId","sourceVersion","sourceStatus","organizationId","projectId","permissions")
    fun version(value:Any?):Boolean=(value is Int || value is Long) && (value as Number).toLong() in 1..MAX_VERSION
    fun id(name:String):String?=name.removePrefix(PREFIX).takeIf {
        name.startsWith(PREFIX) && NativeCallUiPolicy.validConnection(it)
    }
    // Decoding is only used to reject malformed aliases, never to authorize a
    // form or choose its identity. module() accepts encodedPath literally.
    fun routeFamily(uri:Uri)=uri.path==PATH || uri.path?.startsWith("$PATH/")==true
    fun module(uri:Uri):String? {
        if(uri.encodedPath!=PATH || uri.encodedFragment!=null)return null
        val query=uri.encodedQuery?:return null
        val parts=query.split('&')
        if(parts.size !in 1..2)return null
        val values=linkedMapOf<String,String>()
        for(part in parts) {
            val pair=part.split('=')
            if(pair.size!=2 || pair[0] !in setOf("id","project") || pair[0] in values ||
                !NativeCallUiPolicy.validConnection(pair[1]))return null
            values[pair[0]]=pair[1].lowercase()
        }
        return values["id"]?.let {PREFIX+it}
    }
    fun validAccess(access:JSONObject):Boolean = access.keys().asSequence().toSet()==accessKeys &&
        access.opt("schemaVersion")==1 && access.optString("action")==ACTION && access.optString("sourceEntity")==ENTITY &&
        NativeCallUiPolicy.validConnection(access.optString("sourceId")) && version(access.opt("sourceVersion")) &&
        access.optString("sourceStatus") in statuses && NativeCallUiPolicy.validConnection(access.optString("organizationId")) &&
        NativeCallUiPolicy.validConnection(access.optString("projectId")) && access.optJSONObject("permissions")?.let {
            it.keys().asSequence().toSet()==setOf("view","submit") && it.opt("view") is Boolean && it.opt("submit") is Boolean &&
                (access.optString("sourceStatus") !in finalStatuses || it.opt("submit")==false)
        }==true
    fun permits(header:JSONObject,uri:Uri,owner:String):Boolean {
        val target=module(uri)?.let(::id)?:return false
        val access=header.optJSONObject("operationAccess")?:return false
        return validAccess(access) && header.optString("module")==PREFIX+target && header.optString("mobileScope")==owner &&
            access.optString("sourceId")==target && access.optString("organizationId")==owner.substringAfter(':') &&
            access.getJSONObject("permissions").opt("view")==true &&
            (uri.getQueryParameter("project")==null || uri.getQueryParameter("project")?.lowercase()==access.getString("projectId"))
    }
    fun valid(header:JSONObject,owner:String,id:String,now:Long):Boolean {
        val duration=header.optLong("leaseMs",OfflineGrant.DAY)
        return NativeCallUiPolicy.validConnection(id) && permits(header,Uri.parse("$PATH?id=$id"),owner) &&
            hash.matches(header.optString("version")) && duration<=OfflineGrant.DAY &&
            OfflineGrant.valid(header.optLong("verified"),duration,now)
    }
    fun select(props:JSONObject,uri:Uri):JSONObject?=runCatching {
        val target=module(uri)?.let(::id)?:return null
        val access=props.getJSONObject("access")
        require(validAccess(access) && access.getString("sourceId")==target && access.getJSONObject("permissions").getBoolean("view") &&
            (uri.getQueryParameter("project")==null || uri.getQueryParameter("project")?.lowercase()==access.getString("projectId")))
        val details=props.getJSONArray("details")
        require(details.length()==1)
        val entry=details.getJSONObject(0)
        val data=entry.getJSONObject("data")
        require(entry.getString("id")==target && data.keys().asSequence().toSet()==accessKeys+setOf("initial","choices"))
        for(key in accessKeys)require(EditorRecovery.fingerprint(data.get(key))==EditorRecovery.fingerprint(access.get(key)))
        val initial=data.getJSONObject("initial")
        require(initial.keys().asSequence().toSet()==setOf("id","version","status","completion_percentage","reason") &&
            initial.getString("id")==target && version(initial.opt("version")) && initial.getLong("version")==access.getLong("sourceVersion") &&
            initial.getString("status")==access.getString("sourceStatus") && initial.opt("completion_percentage") is String &&
            OperationCommands.percentage(initial.getString("completion_percentage")) && initial.opt("reason") is String &&
            initial.getString("reason").length<=10000 && data.getJSONObject("choices").length()==0)
        JSONObject(data.toString())
    }.getOrNull()

    fun index(row:JSONObject):JSONObject {
        require(NativeCallUiPolicy.validConnection(row.optString("id")) && NativeCallUiPolicy.validConnection(row.optString("project_id")) &&
            version(row.opt("version")) && row.optString("status") in statuses)
        return JSONObject().put("id",row.getString("id")).put("project_id",row.getString("project_id"))
            .put("version",row.getLong("version")).put("status",row.getString("status"))
    }
    fun inventory(rows:JSONArray):JSONArray {
        require(rows.length()<=5000)
        val result=JSONArray();val ids=mutableSetOf<String>()
        for(i in 0 until rows.length()) {
            val row=index(rows.getJSONObject(i));require(ids.add(row.getString("id")))
            result.put(row)
        }
        return result
    }
    fun matches(row:JSONObject,access:JSONObject):Boolean=validAccess(access) &&
        row.optString("id")==access.getString("sourceId") && row.optString("project_id")==access.getString("projectId") &&
        version(row.opt("version")) && row.getLong("version")==access.getLong("sourceVersion") &&
        row.optString("status")==access.getString("sourceStatus")
    fun register(c:Context,base:String,owner:String):JSONObject {
        require(base==QuotationRuntime.key(c) && owner==ChatFiles.scope(c))
        val key="$base:module:$ENTITY"
        val header=LocalWork.header(c,key)
        val duration=header.optLong("leaseMs",OfflineGrant.DAY)
        require(header.optString("module")==ENTITY && header.optString("mobileScope")==owner && header.opt("directoryComplete")==true &&
            hash.matches(header.optString("version")) && duration<=OfflineGrant.DAY &&
            OfflineGrant.valid(header.optLong("verified"),duration,System.currentTimeMillis()))
        val rows=header.optJSONArray("operationMembers")?:run {
            val full=LocalWork.read(c,key)
            require(full.optString("version")==header.getString("version"))
            inventory(full.getJSONObject("options").getJSONObject("props").getJSONArray("records"))
        }
        require(LocalWork.header(c,key).optString("version")==header.getString("version") &&
            base==QuotationRuntime.key(c) && owner==ChatFiles.scope(c))
        return JSONObject().put("rows",rows).put("submit",header.optJSONObject("actions")?.opt("milestoneProgress")==true)
    }
    fun member(c:Context,base:String,owner:String,id:String,access:JSONObject?=null):Boolean=runCatching {
        if(!NativeCallUiPolicy.validConnection(id))return false
        val rows=register(c,base,owner).getJSONArray("rows")
        (0 until rows.length()).any {val row=rows.getJSONObject(it);row.optString("id")==id && (access==null || matches(row,access))}
    }.getOrDefault(false)
    fun canOpen(props:JSONObject,row:JSONObject):Boolean=props.optString("entity")==ENTITY && props.opt("directoryComplete")==true &&
        props.optJSONObject("actions")?.opt("milestoneProgress")==true && runCatching {index(row)}.isSuccess &&
        row.optString("status") !in finalStatuses
    fun pending(rows:JSONArray,after:String,limit:Int=12):List<String> {
        require(limit in 1..5000)
        val checked=inventory(rows)
        val ids=(0 until checked.length()).map {checked.getJSONObject(it)}.filter {it.getString("status") !in finalStatuses}.map {it.getString("id")}
        if(ids.isEmpty())return emptyList()
        val start=(ids.indexOf(after)+1).coerceAtLeast(0)%ids.size
        return (0 until minOf(limit,ids.size)).map {ids[(start+it)%ids.size]}
    }
}
