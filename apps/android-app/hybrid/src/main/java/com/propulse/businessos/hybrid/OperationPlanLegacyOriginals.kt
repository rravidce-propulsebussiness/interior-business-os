package com.propulse.businessos.hybrid

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/** Only stored menu provenance and independently proved current project identity
 * make legacy plan inputs inspectable. They never acquire a typed receipt. */
internal object OperationPlanLegacyOriginals {
    private val states=setOf("draft","pending","sending","review","done")
    private fun rows(queue:JSONObject):List<JSONObject> {require(!queue.has("rows") || queue.optJSONArray("rows")!=null);val a=queue.optJSONArray("rows")?:JSONArray();require(a.length()<=250);return (0 until a.length()).map {a.getJSONObject(it)}.also {require(it.map {r->r.getString("key")}.distinct().size==it.size)}}
    fun creation(row:JSONObject)=row.getJSONObject("input").getJSONObject("values").optString("action")==OperationPlanSources.CREATE
    fun recordInput(operation:String,v:JSONObject):Boolean=runCatching {
        val required=if(operation==OperationPlanSources.CREATE)setOf("contract_id") else setOf("id","version")
        val optional=when(operation) {OperationPlanSources.CREATE->setOf("manager_id","planned_start","planned_end","notes");OperationPlanSources.REVISE->setOf("notes");OperationPlanSources.STATUS->setOf("status","reason");OperationPlanSources.REFRESH,OperationPlanSources.APPROVE->emptySet();else->error("Unknown legacy plan action")}
        require(OperationPlanSources.fields(v).containsAll(required) && OperationPlanSources.fields(v).all {it in required+optional})
        require(OperationPlanSources.rawUuid(v.optString(if(operation==OperationPlanSources.CREATE)"contract_id" else "id")))
        if(operation!=OperationPlanSources.CREATE)require(OperationPlanSources.version(v.opt("version")) && v.getLong("version")>0)
        for(k in OperationPlanSources.fields(v)-"version")require(v.opt(k) is String && v.getString(k).length<=if(k in setOf("notes","reason"))16000 else 128)
        true
    }.getOrDefault(false)
    fun proven(row:JSONObject):Boolean=runCatching {
        require(row.optString("kind")=="record" && OperationPlanCommands.legacy(row) && OperationPlanSources.uuid(row.optString("key")) && row.optString("state") in states && !row.has("recovery") && !row.has("file"))
        val input=row.getJSONObject("input");require(input.optString("section")=="operations" && OperationPlanSources.fields(input) in setOf(setOf("section","values"),setOf("section","values","projectId")))
        if(input.has("projectId"))require(OperationPlanSources.uuid(input.optString("projectId")))
        val values=input.getJSONObject("values");require(OperationPlanSources.fields(values)==setOf("action","input") && recordInput(values.getString("action"),values.getJSONObject("input")) && input.toString().toByteArray().size<=640000)
        require(!row.has("remote") || OperationPlanSources.uuid(row.getString("remote")));if(row.has("receipt"))require(row.optJSONObject("receipt")!=null)
        if(row.has("acknowledgedVersion"))require((row.opt("acknowledgedVersion") is Int || row.opt("acknowledgedVersion") is Long) && row.getLong("acknowledgedVersion") in 0..9007199254740991L)
        true
    }.getOrDefault(false)
    fun matches(row:JSONObject,header:JSONObject,project:String):Boolean=runCatching {
        require(proven(row) && (!row.getJSONObject("input").has("projectId") || row.getJSONObject("input").getString("projectId")==project))
        val command=row.getJSONObject("input").getJSONObject("values");matches(command.getString("action"),command.getJSONObject("input"),header,project)
    }.getOrDefault(false)
    fun matches(operation:String,input:JSONObject,header:JSONObject,project:String):Boolean=runCatching {
        require(header.optString("operationPlanProjectId")==project && header.getJSONObject("operationPlanAccess").opt("complete")==true)
        val creation=OperationPlanSources.inventory(header.getJSONArray("operationPlanCreations"),true,true);val sources=OperationPlanSources.inventory(header.getJSONArray("operationPlanMembers"),false,true)
        val all=(0 until creation.length()).map {creation.getJSONObject(it)}+(0 until sources.length()).map {sources.getJSONObject(it)}
        val field=OperationPlanSources.identity(operation);val id=input.getString(if(operation==OperationPlanSources.CREATE)"contract_id" else "id").lowercase()
        all.any {it.getJSONObject("target").optString(field)==id}
    }.getOrDefault(false)
    fun references(menu:String,queue:JSONObject):List<ProtectedOriginals.LegacyPlan> = rows(queue).filter(::proven).mapNotNull {row->
        row.getJSONObject("input").optString("projectId").takeIf(OperationPlanSources::uuid)?.let {ProtectedOriginals.LegacyPlan(menu,it,row.getString("key"),creation(row))}
    }
    fun references(c:Context,owner:String,activeMenu:String,menu:String,queue:JSONObject):List<ProtectedOriginals.LegacyPlan> {
        val eligible=rows(queue).filter(::proven);if(eligible.isEmpty())return emptyList()
        val directory=LocalWork.header(c,"editor:$owner:$activeMenu:quotation-options:module:${OperationPlanWorkspaces.DIRECTORY}")
        val retained=OperationPlanWorkspaces.retainedProjects(owner,activeMenu,LocalWork.read(c,"editor:$owner:menu-history")) {LocalWork.editorSnapshot(c,it).value}
        val hints=rows(queue).filter(::proven).mapNotNull {it.getJSONObject("input").optString("projectId").takeIf(OperationPlanSources::uuid)}
        val projects=(OperationPlanWorkspaces.directoryMembers(directory,owner,System.currentTimeMillis())+retained+hints).distinct();require(projects.size<=1000)
        val headers=projects.mapNotNull {p->runCatching {p to OperationPlanSources.readProject(c,owner,activeMenu,p).header}.getOrNull()}
        return eligible.mapNotNull {row->headers.filter {(p,h)->matches(row,h,p)}.singleOrNull()?.first?.let {ProtectedOriginals.LegacyPlan(menu,it,row.getString("key"),creation(row))}}
    }
    fun row(ref:ProtectedOriginals.LegacyPlan,queue:JSONObject):JSONObject=rows(queue).single {it.getString("key")==ref.key}.also {require(proven(it) && creation(it)==ref.creation)}
    fun inspect(ref:ProtectedOriginals.LegacyPlan,queue:JSONObject):JSONObject {
        val row=row(ref,queue);require(!row.getJSONObject("input").has("projectId") || row.getJSONObject("input").getString("projectId")==ref.projectId)
        val evidence=if(listOf("remote","receipt","acknowledgedVersion").any(row::has))JSONObject().put("kind","stored_legacy_evidence").put("remoteId",row.opt("remote")?:JSONObject.NULL).put("acknowledgedVersion",row.opt("acknowledgedVersion")?:JSONObject.NULL).put("receipt",row.optJSONObject("receipt")?.let {JSONObject(it.toString())}?:JSONObject.NULL) else JSONObject.NULL
        return JSONObject().put("status",row.getString("state")).put("target",JSONObject.NULL).put("values",JSONObject.NULL).put("submissionId",ref.key).put("receipt",JSONObject.NULL).put("attachments",JSONObject.NULL).put("legacyInput",JSONObject(row.getJSONObject("input").toString())).put("legacyAcknowledgment",evidence).put("canCheckReceipt",false).put("canRestore",false).put("canRequeue",false).put("hasHistory",false)
    }
}
