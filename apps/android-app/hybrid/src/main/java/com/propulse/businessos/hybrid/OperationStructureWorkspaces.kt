package com.propulse.businessos.hybrid

import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

/** Entity-specific read authority. The project directory only navigates to a
 * separately authorized complete scoped module; it never supplies a draft grant. */
internal object OperationStructureWorkspaces {
    const val PREFIX=OperationStructureSources.PREFIX
    const val DIRECTORY="operation-structure-projects:"
    const val CHOOSER="operation-structure-project-chooser"
    data class Route(val operation:String,val projectId:String?,val planId:String?,val mode:String?,val recordId:String?) {
        val entity get()=OperationStructureSources.entity(operation)
        fun identity()=if(projectId!=null && planId!=null && mode!=null && recordId!=null)OperationStructureSources.Identity(operation,projectId,planId,mode,recordId) else null
    }
    fun id(name:String)=OperationStructureSources.moduleIdentity(name)
    fun directoryEntity(name:String)=name.takeIf {it.startsWith(DIRECTORY)}?.removePrefix(DIRECTORY)?.takeIf {it in OperationStructureSources.entities}
    fun directory(entity:String):String {require(entity in OperationStructureSources.entities);return DIRECTORY+entity}
    fun revalidate(name:String)=id(name)!=null || directoryEntity(name)!=null || name in OperationStructureSources.entities
    fun invalidated(current:String?,denied:String?)=current!=null && (directoryEntity(current)!=null && current==denied || current in OperationStructureSources.entities && denied?.let(::id)?.first==current)
    fun routeFamily(uri:Uri)=OperationStructureSources.operations.any {uri.path=="/dashboard/operations/command/$it" || uri.path?.startsWith("/dashboard/operations/command/$it/")==true}
    fun route(uri:Uri):Route?=runCatching {
        val operation=OperationStructureSources.operations.singleOrNull {uri.encodedPath=="/dashboard/operations/command/$it"}?:return null
        require(uri.encodedFragment==null)
        if(uri.encodedQuery==null) {require(operation in OperationStructureSources.saves);return Route(operation,null,null,null,null)}
        val values=linkedMapOf<String,String>()
        for(part in uri.encodedQuery!!.split('&')) {val pair=part.split('=');require(pair.size==2 && pair[0] in setOf("project","plan","draft","id") && pair[0] !in values && OperationStructureSources.uuid(pair[1]));values[pair[0]]=pair[1]}
        require("project" in values && !("draft" in values && "id" in values))
        val mode=when {"draft" in values->OperationStructureSources.CREATION;"id" in values->OperationStructureSources.RECORD;else->null}
        if(mode!=null)require("plan" in values)
        if(operation !in OperationStructureSources.saves)require(values.keys==setOf("project","plan","id"))
        else require(values.keys in setOf(setOf("project"),setOf("project","plan"),setOf("project","plan","draft"),setOf("project","plan","id")))
        Route(operation,values.getValue("project"),values["plan"],mode,values[if(mode==OperationStructureSources.CREATION)"draft" else "id"])
    }.getOrNull()
    fun chooser(uri:Uri)=route(uri)?.projectId==null && route(uri)!=null
    fun module(uri:Uri)=route(uri)?.let {if(it.projectId==null)directory(it.entity) else OperationStructureSources.module(it.entity,it.projectId)}
    fun projectInventory(rows:JSONArray)=OperationPlanWorkspaces.projectInventory(rows)
    fun directoryReadable(header:JSONObject,owner:String,entity:String,now:Long):Boolean=runCatching {
        require(OperationStructureSources.owner(owner) && entity in OperationStructureSources.entities)
        val duration=header.optLong("leaseMs",OfflineGrant.DAY)
        require(header.optString("module")==directory(entity) && header.optString("mobileScope")==owner && header.optString("structureProjectOrganizationId")==owner.substringAfter(':') && header.optString("structureProjectEntity")==entity &&
            OperationPlanWorkspaces.directoryAccess(header.getJSONObject("structureProjectAccess")) && OperationStructureSources.generation(header.optString("version")) && duration<=OfflineGrant.DAY && OfflineGrant.valid(header.optLong("verified"),duration,now))
        projectInventory(header.getJSONArray("structureProjectMembers"));true
    }.getOrDefault(false)
    fun directoryMembers(header:JSONObject,owner:String,entity:String,now:Long):List<String> {
        if(!directoryReadable(header,owner,entity,now))return emptyList()
        val rows=header.getJSONArray("structureProjectMembers");return (0 until rows.length()).map {rows.getJSONObject(it).getString("id")}
    }
    fun retainedProjects(owner:String,menu:String,entity:String,history:JSONObject,load:(String)->JSONObject):List<String> {
        require(entity in OperationStructureSources.entities && OperationStructureSources.generation(menu))
        val menus=(ProtectedOriginals.menus(owner,history)+menu).distinct();require(menus.size<=64);val projects=mutableSetOf<String>()
        for(sourceMenu in menus) {
            val queue=load(EditorRecovery.store(owner,sourceMenu));val index=runCatching {OperationStructureDrafts.sourceIndex(queue)}.getOrNull()
            if(index!=null)for(key in index.keys().asSequence()) {val entry=index.getJSONObject(key);val id=OperationStructureSources.locator(entry.getString("projectId"),entry.getString("sourceKey"));if(id.entity==entity)projects.add(id.projectId)}
            for(ref in OperationStructureLegacyOriginals.references(sourceMenu,queue))if(ref.entity==entity)projects.add(ref.projectId)
        }
        require(projects.size<=1000);return projects.sorted()
    }
    fun context(props:JSONObject,owner:String,entity:String,project:String):JSONObject {
        require(OperationStructureSources.owner(owner) && OperationStructureSources.fields(props)==setOf("organizationId","projectId","entity","access","creations","sources","choices","reason") &&
            props.optString("organizationId")==owner.substringAfter(':') && props.optString("projectId")==project && props.optString("entity")==entity && entity in OperationStructureSources.entities && OperationStructureSources.uuid(project))
        val access=props.getJSONObject("access");require(OperationStructureSources.access(access) && OperationStructureSources.reason(props.opt("reason")))
        require(props.getJSONArray("creations").length()+props.getJSONArray("sources").length()<=500)
        fun sources(field:String,creation:Boolean):JSONArray {
            val rows=props.getJSONArray(field);require(rows.length()<=500)
            return JSONArray((0 until rows.length()).map {i->OperationStructureSources.source(rows.getJSONObject(i)).also {s->
                require(s.getString("entity")==entity && s.getJSONObject("target").isNull("recordId")==creation)
                s.optJSONObject("record")?.let {require(it.getString("organization_id")==owner.substringAfter(':') && it.getString("project_id")==project)}
            }})
        }
        val creations=sources("creations",true);val sources=sources("sources",false);val choices=OperationStructureSources.choices(props.getJSONObject("choices"))
        val createIndex=OperationStructureSources.inventory(creations,true);val sourceIndex=OperationStructureSources.inventory(sources,false)
        val all=(0 until creations.length()).map {creations.getJSONObject(it)}+(0 until sources.length()).map {sources.getJSONObject(it)}
        require(all.map(OperationStructureSources::sourceIdentity).distinct().size==all.size)
        for(group in all.groupBy {it.getJSONObject("target").getString("planId")}.values)require(group.map {EditorRecovery.fingerprint(it.getJSONObject("plan"))+":"+EditorRecovery.fingerprint(it.get("draftRevision"))}.distinct().size==1)
        if(!access.getBoolean("complete") || !access.getBoolean("executionView"))require(!access.getBoolean("submit") && all.isEmpty() && OperationStructureSources.categories.all {choices.isNull(it)})
        else require(access.getBoolean("submit")==all.any {it.getJSONArray("actions").length()>0})
        require(OperationStructureSources.contextBytes(entity,access,createIndex,sourceIndex,choices,props.opt("reason"))<=OperationStructureSources.MAX_CONTEXT_BYTES)
        return JSONObject().put("organizationId",owner.substringAfter(':')).put("projectId",project).put("entity",entity).put("access",JSONObject(access.toString()))
            .put("creations",creations).put("sources",sources).put("choices",choices).put("reason",props.get("reason"))
    }
    fun select(props:JSONObject,uri:Uri,owner:String):JSONObject?=runCatching {
        val route=route(uri)?:return null;val project=requireNotNull(route.projectId);val result=context(props,owner,route.entity,project)
        require(result.getJSONObject("access").getBoolean("view"))
        result.put("action",route.operation).put("identity",route.identity()?.json()?:JSONObject.NULL).put("planId",route.planId?:JSONObject.NULL)
    }.getOrNull()
}
