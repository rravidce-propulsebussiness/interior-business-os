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
    const val NOTE="site_note"
    const val TASK_PROGRESS="task_progress"
    const val TASKS="project_tasks"
    const val ROOT_PREFIX="operation-workspaces:"
    data class Membership(val entity:String,val statuses:Set<String>)
    private val membershipSchemas=listOf(Membership(ENTITY,statuses),Membership(TASKS,setOf("todo","in_progress","blocked","done","cancelled"))).associateBy {it.entity}
    val entities=membershipSchemas.keys
    fun membership(entity:String)=membershipSchemas[entity]
    data class Definition(val action:String,val entity:String,val flag:String,val label:String,val finalStatuses:Set<String>) {
        val prefix="$ROOT_PREFIX$action:"
        val path="/dashboard/operations/command/$action"
        val statuses get()=requireNotNull(OperationWorkspaces.membership(entity)).statuses
        fun name(id:String)=prefix+id
    }
    val definitions=listOf(
        Definition(ACTION,ENTITY,"milestoneProgress","Milestone progress",finalStatuses),
        Definition(NOTE,TASKS,"siteNote","Site note",emptySet()),
        Definition(TASK_PROGRESS,TASKS,"taskProgress","Task progress",setOf("done","cancelled"))
    )
    fun definition(action:String)=requireNotNull(definitions.singleOrNull {it.action==action}) {"Unsupported saved operation"}
    fun actionsForEntity(entity:String)=definitions.filter {it.entity==entity}
    fun forModule(name:String)=definitions.singleOrNull {name.startsWith(it.prefix) && NativeCallUiPolicy.validConnection(name.removePrefix(it.prefix))}
    private val hash=Regex("[a-f0-9]{64}")
    private val accessKeys=setOf("schemaVersion","action","sourceEntity","sourceId","sourceVersion","sourceStatus","organizationId","projectId","permissions")
    fun version(value:Any?):Boolean=(value is Int || value is Long) && (value as Number).toLong() in 1..MAX_VERSION
    fun id(name:String):String?=forModule(name)?.let {name.removePrefix(it.prefix)}
    // Decoding is only used to reject malformed aliases, never to authorize a
    // form or choose its identity. module() accepts encodedPath literally.
    fun routeFamily(uri:Uri)=definitions.any {uri.path==it.path || uri.path?.startsWith("${it.path}/")==true}
    fun module(uri:Uri):String? {
        val action=definitions.singleOrNull {uri.encodedPath==it.path}?:return null
        if(uri.encodedFragment!=null)return null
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
        return values["id"]?.let(action::name)
    }
    fun validAccess(access:JSONObject):Boolean {
        val action=definitions.singleOrNull {it.action==access.optString("action")}?:return false
        return access.keys().asSequence().toSet()==accessKeys &&
        access.opt("schemaVersion")==1 && access.optString("sourceEntity")==action.entity &&
        NativeCallUiPolicy.validConnection(access.optString("sourceId")) && version(access.opt("sourceVersion")) &&
        access.optString("sourceStatus") in action.statuses && NativeCallUiPolicy.validConnection(access.optString("organizationId")) &&
        NativeCallUiPolicy.validConnection(access.optString("projectId")) && access.optJSONObject("permissions")?.let {
            it.keys().asSequence().toSet()==(if(action.action==TASK_PROGRESS)setOf("view","submit","complete") else setOf("view","submit")) &&
                it.opt("view") is Boolean && it.opt("submit") is Boolean && (action.action!=TASK_PROGRESS || it.opt("complete") is Boolean) &&
                (action.action!=TASK_PROGRESS || it.opt("submit")==true || it.opt("complete")==false) &&
                (access.optString("sourceStatus") !in action.finalStatuses || it.opt("submit")==false)
        }==true
    }
    fun permits(header:JSONObject,uri:Uri,owner:String):Boolean {
        val name=module(uri)?:return false
        val action=forModule(name)?:return false
        val target=id(name)?:return false
        val access=header.optJSONObject("operationAccess")?:return false
        return validAccess(access) && access.optString("action")==action.action && header.optString("module")==name && header.optString("mobileScope")==owner &&
            access.optString("sourceId")==target && access.optString("organizationId")==owner.substringAfter(':') &&
            access.getJSONObject("permissions").opt("view")==true &&
            (uri.getQueryParameter("project")==null || uri.getQueryParameter("project")?.lowercase()==access.getString("projectId"))
    }
    fun valid(header:JSONObject,owner:String,id:String,now:Long,action:String=ACTION):Boolean {
        val duration=header.optLong("leaseMs",OfflineGrant.DAY)
        val type=definitions.singleOrNull {it.action==action}?:return false
        return NativeCallUiPolicy.validConnection(id) && permits(header,Uri.parse("${type.path}?id=$id"),owner) &&
            hash.matches(header.optString("version")) && duration<=OfflineGrant.DAY &&
            OfflineGrant.valid(header.optLong("verified"),duration,now)
    }
    fun select(props:JSONObject,uri:Uri):JSONObject?=runCatching {
        val name=module(uri)?:return null
        val action=requireNotNull(forModule(name))
        val target=requireNotNull(id(name))
        val access=props.getJSONObject("access")
        require(validAccess(access) && access.getString("action")==action.action && access.getString("sourceId")==target && access.getJSONObject("permissions").getBoolean("view") &&
            (uri.getQueryParameter("project")==null || uri.getQueryParameter("project")?.lowercase()==access.getString("projectId")))
        val details=props.getJSONArray("details")
        require(details.length()==1)
        val entry=details.getJSONObject(0)
        val data=entry.getJSONObject("data")
        require(entry.getString("id")==target && data.keys().asSequence().toSet()==accessKeys+setOf("initial","choices"))
        for(key in accessKeys)require(EditorRecovery.fingerprint(data.get(key))==EditorRecovery.fingerprint(access.get(key)))
        val initial=data.getJSONObject("initial")
        require(initial.getString("id")==target && version(initial.opt("version")) && initial.getLong("version")==access.getLong("sourceVersion") &&
            data.getJSONObject("choices").length()==0)
        when(action.action) {
            ACTION -> require(initial.keys().asSequence().toSet()==setOf("id","version","status","completion_percentage","reason") &&
                initial.getString("status")==access.getString("sourceStatus") && initial.opt("completion_percentage") is String &&
                OperationCommands.percentage(initial.getString("completion_percentage")) && initial.opt("reason") is String && initial.getString("reason").length<=10000)
            NOTE -> require(initial.keys().asSequence().toSet()==setOf("id","version","note") && initial.opt("note") is String && initial.getString("note").isEmpty())
            TASK_PROGRESS -> require(initial.keys().asSequence().toSet()==setOf("id","version","status","completion_percentage","reason") &&
                initial.getString("status")==access.getString("sourceStatus") && initial.opt("completion_percentage") is String &&
                OperationCommands.taskPercentage(initial.getString("completion_percentage")) && initial.opt("reason") is String && initial.getString("reason").isEmpty())
        }
        JSONObject(data.toString())
    }.getOrNull()

    fun index(row:JSONObject,entity:String=ENTITY):JSONObject {
        val schema=requireNotNull(membership(entity))
        require(NativeCallUiPolicy.validConnection(row.optString("id")) && NativeCallUiPolicy.validConnection(row.optString("project_id")) &&
            version(row.opt("version")) && row.optString("status") in schema.statuses)
        return JSONObject().put("id",row.getString("id")).put("project_id",row.getString("project_id"))
            .put("version",row.getLong("version")).put("status",row.getString("status"))
    }
    fun inventory(rows:JSONArray,entity:String=ENTITY):JSONArray {
        require(rows.length()<=5000)
        val result=JSONArray();val ids=mutableSetOf<String>()
        for(i in 0 until rows.length()) {
            val row=index(rows.getJSONObject(i),entity);require(ids.add(row.getString("id")))
            result.put(row)
        }
        return result
    }
    fun matches(row:JSONObject,access:JSONObject):Boolean=validAccess(access) &&
        row.optString("id")==access.getString("sourceId") && row.optString("project_id")==access.getString("projectId") &&
        version(row.opt("version")) && row.getLong("version")==access.getLong("sourceVersion") &&
        row.optString("status")==access.getString("sourceStatus")
    fun register(c:Context,base:String,owner:String,action:String=ACTION):JSONObject {
        val type=definition(action)
        val source=registerEntity(c,base,owner,type.entity)
        return JSONObject().put("rows",source.getJSONArray("rows")).put("submit",source.getJSONObject("actions").opt(type.flag)==true)
    }
    fun registerEntity(c:Context,base:String,owner:String,entity:String):JSONObject {
        requireNotNull(membership(entity))
        require(base==QuotationRuntime.key(c) && owner==ChatFiles.scope(c))
        val key="$base:module:$entity"
        val header=LocalWork.header(c,key)
        val duration=header.optLong("leaseMs",OfflineGrant.DAY)
        require(header.optString("module")==entity && header.optString("mobileScope")==owner && header.opt("directoryComplete")==true &&
            hash.matches(header.optString("version")) && duration<=OfflineGrant.DAY &&
            OfflineGrant.valid(header.optLong("verified"),duration,System.currentTimeMillis()))
        val rows=header.optJSONArray("operationMembers")?:run {
            val full=LocalWork.read(c,key)
            require(full.optString("version")==header.getString("version"))
            inventory(full.getJSONObject("options").getJSONObject("props").getJSONArray("records"),entity)
        }
        inventory(rows,entity)
        require(LocalWork.header(c,key).optString("version")==header.getString("version") &&
            base==QuotationRuntime.key(c) && owner==ChatFiles.scope(c))
        return JSONObject().put("rows",rows).put("actions",header.optJSONObject("actions")?:JSONObject())
    }
    fun member(c:Context,base:String,owner:String,id:String,access:JSONObject?=null,action:String=access?.optString("action")?:ACTION):Boolean=runCatching {
        if(!NativeCallUiPolicy.validConnection(id))return false
        if(access!=null && access.optString("action")!=action)return false
        val rows=register(c,base,owner,action).getJSONArray("rows")
        (0 until rows.length()).any {val row=rows.getJSONObject(it);row.optString("id")==id && (access==null || matches(row,access))}
    }.getOrDefault(false)
    fun canOpen(props:JSONObject,row:JSONObject,action:String=ACTION):Boolean {
        val type=definition(action)
        return props.optString("entity")==type.entity && props.opt("directoryComplete")==true &&
            props.optJSONObject("actions")?.opt(type.flag)==true && runCatching {index(row,type.entity)}.isSuccess && row.optString("status") !in type.finalStatuses
    }
    fun pending(rows:JSONArray,after:String,limit:Int=12,action:String=ACTION):List<String> {
        require(limit in 1..5000)
        val type=definition(action)
        val checked=inventory(rows,type.entity)
        val ids=(0 until checked.length()).map {checked.getJSONObject(it)}.filter {it.getString("status") !in type.finalStatuses}.map {it.getString("id")}
        if(ids.isEmpty())return emptyList()
        val start=(ids.indexOf(after)+1).coerceAtLeast(0)%ids.size
        return (0 until minOf(limit,ids.size)).map {ids[(start+it)%ids.size]}
    }
}
