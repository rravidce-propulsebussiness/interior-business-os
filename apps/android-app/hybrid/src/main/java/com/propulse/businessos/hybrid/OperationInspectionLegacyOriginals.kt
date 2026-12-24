package com.propulse.businessos.hybrid

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/** Old creation and generic record inputs remain stored evidence only. No local
 * draft identity, current target or typed receipt is inferred from them. */
internal object OperationInspectionLegacyOriginals {
    private val states=setOf("draft","pending","sending","review","done")
    private fun rows(queue:JSONObject):List<JSONObject> {
        require(!queue.has("rows") || queue.optJSONArray("rows")!=null);val rows=queue.optJSONArray("rows")?:JSONArray();require(rows.length()<=250)
        return (0 until rows.length()).map {rows.getJSONObject(it)}.also {require(it.map {row->row.getString("key")}.distinct().size==it.size)}
    }
    fun creation(row:JSONObject)=row.getJSONObject("input").optString("section")=="operation_create"
    fun action(row:JSONObject)=row.getJSONObject("input").getJSONObject("values").getString("action")
    fun hint(row:JSONObject):String? {
        val input=row.getJSONObject("input");val form=input.getJSONObject("values").getJSONObject("input")
        val explicit=if(input.has("projectId"))input.getString("projectId").also {require(OperationInspectionSources.uuid(it))} else null
        val nested=if(form.has("project_id") && !form.isNull("project_id"))form.getString("project_id").also {require(OperationInspectionSources.rawUuid(it))}.lowercase() else null
        require(explicit==null || nested==null || explicit==nested);return explicit?:nested
    }
    fun project(row:JSONObject)=requireNotNull(hint(row))
    fun recordInput(action:String,form:JSONObject):Boolean=runCatching {
        require(action in OperationInspectionSources.operations)
        val fields=OperationInspectionSources.fields(form);require(fields.all {it in OperationInspectionCommands.fields(action)+setOf("id","version")})
        require(form.toString().toByteArray(Charsets.UTF_8).size<=640000)
        for(field in fields)when(field) {
            "version"->require(form.opt(field) is Int || form.opt(field) is Long)
            "results"-> {val results=form.getJSONArray(field);require(results.length()<=100);for(i in 0 until results.length()) {val r=results.getJSONObject(i);require(OperationInspectionSources.fields(r).all {it in setOf("key","result","note")});for(k in r.keys().asSequence())require(r.opt(k) is String && r.getString(k).length<=32768)}}
            else->require(form.isNull(field) || form.opt(field) is String && form.getString(field).length<=60000 && Charsets.UTF_8.newEncoder().canEncode(form.getString(field)))
        }
        if(form.has("id"))require(OperationInspectionSources.rawUuid(form.getString("id")) && OperationInspectionSources.version(form.opt("version")) && form.getLong("version")>0)
        if(action!=OperationInspectionSources.CREATE)require(form.has("id"))
        true
    }.getOrDefault(false)
    fun proven(row:JSONObject):Boolean=runCatching {
        require(row.optString("kind")=="record" && OperationInspectionCommands.legacy(row) && OperationInspectionSources.uuid(row.optString("key")) && row.optString("state") in states && !row.has("recovery") && !row.has("file"))
        val input=row.getJSONObject("input");require(OperationInspectionSources.fields(input) in setOf(setOf("section","values"),setOf("section","projectId","values")))
        require(input.optString("section") in setOf("operation_create","operations"))
        val values=input.getJSONObject("values");require(OperationInspectionSources.fields(values)==setOf("action","input") && recordInput(action(row),values.getJSONObject("input")))
        if(action(row)==OperationInspectionSources.CREATE)project(row) else hint(row)
        if(creation(row)) {
            require(action(row)==OperationInspectionSources.CREATE)
            val form=values.getJSONObject("input")
            if(form.has("project_id") && form.isNull("project_id")) {
                // A preserved explicit null does not override the independently
                // bound project envelope. Verify the old marker without routing
                // this read-only case through retired creation admission.
                require(input.has("projectId") && !form.has("id") && !form.has("version") && JsonUtf8.bytes(input).size<=14000)
                require(row.optString("operationCreation")==EditorRecovery.fingerprint(JSONObject().put("key",row.getString("key")).put("input",input)))
            } else require(OperationCreation.original(row))
        }
        if(row.has("remote"))require(OperationInspectionSources.uuid(row.getString("remote")))
        if(creation(row) && row.getString("state")=="done")require(row.has("remote"))
        if(row.has("receipt"))require(row.optJSONObject("receipt")!=null)
        if(row.has("acknowledgedVersion"))require((row.opt("acknowledgedVersion") is Int || row.opt("acknowledgedVersion") is Long) && row.getLong("acknowledgedVersion") in 0..9007199254740991L)
        true
    }.getOrDefault(false)
    fun references(menu:String,queue:JSONObject)=rows(queue).filter(::proven).mapNotNull {row->hint(row)?.let {ProtectedOriginals.LegacyInspection(menu,it,row.getString("key"),creation(row))}}
    fun matches(row:JSONObject,header:JSONObject,project:String):Boolean=runCatching {
        require(proven(row) && header.optString("operationInspectionProjectId")==project);val hint=hint(row);if(hint!=null)return hint==project
        val input=row.getJSONObject("input").getJSONObject("values").getJSONObject("input");val id=input.getString("id").lowercase();val index=OperationInspectionIndex.validate(header.getJSONObject("operationInspectionIndex"));require(index.getJSONObject("access").getBoolean("complete"));OperationInspectionSources.rows(index.getJSONArray("records")).count {it.getString("id")==id}==1
    }.getOrDefault(false)
    fun references(c:Context,owner:String,activeMenu:String,menu:String,queue:JSONObject):List<ProtectedOriginals.LegacyInspection> {
        val eligible=rows(queue).filter(::proven);if(eligible.isEmpty())return emptyList()
        val directory=LocalWork.header(c,"editor:$owner:$activeMenu:quotation-options:module:${OperationInspectionWorkspaces.DIRECTORY}")
        val retained=OperationInspectionWorkspaces.retainedProjects(owner,activeMenu,LocalWork.read(c,"editor:$owner:menu-history")) {LocalWork.editorSnapshot(c,it).value}
        val projects=(OperationInspectionWorkspaces.directoryMembers(directory,owner,System.currentTimeMillis())+retained+eligible.mapNotNull(::hint)).distinct();require(projects.size<=1000)
        val headers=projects.mapNotNull {p->runCatching {p to OperationInspectionSources.readProject(c,owner,activeMenu,p).header}.getOrNull()}
        return eligible.mapNotNull {row->headers.filter {(p,h)->matches(row,h,p)}.singleOrNull()?.first?.let {ProtectedOriginals.LegacyInspection(menu,it,row.getString("key"),creation(row))}}
    }
    fun row(ref:ProtectedOriginals.LegacyInspection,queue:JSONObject)=rows(queue).single {it.getString("key")==ref.key}.also {require(proven(it) && creation(it)==ref.creation)}
    fun inspect(ref:ProtectedOriginals.LegacyInspection,queue:JSONObject):JSONObject {
        val row=row(ref,queue);require(hint(row)==null || hint(row)==ref.projectId)
        val evidence=if(listOf("remote","receipt","acknowledgedVersion").any(row::has))JSONObject().put("kind","stored_legacy_evidence").put("remoteId",row.opt("remote")?:JSONObject.NULL)
            .put("acknowledgedVersion",row.opt("acknowledgedVersion")?:JSONObject.NULL).put("receipt",row.optJSONObject("receipt")?.let {JSONObject(it.toString())}?:JSONObject.NULL) else JSONObject.NULL
        return JSONObject().put("status",row.getString("state")).put("target",JSONObject.NULL).put("values",JSONObject.NULL).put("submissionId",ref.key).put("receipt",JSONObject.NULL).put("attachments",JSONObject.NULL)
            .put("legacyInput",JSONObject(row.getJSONObject("input").toString())).put("legacyAcknowledgment",evidence).put("canCheckReceipt",false).put("canRestore",false).put("canRequeue",false).put("hasHistory",false)
    }
}
