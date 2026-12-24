package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject

/** The old staged row key and canonical idempotency key are distinct identities.
 * Only proven original operations envelopes receive a read-only projection. */
internal object OperationStockLegacyOriginals {
    private val states=setOf("draft","pending","sending","review","done")
    private fun rows(queue:JSONObject):List<JSONObject> {require(!queue.has("rows") || queue.optJSONArray("rows")!=null);val rows=queue.optJSONArray("rows")?:JSONArray();require(rows.length()<=250);return OperationStockFragments.rows(rows).also {require(it.map {r->r.getString("key")}.distinct().size==it.size)}}
    fun action(row:JSONObject)=row.getJSONObject("input").getJSONObject("values").getString("action")
    fun recordInput(action:String,form:JSONObject):Boolean=runCatching {
        require(action in OperationStockSources.operations && OperationStockSources.fields(form).all {it in OperationStockCommands.fields(action)+"idempotency_key"})
        require(OperationStockSources.uuid(form.getString("idempotency_key")) && JsonUtf8.bytes(form).size<=640000)
        for(field in OperationStockSources.fields(form))require(form.isNull(field) || form.opt(field) is String && form.getString(field).length<=60000)
        if(form.has("project_id") && !form.isNull("project_id"))require(OperationStockSources.rawUuid(form.getString("project_id"))) else require(action in OperationStockSources.companyOperations)
        true
    }.getOrDefault(false)
    fun project(row:JSONObject):String? {
        val envelope=row.getJSONObject("input");val form=envelope.getJSONObject("values").getJSONObject("input")
        val project=if(form.has("project_id") && !form.isNull("project_id"))form.getString("project_id").also {require(OperationStockSources.rawUuid(it))}.lowercase() else null
        require(project!=null || action(row) in OperationStockSources.companyOperations)
        if(envelope.has("projectId"))require(OperationStockSources.project(envelope)==project)
        return project
    }
    fun proven(row:JSONObject):Boolean=runCatching {
        require(row.optString("kind")=="record" && OperationStockCommands.legacy(row) && OperationStockSources.uuid(row.optString("key")) && row.optString("state") in states && !row.has("recovery") && !row.has("file"))
        val envelope=row.getJSONObject("input");require(OperationStockSources.fields(envelope) in setOf(setOf("section","values"),setOf("section","projectId","values")) && envelope.optString("section")=="operations")
        val values=envelope.getJSONObject("values");require(OperationStockSources.fields(values)==setOf("action","input") && recordInput(action(row),values.getJSONObject("input")));project(row)
        if(row.has("remote"))require(OperationStockSources.uuid(row.getString("remote")))
        if(row.has("receipt"))require(row.optJSONObject("receipt")!=null)
        if(row.has("acknowledgedVersion"))require((row.opt("acknowledgedVersion") is Int || row.opt("acknowledgedVersion") is Long) && row.getLong("acknowledgedVersion") in 0..9007199254740991L)
        true
    }.getOrDefault(false)
    fun references(menu:String,queue:JSONObject)=rows(queue).filter(::proven).map {ProtectedOriginals.LegacyStock(menu,project(it),it.getString("key"))}
    fun row(ref:ProtectedOriginals.LegacyStock,queue:JSONObject)=rows(queue).single {it.getString("key")==ref.key}.also {require(proven(it) && project(it)==ref.projectId)}
    fun inspect(ref:ProtectedOriginals.LegacyStock,queue:JSONObject):JSONObject {
        val row=row(ref,queue)
        val evidence=if(listOf("remote","receipt","acknowledgedVersion").any(row::has))JSONObject().put("kind","stored_legacy_evidence").put("remoteId",row.opt("remote")?:JSONObject.NULL).put("acknowledgedVersion",row.opt("acknowledgedVersion")?:JSONObject.NULL).put("receipt",row.optJSONObject("receipt")?.let(OperationStockSources::copy)?:JSONObject.NULL) else JSONObject.NULL
        return JSONObject().put("status",row.getString("state")).put("target",JSONObject.NULL).put("values",JSONObject.NULL).put("submissionId",ref.key).put("receipt",JSONObject.NULL).put("attachments",JSONObject.NULL).put("legacyInput",OperationStockSources.copy(row.getJSONObject("input"))).put("legacyAcknowledgment",evidence).put("canCheckReceipt",false).put("canRestore",false).put("canRequeue",false).put("hasHistory",false)
    }
}
