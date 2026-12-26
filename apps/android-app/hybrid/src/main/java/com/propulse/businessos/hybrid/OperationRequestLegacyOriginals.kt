package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject

/** Legacy queue evidence has no typed target or canonical request receipt.
 * It is inspectable under current read authority and can never be migrated,
 * replayed, cancelled, or used as a new request source. */
internal object OperationRequestLegacyOriginals {
    private val states=setOf("pending","sending","review","done")
    private fun rows(queue:JSONObject):List<JSONObject> {
        require(!queue.has("rows") || queue.optJSONArray("rows")!=null)
        val values=queue.optJSONArray("rows")?:JSONArray();require(values.length()<=250)
        return (0 until values.length()).map {values.getJSONObject(it)}.also {require(it.map {row->row.getString("key")}.distinct().size==it.size)}
    }
    fun proven(row:JSONObject):Boolean=runCatching {
        require(OperationRequestCommands.legacy(row) && OperationCreation.original(row) && OperationRequestSources.uuid(row.optString("key")) &&
            OperationRequestSources.uuid(OperationCreation.project(row)) && row.optString("state") in states)
        require(!row.has("remote") || OperationRequestSources.uuid(row.getString("remote")))
        require(row.getString("state")!="done" || row.has("remote"))
        if(row.has("receipt"))require(row.optJSONObject("receipt")!=null)
        if(row.has("acknowledgedVersion"))require((row.opt("acknowledgedVersion") is Int || row.opt("acknowledgedVersion") is Long) && row.getLong("acknowledgedVersion") in 0..9007199254740991L)
        true
    }.getOrDefault(false)
    fun references(menu:String,queue:JSONObject):List<ProtectedOriginals.LegacyRequest> = rows(queue).filter(::proven).map {
        ProtectedOriginals.LegacyRequest(menu,OperationCreation.project(it),it.getString("key"))
    }
    fun inspect(ref:ProtectedOriginals.LegacyRequest,queue:JSONObject):JSONObject {
        val row=rows(queue).single {it.getString("key")==ref.key};require(proven(row) && OperationCreation.project(row)==ref.projectId)
        val evidence=if(listOf("remote","receipt","acknowledgedVersion").any(row::has))JSONObject().put("kind","stored_legacy_evidence")
            .put("remoteId",row.opt("remote")?:JSONObject.NULL).put("acknowledgedVersion",row.opt("acknowledgedVersion")?:JSONObject.NULL)
            .put("receipt",row.optJSONObject("receipt")?.let {JSONObject(it.toString())}?:JSONObject.NULL) else JSONObject.NULL
        return JSONObject().put("status",row.getString("state")).put("target",JSONObject.NULL).put("values",JSONObject.NULL)
            .put("submissionId",ref.key).put("receipt",JSONObject.NULL).put("attachments",JSONObject.NULL)
            .put("legacyInput",JSONObject(row.getJSONObject("input").toString())).put("legacyAcknowledgment",evidence)
            .put("canCheckReceipt",false).put("canRestore",false).put("canRequeue",false).put("hasHistory",false)
    }
}
