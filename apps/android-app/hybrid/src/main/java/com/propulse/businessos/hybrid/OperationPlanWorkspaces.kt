package com.propulse.businessos.hybrid

import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

/** An independent project read grant supplies frozen plan sources
 * and complete creation managers. A cached operations register is never an edit grant. */
internal object OperationPlanWorkspaces {
    const val PREFIX="operation-plan-workspaces:"
    const val CHOOSER="operation-plan-project-chooser"
    const val DIRECTORY="operation-plan-projects"
    data class Route(val operation:String,val projectId:String,val recordId:String?)
    fun id(name:String)=name.takeIf {it.startsWith(PREFIX)}?.removePrefix(PREFIX)?.takeIf(OperationPlanSources::uuid)
    fun revalidate(name:String)=id(name)!=null || name in setOf("execution_plans","execution_plan_revisions",CHOOSER)
    fun invalidated(current:String?,denied:String?)=current!=null &&
        (current==CHOOSER && denied==DIRECTORY || current in setOf("execution_plans","execution_plan_revisions") && denied?.let(::id)!=null)
    fun chooser(uri:Uri)=uri.encodedPath=="/dashboard/operations/command/plan_create" && uri.encodedQuery==null && uri.encodedFragment==null
    fun projectInventory(rows:JSONArray):JSONArray {
        require(rows.length()<=250)
        val result=(0 until rows.length()).map {i->val row=rows.getJSONObject(i)
            require(OperationPlanSources.fields(row)==setOf("id","label") && OperationPlanSources.uuid(row.optString("id")) &&
                row.opt("label") is String && row.getString("label").length in 1..2000 && ProjectStageQcSources.unicode(row.getString("label")))
            JSONObject(row.toString())
        }
        require(result.map {it.getString("id")}.distinct().size==result.size);return JSONArray(result)
    }
    fun directoryAccess(value:JSONObject)=OperationPlanSources.fields(value)==setOf("schemaVersion","complete","view") &&
        value.opt("schemaVersion")==1 && value.opt("complete")==true && value.opt("view")==true
    fun directoryReadable(header:JSONObject,owner:String,now:Long):Boolean=runCatching {
        require(owner.length==73 && OperationPlanSources.uuid(owner.substringBefore(':')) && OperationPlanSources.uuid(owner.substringAfter(':')))
        val duration=header.optLong("leaseMs",OfflineGrant.DAY)
        require(header.optString("mobileScope")==owner && header.optString("module")==DIRECTORY &&
            header.optString("planProjectOrganizationId")==owner.substringAfter(':') && directoryAccess(header.getJSONObject("planProjectAccess")) &&
            Regex("[a-f0-9]{64}").matches(header.optString("version")) && duration<=OfflineGrant.DAY && OfflineGrant.valid(header.optLong("verified"),duration,now))
        projectInventory(header.getJSONArray("planProjectMembers"));true
    }.getOrDefault(false)
    fun projectChoices(rows:JSONArray)=JSONObject().put("projects",projectInventory(rows)).put("local",true)
    fun directoryMembers(header:JSONObject,owner:String,now:Long):List<String> {
        if(!directoryReadable(header,owner,now))return emptyList()
        val rows=header.getJSONArray("planProjectMembers");return (0 until rows.length()).map {rows.getJSONObject(it).getString("id")}
    }
    /** Retained identities only schedule independently authorized module reads.
     * They never renew an old grant, move a command or dispatch an original. */
    fun retainedProjects(owner:String,menu:String,history:JSONObject,load:(String)->JSONObject):List<String> {
        require(Regex("[a-f0-9]{64}").matches(menu))
        val menus=(ProtectedOriginals.menus(owner,history)+menu).distinct();require(menus.size<=64)
        val projects=mutableSetOf<String>()
        for(sourceMenu in menus) {
            val queue=load(EditorRecovery.store(owner,sourceMenu))
            runCatching {OperationPlanDrafts.sourceIndex(queue)}.getOrNull()?.let {index->
                for(key in index.keys().asSequence())projects.add(index.getJSONObject(key).getString("projectId"))
            }
            for(ref in OperationPlanLegacyOriginals.references(sourceMenu,queue))projects.add(ref.projectId)
        }
        require(projects.size<=1000);return projects.sorted()
    }
    fun routeFamily(uri:Uri)=OperationPlanSources.operations.any {uri.path=="/dashboard/operations/command/$it" || uri.path?.startsWith("/dashboard/operations/command/$it/")==true}
    fun route(uri:Uri):Route?=runCatching {
        val operation=OperationPlanSources.operations.singleOrNull {uri.encodedPath=="/dashboard/operations/command/$it"}?:return null
        require(uri.encodedFragment==null);val parts=requireNotNull(uri.encodedQuery).split('&');val values=linkedMapOf<String,String>()
        for(part in parts) {
            val pair=part.split('=');require(pair.size==2 && pair[0] in setOf("id","project","contract") && pair[0] !in values && OperationPlanSources.uuid(pair[1]));values[pair[0]]=pair[1]
        }
        if(operation==OperationPlanSources.CREATE)require(values.keys==setOf("project") || values.keys==setOf("project","contract"))
        else require(values.keys==setOf("id","project"))
        Route(operation,values.getValue("project"),values[if(operation==OperationPlanSources.CREATE)"contract" else "id"])
    }.getOrNull()
    fun module(uri:Uri)=route(uri)?.let {PREFIX+it.projectId}
    fun context(props:JSONObject,owner:String,project:String):JSONObject {
        require(OperationPlanSources.fields(props)==setOf("organizationId","projectId","access","creations","sources","managers","readiness","reason") &&
            OperationPlanSources.uuid(project) && props.optString("organizationId")==owner.substringAfter(':') && props.optString("projectId")==project)
        val access=props.getJSONObject("access");require(OperationPlanSources.access(access))
        fun sourceRows(field:String,creation:Boolean):List<JSONObject> {
            val rows=props.getJSONArray(field);require(rows.length()<=if(creation)250 else 500)
            return (0 until rows.length()).map {OperationPlanSources.source(rows.getJSONObject(it))}.also {sources->
                require(sources.all {(it.getString("kind")=="creation")==creation})
                for(s in sources)s.optJSONObject("plan")?.let {require(it.getString("organization_id")==owner.substringAfter(':') && it.getString("project_id")==project)}
            }
        }
        val creations=sourceRows("creations",true);val sources=sourceRows("sources",false);val all=creations+sources
        require(all.map(OperationPlanSources::sourceIdentity).distinct().size==all.size)
        val managers=OperationPlanSources.managers(props.getJSONArray("managers"));val readiness=if(props.isNull("readiness"))null else OperationPlanSources.readiness(props.getJSONObject("readiness"))
        if(access.getBoolean("complete")) {
            require(access.getBoolean("view") && props.isNull("reason") && readiness!=null && access.getBoolean("submit")==all.any {it.getJSONArray("actions").length()>0})
            require(all.all {EditorRecovery.fingerprint(it.getJSONObject("readiness"))==EditorRecovery.fingerprint(readiness)})
        } else require(!access.getBoolean("submit") && all.isEmpty() && managers.length()==0 && readiness==null && props.opt("reason") is String && props.getString("reason").length in 1..1000)
        OperationPlanSources.consistent(OperationPlanSources.inventory(JSONArray(creations),true),OperationPlanSources.inventory(JSONArray(sources),false))
        require(OperationPlanSources.contextBytes(access,OperationPlanSources.inventory(JSONArray(creations),true),OperationPlanSources.inventory(JSONArray(sources),false),managers,readiness,props.opt("reason"))<=OperationPlanSources.MAX_CONTEXT_BYTES)
        return JSONObject().put("organizationId",props.getString("organizationId")).put("projectId",project).put("access",JSONObject(access.toString()))
            .put("creations",JSONArray(creations)).put("sources",JSONArray(sources)).put("managers",managers).put("readiness",readiness?:JSONObject.NULL).put("reason",props.opt("reason")?:JSONObject.NULL)
    }
    fun select(props:JSONObject,uri:Uri,owner:String):JSONObject?=runCatching {
        val selected=route(uri)?:return null
        val result=context(props,owner,selected.projectId);require(result.getJSONObject("access").getBoolean("view"))
        result.put("action",selected.operation).put("recordId",selected.recordId?:JSONObject.NULL)
    }.getOrNull()
}
