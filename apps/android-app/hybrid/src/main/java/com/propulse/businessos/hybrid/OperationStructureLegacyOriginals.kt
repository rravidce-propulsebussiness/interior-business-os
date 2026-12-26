package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject

/** Old creation and generic record inputs remain stored evidence only. No local
 * draft identity, current target or typed receipt is inferred from them. */
internal object OperationStructureLegacyOriginals {
    private val states=setOf("draft","pending","sending","review","done")
    private fun rows(queue:JSONObject):List<JSONObject> {
        require(!queue.has("rows") || queue.optJSONArray("rows")!=null);val rows=queue.optJSONArray("rows")?:JSONArray();require(rows.length()<=250)
        return (0 until rows.length()).map {rows.getJSONObject(it)}.also {require(it.map {row->row.getString("key")}.distinct().size==it.size)}
    }
    fun creation(row:JSONObject)=row.getJSONObject("input").optString("section")=="operation_create"
    fun action(row:JSONObject)=row.getJSONObject("input").getJSONObject("values").getString("action")
    fun entity(row:JSONObject)=OperationStructureSources.entity(action(row))
    fun project(row:JSONObject):String {
        val input=row.getJSONObject("input");val form=input.getJSONObject("values").getJSONObject("input")
        val explicit=input.optString("projectId").takeIf(OperationStructureSources::uuid)
        val nested=form.optString("project_id").takeIf(OperationStructureSources::rawUuid)?.lowercase()
        require(explicit!=null || nested!=null);require(explicit==null || nested==null || explicit==nested)
        return explicit?:nested!!
    }
    fun recordInput(action:String,form:JSONObject):Boolean=runCatching {
        require(action in OperationStructureSources.operations)
        val fields=OperationStructureSources.fields(form);require(fields.all {it in OperationStructureCommands.fields(action)+setOf("id","version")})
        require(form.toString().toByteArray(Charsets.UTF_8).size<=640000)
        for(field in fields)when(field) {
            "version","sequence"->require(form.opt(field) is Int || form.opt(field) is Long)
            else->require(form.isNull(field) || form.opt(field) is String && form.getString(field).length<=60000 && Charsets.UTF_8.newEncoder().canEncode(form.getString(field)))
        }
        if(form.has("id"))require(OperationStructureSources.rawUuid(form.getString("id")) && OperationStructureSources.version(form.opt("version")) && form.getLong("version")>0)
        if(action !in OperationStructureSources.saves)require(form.has("id"))
        true
    }.getOrDefault(false)
    fun proven(row:JSONObject):Boolean=runCatching {
        require(row.optString("kind")=="record" && OperationStructureCommands.legacy(row) && OperationStructureSources.uuid(row.optString("key")) && row.optString("state") in states && !row.has("recovery") && !row.has("file"))
        val input=row.getJSONObject("input");require(OperationStructureSources.fields(input) in setOf(setOf("section","values"),setOf("section","projectId","values")))
        require(input.optString("section") in setOf("operation_create","operations"))
        val values=input.getJSONObject("values");require(OperationStructureSources.fields(values)==setOf("action","input") && recordInput(action(row),values.getJSONObject("input")))
        project(row)
        if(creation(row))require(action(row) in OperationStructureSources.saves && OperationCreation.original(row))
        if(row.has("remote"))require(OperationStructureSources.uuid(row.getString("remote")))
        if(creation(row) && row.getString("state")=="done")require(row.has("remote"))
        if(row.has("receipt"))require(row.optJSONObject("receipt")!=null)
        if(row.has("acknowledgedVersion"))require((row.opt("acknowledgedVersion") is Int || row.opt("acknowledgedVersion") is Long) && row.getLong("acknowledgedVersion") in 0..9007199254740991L)
        true
    }.getOrDefault(false)
    fun references(menu:String,queue:JSONObject)=rows(queue).filter(::proven).map {ProtectedOriginals.LegacyStructure(menu,entity(it),project(it),it.getString("key"),creation(it))}
    fun inspect(ref:ProtectedOriginals.LegacyStructure,queue:JSONObject):JSONObject {
        val row=rows(queue).single {it.getString("key")==ref.key};require(proven(row) && project(row)==ref.projectId && entity(row)==ref.entity && creation(row)==ref.creation)
        val evidence=if(listOf("remote","receipt","acknowledgedVersion").any(row::has))JSONObject().put("kind","stored_legacy_evidence").put("remoteId",row.opt("remote")?:JSONObject.NULL)
            .put("acknowledgedVersion",row.opt("acknowledgedVersion")?:JSONObject.NULL).put("receipt",row.optJSONObject("receipt")?.let {JSONObject(it.toString())}?:JSONObject.NULL) else JSONObject.NULL
        return JSONObject().put("status",row.getString("state")).put("target",JSONObject.NULL).put("values",JSONObject.NULL).put("submissionId",ref.key).put("receipt",JSONObject.NULL).put("attachments",JSONObject.NULL)
            .put("legacyInput",JSONObject(row.getJSONObject("input").toString())).put("legacyAcknowledgment",evidence).put("canCheckReceipt",false).put("canRestore",false).put("canRequeue",false).put("hasHistory",false)
    }
}
