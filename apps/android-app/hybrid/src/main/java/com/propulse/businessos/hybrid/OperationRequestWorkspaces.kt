package com.propulse.businessos.hybrid

import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

/** An independent project read grant supplies request sources and complete
 * choices. A cached operations register is never an edit grant. */
internal object OperationRequestWorkspaces {
    const val PREFIX="operation-request-workspaces:"
    const val CHOOSER="operation-request-project-chooser"
    const val DIRECTORY="operation-request-projects"
    data class Route(val operation:String,val projectId:String,val requestId:String?)
    fun id(name:String)=name.takeIf {it.startsWith(PREFIX)}?.removePrefix(PREFIX)?.takeIf(OperationRequestSources::uuid)
    fun revalidate(name:String)=id(name)!=null || name in setOf("material_issue_requests",CHOOSER)
    fun invalidated(current:String?,denied:String?)=current!=null &&
        (current==CHOOSER && denied==DIRECTORY || current=="material_issue_requests" && denied?.let(::id)!=null)
    fun chooser(uri:Uri)=uri.encodedPath=="/dashboard/operations/command/request_create" && uri.encodedQuery==null && uri.encodedFragment==null
    fun projectInventory(rows:JSONArray):JSONArray {
        require(rows.length()<=250)
        val result=(0 until rows.length()).map {i->val row=rows.getJSONObject(i)
            require(OperationRequestSources.fields(row)==setOf("id","label") && OperationRequestSources.uuid(row.optString("id")) &&
                row.opt("label") is String && row.getString("label").length in 1..2000 && ProjectStageQcSources.unicode(row.getString("label")))
            JSONObject(row.toString())
        }
        require(result.map {it.getString("id")}.distinct().size==result.size);return JSONArray(result)
    }
    fun directoryAccess(value:JSONObject)=OperationRequestSources.fields(value)==setOf("schemaVersion","complete","view") &&
        value.opt("schemaVersion")==1 && value.opt("complete")==true && value.opt("view")==true
    fun directoryReadable(header:JSONObject,owner:String,now:Long):Boolean=runCatching {
        require(owner.length==73 && OperationRequestSources.uuid(owner.substringBefore(':')) && OperationRequestSources.uuid(owner.substringAfter(':')))
        val duration=header.optLong("leaseMs",OfflineGrant.DAY)
        require(header.optString("mobileScope")==owner && header.optString("module")==DIRECTORY &&
            header.optString("requestProjectOrganizationId")==owner.substringAfter(':') && directoryAccess(header.getJSONObject("requestProjectAccess")) &&
            Regex("[a-f0-9]{64}").matches(header.optString("version")) && duration<=OfflineGrant.DAY && OfflineGrant.valid(header.optLong("verified"),duration,now))
        projectInventory(header.getJSONArray("requestProjectMembers"));true
    }.getOrDefault(false)
    fun projectChoices(rows:JSONArray)=JSONObject().put("projects",projectInventory(rows)).put("local",true)
    fun directoryMembers(header:JSONObject,owner:String,now:Long):List<String> {
        if(!directoryReadable(header,owner,now))return emptyList()
        val rows=header.getJSONArray("requestProjectMembers");return (0 until rows.length()).map {rows.getJSONObject(it).getString("id")}
    }
    /** Retained identities only schedule independently authorized module reads.
     * They never renew an old grant, move a command or dispatch an original. */
    fun retainedProjects(owner:String,menu:String,history:JSONObject,load:(String)->JSONObject):List<String> {
        require(Regex("[a-f0-9]{64}").matches(menu))
        val menus=(ProtectedOriginals.menus(owner,history)+menu).distinct();require(menus.size<=64)
        val projects=mutableSetOf<String>()
        for(sourceMenu in menus) {
            val queue=load(EditorRecovery.store(owner,sourceMenu))
            runCatching {OperationRequestDrafts.sourceIndex(queue)}.getOrNull()?.let {index->
                for(key in index.keys().asSequence())projects.add(index.getJSONObject(key).getString("projectId"))
            }
            for(ref in OperationRequestLegacyOriginals.references(sourceMenu,queue))projects.add(ref.projectId)
        }
        require(projects.size<=1000);return projects.sorted()
    }
    fun routeFamily(uri:Uri)=OperationRequestSources.operations.any {uri.path=="/dashboard/operations/command/$it" || uri.path?.startsWith("/dashboard/operations/command/$it/")==true}
    fun route(uri:Uri):Route?=runCatching {
        val operation=OperationRequestSources.operations.singleOrNull {uri.encodedPath=="/dashboard/operations/command/$it"}?:return null
        require(uri.encodedFragment==null);val parts=requireNotNull(uri.encodedQuery).split('&');val values=linkedMapOf<String,String>()
        for(part in parts) {
            val pair=part.split('=');require(pair.size==2 && pair[0] in setOf("id","project") && pair[0] !in values && OperationRequestSources.uuid(pair[1]))
            values[pair[0]]=pair[1]
        }
        require(values.keys==if(operation==OperationRequestSources.CREATE)setOf("project") else setOf("id","project"))
        Route(operation,values.getValue("project"),values["id"])
    }.getOrNull()
    fun module(uri:Uri)=route(uri)?.let {PREFIX+it.projectId}
    fun context(props:JSONObject,owner:String,project:String):JSONObject {
        require(OperationRequestSources.uuid(project) && props.optString("organizationId")==owner.substringAfter(':') && props.optString("projectId")==project)
        val access=props.getJSONObject("access");require(OperationRequestSources.access(access))
        val choices=OperationRequestSources.choices(props.getJSONObject("choices"),project)
        val creation=if(props.isNull("creation"))null else OperationRequestSources.source(props.getJSONObject("creation"))
        val rows=props.getJSONArray("sources");require(rows.length()<=250)
        val sources=(0 until rows.length()).map {OperationRequestSources.source(rows.getJSONObject(it))}
        require(sources.all {!it.getJSONObject("target").isNull("requestId")} && sources.map {it.getJSONObject("target").getString("requestId")}.distinct().size==sources.size)
        if(access.getBoolean("complete")) {
            require(access.getBoolean("view") && props.isNull("reason") && creation!=null && creation.getString("status")=="new" &&
                access.getBoolean("submit")==((creation.getJSONArray("actions").length()>0) || sources.any {it.getJSONArray("actions").length()>0}))
            if(creation.getJSONArray("actions").length()>0)require(listOf("stores","sites","materials").all {choices.getJSONArray(it).length()>0})
        } else require(!access.getBoolean("submit") && creation==null && sources.isEmpty() && listOf("stores","sites","materials").all {choices.getJSONArray(it).length()==0} &&
            props.opt("reason") is String && props.getString("reason").length in 1..1000)
        return JSONObject().put("organizationId",props.getString("organizationId")).put("projectId",project).put("access",JSONObject(access.toString()))
            .put("creation",creation?:JSONObject.NULL).put("sources",JSONArray(sources)).put("choices",choices).put("reason",props.opt("reason")?:JSONObject.NULL)
    }
    fun select(props:JSONObject,uri:Uri,owner:String):JSONObject?=runCatching {
        val selected=route(uri)?:return null
        val result=context(props,owner,selected.projectId);require(result.getJSONObject("access").getBoolean("view"))
        result.put("action",selected.operation).put("requestId",selected.requestId?:JSONObject.NULL)
    }.getOrNull()
}
