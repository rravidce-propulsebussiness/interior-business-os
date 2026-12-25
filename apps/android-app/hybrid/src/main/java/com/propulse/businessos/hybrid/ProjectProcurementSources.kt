package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

/** Ordering delegation and a homeowner's supplier cash declaration have separate
 * typed sources. Neither source grants a company-ledger or payment approval. */
internal object ProjectProcurementSources {
    const val PERMISSION="material_order_permission"
    const val CASH="material_homeowner_cash"
    val operations=setOf(PERMISSION,CASH)
    private val roles=setOf("manager","architect","structural_designer","site_engineer","watchman","quality_inspector","procurement")
    private fun fields(value:JSONObject)=value.keys().asSequence().toSet()
    fun uuid(value:String)=ProjectMaterialTransitionSources.uuid(value)
    fun context(value:String)=ProjectMaterialTransitionSources.context(value)
    fun version(value:Any?)=ProjectMaterialTransitionSources.version(value)
    fun maxVersion(operation:String)=if(operation==PERMISSION)2147483646L else 2147483600L
    fun sourceId(operation:String,recordId:String):String {
        require(operation in operations && uuid(recordId));return "$operation:$recordId"
    }
    fun locator(value:String):Pair<String,String> {
        val parts=value.split(':');require(parts.size==2 && parts[0] in operations && uuid(parts[1]));return parts[0] to parts[1]
    }
    fun validLocator(value:String)=runCatching {locator(value);true}.getOrDefault(false)
    fun validLocator(project:String,value:String)=uuid(project) && runCatching {val (operation,record)=locator(value);operation!=PERMISSION || record==project}.getOrDefault(false)
    data class Target(val operation:String,val projectId:String,val recordId:String,val context:String,val version:Long,
                      val material:ProjectMaterialTransitionSources.Target?=null) {
        val id get()=sourceId(operation,recordId)
        val item get()=material?.item?:"Material ordering permission"
        fun publicJson()=material?.publicJson()?:JSONObject().put("context",context).put("version",version)
        fun json()=JSONObject().put("operation",operation).put("projectId",projectId).put("recordId",recordId).put("target",publicJson())
    }
    fun target(value:JSONObject):Target {
        require(fields(value)==setOf("operation","projectId","recordId","target"))
        return selected(value.getString("operation"),value.getString("projectId"),value.getString("recordId"),value.getJSONObject("target"))
    }
    fun selected(operation:String,project:String,record:String,value:JSONObject):Target {
        require(operation in operations && uuid(project) && uuid(record))
        if(operation==PERMISSION) {
            require(record==project && fields(value)==setOf("context","version") && context(value.optString("context")) && version(value.opt("version")))
            return Target(operation,project,record,value.getString("context"),value.getLong("version"))
        }
        val material=ProjectMaterialTransitionSources.selected(project,value)
        val reference=material.state.reference.trim(' ')
        require(record==material.materialId && material.status in setOf("ordered","received") && material.state.source in setOf("outside","marketplace") &&
            reference.codePointCount(0,reference.length)>=3 && (material.state.source!="marketplace" || material.state.marketplaceOrderId!=null && material.state.marketplaceStatus=="accepted"))
        return Target(operation,project,record,material.context,material.version,material)
    }
    fun selected(project:String,source:String,value:JSONObject)=locator(source).let {(operation,record)->selected(operation,project,record,value)}
    fun seed(operation:String):JSONObject {
        require(operation in operations)
        return if(operation==PERMISSION)JSONObject().put("user_id","").put("allowed","true") else
            JSONObject().put("supplier","").put("amount","").put("paid_date","").put("reference","").put("note","")
    }
    data class Member(val userId:String,val label:String,val role:String,val canOrder:Boolean) {
        fun json()=JSONObject().put("userId",userId).put("label",label).put("role",role).put("canOrder",canOrder)
    }
    fun members(value:JSONArray):List<Member> {
        require(value.length()<=250);val seen=mutableSetOf<String>()
        return (0 until value.length()).map {i->val row=value.getJSONObject(i);val label=row.opt("label")
            require(fields(row)==setOf("userId","label","role","canOrder") && uuid(row.optString("userId")) && seen.add(row.getString("userId")) &&
                label is String && label.length<=400 && label.codePointCount(0,label.length) in 1..200 && ProjectStageQcSources.unicode(label) &&
                row.optString("role") in roles && row.opt("canOrder") is Boolean)
            Member(row.getString("userId"),label,row.getString("role"),row.getBoolean("canOrder"))
        }.sortedBy {it.userId}
    }
    fun memberInventory(value:JSONArray):JSONArray {members(value);return JSONArray(value.toString())}
    fun source(operation:String,value:JSONObject):JSONObject {
        require(operation in operations && fields(value).containsAll(setOf("submit","blockers","currentValues")) && value.opt("submit") is Boolean)
        val raw=JSONObject(value.toString());raw.remove("submit");raw.remove("blockers");raw.remove("currentValues")
        val project="00000000-0000-4000-8000-000000000000"
        val target=selected(operation,project,if(operation==PERMISSION)project else raw.getString("materialId"),raw)
        val blockers=value.getJSONArray("blockers");require(blockers.length()<=100 && (0 until blockers.length()).all {blockers.opt(it) is String && blockers.getString(it).length<=1000})
        val current=value.getJSONObject("currentValues");ProjectProcurementCommands.validateValues(operation,current)
        require(EditorRecovery.fingerprint(current)==EditorRecovery.fingerprint(seed(operation)) && (target.version<=maxVersion(operation) || !value.getBoolean("submit")))
        return raw.put("submit",value.getBoolean("submit")).put("blockers",JSONArray(blockers.toString())).put("currentValues",JSONObject(current.toString()))
    }
    fun cashInventory(rows:JSONArray):JSONArray {
        require(rows.length()<=250);val seen=mutableSetOf<String>();val result=JSONArray()
        for(i in 0 until rows.length()) {val row=source(CASH,rows.getJSONObject(i));require(seen.add(row.getString("materialId")));result.put(row)}
        return result
    }
    data class Policy(val today:String,val maxDate:String) {
        fun json()=JSONObject().put("today",today).put("maxDate",maxDate)
        fun accepts(value:String)=ProjectMaterialTransitionSources.date(value) && value<=maxDate
    }
    fun policy(value:JSONObject):Policy {
        require(fields(value)==setOf("today","maxDate") && value.opt("today") is String && value.opt("maxDate") is String &&
            ProjectMaterialTransitionSources.date(value.getString("today")) && value.getString("today")==value.getString("maxDate"))
        return Policy(value.getString("today"),value.getString("maxDate"))
    }
    data class Grant(val operation:String,val target:Target?,val submit:Boolean,val members:List<Member> = emptyList(),val policy:Policy?=null) {
        val writable get()=operation in operations && submit && target!=null && target.operation==operation && target.version<=maxVersion(operation) &&
            (if(operation==PERMISSION)members.isNotEmpty() else policy!=null)
        fun seed()=ProjectProcurementSources.seed(operation)
        fun accepts(values:JSONObject)=writable && if(operation==PERMISSION)members.any {it.userId==values.optString("user_id")} else policy?.accepts(values.optString("paid_date"))==true
    }
    fun grant(header:JSONObject,owner:String,project:String,sourceId:String,now:Long,member:Boolean):Grant?=runCatching {
        val (operation,record)=locator(sourceId);require(operation!=PERMISSION || record==project)
        require(ProjectScheduleSources.readable(header,owner,project,now,member))
        val access=header.getJSONObject("projectAccess");val capability=access.getJSONObject(if(operation==PERMISSION)"materialOrderPermission" else "materialCash")
        require(access.optString("projectId")==project && access.optString("organizationId")==owner.substringAfter(':') &&
            fields(capability)==setOf("schemaVersion","complete","submit") && capability.opt("schemaVersion")==1 && capability.opt("complete")==true && capability.opt("submit") is Boolean)
        val entries=if(operation==CASH)cashInventory(header.getJSONArray("materialCashMembers")) else JSONArray()
        val current=if(operation==PERMISSION)header.optJSONObject("materialOrderPermissionSource")?.let {source(operation,it)} else
            (0 until entries.length()).map {entries.getJSONObject(it)}.singleOrNull {it.getString("materialId")==record}
        val target=current?.let {val raw=JSONObject(it.toString());raw.remove("submit");raw.remove("blockers");raw.remove("currentValues");selected(operation,project,record,raw)}
        val team=if(operation==PERMISSION)members(header.getJSONArray("materialOrderPermissionMembers")) else emptyList()
        val policy=if(operation==CASH && !header.isNull("materialCashPolicy"))policy(header.getJSONObject("materialCashPolicy")) else null
        require(operation!=CASH || !capability.getBoolean("submit") || policy!=null)
        require(operation!=PERMISSION || !capability.getBoolean("submit") || current!=null)
        require(capability.getBoolean("submit") || current==null && team.isEmpty() && entries.length()==0)
        Grant(operation,target,capability.getBoolean("submit") && current?.getBoolean("submit")==true,team,policy)
    }.getOrNull()
    data class Snapshot(val grant:Grant,val expected:Map<String,String>)
    fun read(c:Context,owner:String,menu:String,project:String,source:String):Snapshot {
        val (operation,record)=locator(source);require(operation!=PERMISSION || record==project)
        val read=ProjectScheduleSources.readProject(c,owner,menu,project)
        return Snapshot(grant(read.header,owner,project,source,System.currentTimeMillis(),true)?:Grant(operation,null,false),read.expected)
    }
    fun route(page:Uri,project:String,action:String)=ProjectMaterialTransitionSources.route(page,project,action)
}
