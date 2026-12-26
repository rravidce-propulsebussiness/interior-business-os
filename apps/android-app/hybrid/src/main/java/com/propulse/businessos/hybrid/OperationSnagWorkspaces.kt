package com.propulse.businessos.hybrid

import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

internal object OperationSnagWorkspaces {
    const val PREFIX=OperationSnagSources.PREFIX
    const val DIRECTORY="operation-snag-scopes"
    const val CHOOSER="operation-snag-scope-chooser"
    data class Route(val operation:String,val projectId:String?,val mode:String?,val recordId:String?) {
        fun identity()=if(projectId!=null && mode!=null && recordId!=null)OperationSnagSources.Identity(operation,projectId,mode,recordId) else null
    }
    fun id(name:String)=OperationSnagSources.moduleIdentity(name)
    fun revalidate(name:String)=id(name)!=null || name in setOf(DIRECTORY,CHOOSER,"project_snags")
    fun invalidated(current:String?,denied:String?)=current!=null && (current in setOf(DIRECTORY,CHOOSER) && denied==DIRECTORY || current=="project_snags" && denied?.let(::id)!=null)
    fun routeFamily(uri:Uri)=OperationSnagSources.operations.any {uri.path=="/dashboard/operations/command/$it" || uri.path?.startsWith("/dashboard/operations/command/$it/")==true}
    fun route(uri:Uri):Route?=runCatching {
        val op=OperationSnagSources.operations.singleOrNull {uri.encodedPath=="/dashboard/operations/command/$it"}?:return null;require(uri.encodedFragment==null)
        if(uri.encodedQuery==null) {require(op==OperationSnagSources.CREATE);return Route(op,null,null,null)}
        val values=linkedMapOf<String,String>();for(part in uri.encodedQuery!!.split('&')) {val p=part.split('=');require(p.size==2 && p[0] in setOf("project","draft","id") && p[0] !in values && OperationSnagSources.uuid(p[1]));values[p[0]]=p[1]}
        if(op==OperationSnagSources.CREATE)require("project" in values && values.keys.all {it in setOf("project","draft")}) else require(values.keys in setOf(setOf("id"),setOf("project","id")))
        Route(op,values["project"],if(op==OperationSnagSources.CREATE)values["draft"]?.let {OperationSnagSources.CREATION} else OperationSnagSources.RECORD,values[if(op==OperationSnagSources.CREATE)"draft" else "id"])
    }.getOrNull()
    fun chooser(uri:Uri)=route(uri)?.let {it.operation==OperationSnagSources.CREATE && it.projectId==null}==true
    fun module(uri:Uri)=route(uri)?.let {it.projectId?.let(OperationSnagSources::module)?:if(it.operation==OperationSnagSources.CREATE)CHOOSER else "project_snags"}
    fun projectChoices(rows:JSONArray)=OperationPlanWorkspaces.projectChoices(rows).put("action",OperationSnagSources.CREATE)
    fun projectInventory(rows:JSONArray)=OperationPlanWorkspaces.projectInventory(rows)
    fun directoryReadable(header:JSONObject,owner:String,now:Long):Boolean=runCatching {require(OperationSnagSources.owner(owner));val duration=header.optLong("leaseMs",OfflineGrant.DAY);require(header.optString("module")==DIRECTORY && header.optString("mobileScope")==owner && header.optString("snagProjectOrganizationId")==owner.substringAfter(':') && OperationPlanWorkspaces.directoryAccess(header.getJSONObject("snagProjectAccess")) && OperationSnagSources.generation(header.optString("version")) && duration<=OfflineGrant.DAY && OfflineGrant.valid(header.optLong("verified"),duration,now));projectInventory(header.getJSONArray("snagProjectMembers"));true}.getOrDefault(false)
    fun directoryMembers(header:JSONObject,owner:String,now:Long):List<String> {if(!directoryReadable(header,owner,now))return emptyList();val rows=header.getJSONArray("snagProjectMembers");return (0 until rows.length()).map {rows.getJSONObject(it).getString("id")}}
    fun retainedProjects(owner:String,menu:String,history:JSONObject,load:(String)->JSONObject):List<String> {
        require(OperationSnagSources.owner(owner) && OperationSnagSources.generation(menu));val menus=(ProtectedOriginals.menus(owner,history)+menu).distinct();require(menus.size<=64);val projects=mutableSetOf<String>()
        for(m in menus) {val q=load(EditorRecovery.store(owner,m));val index=OperationSnagDrafts.sourceIndex(q);for(k in index.keys().asSequence())projects.add(index.getJSONObject(k).getString("projectId"));for(ref in OperationSnagLegacyOriginals.references(m,q))projects.add(ref.projectId)}
        require(projects.size<=1000);return projects.sorted()
    }
    fun context(props:JSONObject,owner:String,project:String):JSONObject {require(OperationSnagSources.owner(owner) && props.optString("organizationId")==owner.substringAfter(':') && props.optString("actorId")==owner.substringBefore(':') && props.optString("projectId")==project);return OperationSnagSources.context(props)}
    fun select(props:JSONObject,uri:Uri,owner:String):JSONObject?=runCatching {val route=route(uri)?:return null;val result=context(props,owner,requireNotNull(route.projectId));require(result.getJSONObject("access").getBoolean("view"));result.put("action",route.operation).put("identity",route.identity()?.json()?:JSONObject.NULL)}.getOrNull()
}
