package com.propulse.businessos.hybrid

import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

/** An independent project read grant supplies work order sources and complete
 * choices. A cached operations register is never an edit grant. */
internal object OperationWorkOrderWorkspaces {
    const val PREFIX="operation-work-order-workspaces:"
    const val CHOOSER="operation-work-order-project-chooser"
    const val DIRECTORY="operation-work-order-projects"
    data class Route(val operation:String,val projectId:String?,val targetId:String?)
    fun id(name:String)=name.takeIf {it.startsWith(PREFIX)}?.removePrefix(PREFIX)?.takeIf(OperationWorkOrderSources::uuid)
    fun revalidate(name:String)=id(name)!=null || name in setOf("subcontractor_work_orders","work_measurements",CHOOSER)
    fun invalidated(current:String?,denied:String?)=current!=null &&
        (current==CHOOSER && denied==DIRECTORY || current in setOf("subcontractor_work_orders","work_measurements") && denied?.let(::id)!=null)
    fun chooser(uri:Uri)=uri.encodedPath=="/dashboard/operations/command/work_order_create" && uri.encodedQuery==null && uri.encodedFragment==null
    fun projectInventory(rows:JSONArray):JSONArray {
        require(rows.length()<=500)
        val result=(0 until rows.length()).map {i->val row=rows.getJSONObject(i)
            require(OperationWorkOrderSources.fields(row)==setOf("id","label") && OperationWorkOrderSources.uuid(row.optString("id")) &&
                row.opt("label") is String && row.getString("label").length in 1..2000 && ProjectStageQcSources.unicode(row.getString("label")))
            JSONObject(row.toString())
        }
        require(result.map {it.getString("id")}.distinct().size==result.size);return JSONArray(result)
    }
    fun directoryAccess(value:JSONObject)=OperationWorkOrderSources.fields(value)==setOf("schemaVersion","complete","view") &&
        value.opt("schemaVersion")==1 && value.opt("complete")==true && value.opt("view")==true
    fun directoryReadable(header:JSONObject,owner:String,now:Long):Boolean=runCatching {
        require(owner.length==73 && OperationWorkOrderSources.uuid(owner.substringBefore(':')) && OperationWorkOrderSources.uuid(owner.substringAfter(':')))
        val duration=header.optLong("leaseMs",OfflineGrant.DAY)
        require(header.optString("mobileScope")==owner && header.optString("module")==DIRECTORY &&
            header.optString("workOrderProjectOrganizationId")==owner.substringAfter(':') && directoryAccess(header.getJSONObject("workOrderProjectAccess")) &&
            Regex("[a-f0-9]{64}").matches(header.optString("version")) && duration<=OfflineGrant.DAY && OfflineGrant.valid(header.optLong("verified"),duration,now))
        projectInventory(header.getJSONArray("workOrderProjectMembers"));true
    }.getOrDefault(false)
    fun projectChoices(rows:JSONArray)=JSONObject().put("projects",projectInventory(rows)).put("local",true)
    fun directoryMembers(header:JSONObject,owner:String,now:Long):List<String> {
        if(!directoryReadable(header,owner,now))return emptyList()
        val rows=header.getJSONArray("workOrderProjectMembers");return (0 until rows.length()).map {rows.getJSONObject(it).getString("id")}
    }
    /** Retained identities only schedule independently authorized module reads.
     * They never renew an old grant, move a command or dispatch an original. */
    fun retainedProjects(owner:String,menu:String,history:JSONObject,load:(String)->JSONObject):List<String> {
        require(Regex("[a-f0-9]{64}").matches(menu))
        val menus=(ProtectedOriginals.menus(owner,history)+menu).distinct();require(menus.size<=64)
        val projects=mutableSetOf<String>()
        for(sourceMenu in menus) {
            val queue=load(EditorRecovery.store(owner,sourceMenu))
            runCatching {OperationWorkOrderDrafts.sourceIndex(queue)}.getOrNull()?.let {index->
                for(key in index.keys().asSequence())projects.add(index.getJSONObject(key).getString("projectId"))
            }
            for(ref in OperationWorkOrderLegacyOriginals.references(sourceMenu,queue))projects.add(ref.projectId)
        }
        require(projects.size<=1000);return projects.sorted()
    }
    fun routeFamily(uri:Uri)=OperationWorkOrderSources.operations.any {uri.path=="/dashboard/operations/command/$it" || uri.path?.startsWith("/dashboard/operations/command/$it/")==true}
    fun route(uri:Uri):Route?=runCatching {
        val operation=OperationWorkOrderSources.operations.singleOrNull {uri.encodedPath=="/dashboard/operations/command/$it"}?:return null
        require(uri.encodedFragment==null);val parts=requireNotNull(uri.encodedQuery).split('&');val values=linkedMapOf<String,String>()
        for(part in parts) {
            val pair=part.split('=');require(pair.size==2 && pair[0] in setOf("id","project") && pair[0] !in values && OperationWorkOrderSources.uuid(pair[1]))
            values[pair[0]]=pair[1]
        }
        if(operation==OperationWorkOrderSources.CREATE)require(values.keys==setOf("project"))
        else require(values.keys in setOf(setOf("id"),setOf("id","project")))
        Route(operation,values["project"],values["id"])
    }.getOrNull()
    fun module(uri:Uri)=route(uri)?.let {route->route.projectId?.let {PREFIX+it}?:if(route.operation.startsWith("measurement_"))"work_measurements" else "subcontractor_work_orders"}
    fun context(props:JSONObject,owner:String,project:String):JSONObject {
        require(OperationWorkOrderSources.uuid(project) && props.optString("organizationId")==owner.substringAfter(':') && props.optString("projectId")==project && props.optString("actorId")==owner.substringBefore(':'))
        val access=props.getJSONObject("access");require(OperationWorkOrderSources.access(access))
        val choices=OperationWorkOrderSources.choices(props.getJSONObject("choices"),project)
        val creation=if(props.isNull("creation"))null else OperationWorkOrderSources.source(props.getJSONObject("creation"))
        val rows=props.getJSONArray("sources");require(rows.length()<=500)
        val sources=(0 until rows.length()).map {OperationWorkOrderSources.source(rows.getJSONObject(it))}
        require(sources.all {!it.getJSONObject("target").isNull("targetId") && it.getJSONObject("record").optString("organization_id")==owner.substringAfter(':') && it.getJSONObject("record").optString("project_id")==project} && sources.map {it.getJSONObject("target").getString("targetId")}.distinct().size==sources.size)
        if(access.getBoolean("complete")) {
            require(access.getBoolean("view") && props.isNull("reason") && creation!=null && creation.getString("status")=="new" &&
                access.getBoolean("submit")==((creation.getJSONArray("actions").length()>0) || sources.any {it.getJSONArray("actions").length()>0}))
            if(creation.getJSONArray("actions").length()>0)require(listOf("plans","vendors").all {choices.getJSONArray(it).length()>0})
        } else require(!access.getBoolean("submit") && creation==null && sources.isEmpty() && listOf("plans","vendors","areas").all {choices.getJSONArray(it).length()==0} &&
            props.opt("reason") is String && props.getString("reason").length in 1..1000)
        return JSONObject().put("organizationId",props.getString("organizationId")).put("projectId",project).put("actorId",owner.substringBefore(':')).put("access",JSONObject(access.toString()))
            .put("creation",creation?:JSONObject.NULL).put("sources",JSONArray(sources)).put("choices",choices).put("reason",props.opt("reason")?:JSONObject.NULL)
    }
    fun select(props:JSONObject,uri:Uri,owner:String):JSONObject?=runCatching {
        val selected=route(uri)?:return null
        val result=context(props,owner,requireNotNull(selected.projectId));require(result.getJSONObject("access").getBoolean("view"))
        result.put("action",selected.operation).put("targetId",selected.targetId?:JSONObject.NULL)
    }.getOrNull()
}
