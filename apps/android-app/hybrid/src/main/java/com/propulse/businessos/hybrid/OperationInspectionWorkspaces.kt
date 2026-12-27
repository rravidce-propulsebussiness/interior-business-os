package com.propulse.businessos.hybrid

import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

internal object OperationInspectionWorkspaces {
    const val PREFIX=OperationInspectionSources.PREFIX
    const val DIRECTORY="operation-inspection-projects"
    const val CHOOSER="operation-inspection-project-chooser"
    data class Route(val operation:String,val projectId:String?,val mode:String?,val recordId:String?,val predecessorId:String?=null) {
        fun identity()=if(projectId!=null && mode!=null && recordId!=null)OperationInspectionSources.Identity(operation,projectId,mode,recordId) else null
    }
    fun id(name:String)=OperationInspectionSources.moduleIdentity(name)
    fun revalidate(name:String)=id(name)!=null || name in setOf(DIRECTORY,"project_inspections")
    fun invalidated(current:String?,denied:String?)=current!=null && (current==DIRECTORY && current==denied || current=="project_inspections" && denied?.let(::id)!=null)
    fun routeFamily(uri:Uri)=OperationInspectionSources.operations.any {uri.path=="/dashboard/operations/command/$it" || uri.path?.startsWith("/dashboard/operations/command/$it/")==true}
    fun route(uri:Uri):Route?=runCatching {
        val op=OperationInspectionSources.operations.singleOrNull {uri.encodedPath=="/dashboard/operations/command/$it"}?:return null;require(uri.encodedFragment==null)
        if(uri.encodedQuery==null) {require(op==OperationInspectionSources.CREATE);return Route(op,null,null,null)}
        val values=linkedMapOf<String,String>();for(part in uri.encodedQuery!!.split('&')) {val p=part.split('=');require(p.size==2 && p[0] in setOf("project","draft","id","predecessor") && p[0] !in values && OperationInspectionSources.uuid(p[1]));values[p[0]]=p[1]}
        if(op==OperationInspectionSources.CREATE)require("project" in values && values.keys.all {it in setOf("project","draft","predecessor")}) else require(values.keys in setOf(setOf("id"),setOf("project","id")))
        Route(op,values["project"],if(op==OperationInspectionSources.CREATE)values["draft"]?.let {OperationInspectionSources.CREATION} else OperationInspectionSources.RECORD,values[if(op==OperationInspectionSources.CREATE)"draft" else "id"],values["predecessor"])
    }.getOrNull()
    fun chooser(uri:Uri)=route(uri)?.let {it.operation==OperationInspectionSources.CREATE && it.projectId==null}==true
    fun module(uri:Uri)=route(uri)?.let {it.projectId?.let(OperationInspectionSources::module)?:if(it.operation==OperationInspectionSources.CREATE)CHOOSER else "project_inspections"}
    fun projectChoices(rows:JSONArray)=OperationPlanWorkspaces.projectChoices(rows).put("action",OperationInspectionSources.CREATE)
    fun projectInventory(rows:JSONArray)=OperationPlanWorkspaces.projectInventory(rows)
    fun directoryReadable(header:JSONObject,owner:String,now:Long):Boolean=runCatching {require(OperationInspectionSources.owner(owner));val duration=header.optLong("leaseMs",OfflineGrant.DAY);require(header.optString("module")==DIRECTORY && header.optString("mobileScope")==owner && header.optString("inspectionProjectOrganizationId")==owner.substringAfter(':') && OperationPlanWorkspaces.directoryAccess(header.getJSONObject("inspectionProjectAccess")) && OperationInspectionSources.generation(header.optString("version")) && duration<=OfflineGrant.DAY && OfflineGrant.valid(header.optLong("verified"),duration,now));projectInventory(header.getJSONArray("inspectionProjectMembers"));true}.getOrDefault(false)
    fun directoryMembers(header:JSONObject,owner:String,now:Long):List<String> {if(!directoryReadable(header,owner,now))return emptyList();val rows=header.getJSONArray("inspectionProjectMembers");return (0 until rows.length()).map {rows.getJSONObject(it).getString("id")}}
    fun retainedProjects(owner:String,menu:String,history:JSONObject,load:(String)->JSONObject):List<String> {
        require(OperationInspectionSources.owner(owner) && OperationInspectionSources.generation(menu));val menus=(ProtectedOriginals.menus(owner,history)+menu).distinct();require(menus.size<=64);val projects=mutableSetOf<String>()
        for(m in menus) {val q=load(EditorRecovery.store(owner,m));val index=OperationInspectionDrafts.sourceIndex(q);for(k in index.keys().asSequence())projects.add(index.getJSONObject(k).getString("projectId"));for(ref in OperationInspectionLegacyOriginals.references(m,q))projects.add(ref.projectId)}
        require(projects.size<=1000);return projects.sorted()
    }
    fun context(props:JSONObject,owner:String,project:String):JSONObject {require(OperationInspectionSources.owner(owner) && props.optString("organizationId")==owner.substringAfter(':') && props.optString("actorId")==owner.substringBefore(':') && props.optString("projectId")==project);return OperationInspectionSources.context(props)}
    fun select(props:JSONObject,uri:Uri,owner:String):JSONObject?=runCatching {val route=route(uri)?:return null;val result=context(props,owner,requireNotNull(route.projectId));require(result.getJSONObject("access").getBoolean("view"));result.put("action",route.operation).put("identity",route.identity()?.json()?:JSONObject.NULL).put("predecessorId",route.predecessorId?:JSONObject.NULL)}.getOrNull()
}
