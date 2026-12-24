package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject

/** Earlier generic records are evidence only. Only their explicitly retained
 * project can authorize inspection; no identity, writer or receipt is invented. */
internal object OperationWorkOrderLegacyOriginals {
    private fun rows(queue:JSONObject):List<JSONObject>{require(!queue.has("rows")||queue.optJSONArray("rows")!=null);val all=queue.optJSONArray("rows")?:JSONArray();require(all.length()<=250);return (0 until all.length()).map {all.getJSONObject(it)}.also {require(it.map {r->r.getString("key")}.distinct().size==it.size)}}
    fun project(row:JSONObject)=row.getJSONObject("input").getString("projectId")
    fun proven(row:JSONObject):Boolean=runCatching {
        require(OperationWorkOrderCommands.legacy(row)&&OperationWorkOrderSources.uuid(row.optString("key"))&&row.optString("state") in setOf("draft","pending","sending","review","done")&&!row.has("recovery")&&!row.has("file"))
        val input=row.getJSONObject("input");require(OperationWorkOrderSources.fields(input)==setOf("section","projectId","values")&&OperationWorkOrderSources.uuid(project(row)))
        val command=input.getJSONObject("values");require(OperationWorkOrderSources.fields(command)==setOf("action","input"));val operation=command.getString("action");require(operation in OperationWorkOrderSources.operations);val raw=command.getJSONObject("input")
        require(OperationWorkOrderSources.fields(raw).all {it in OperationWorkOrderCommands.formFields(operation)+listOf("id","version","project_id")})
        if(raw.has("project_id"))require(raw.optString("project_id")==project(row))
        if(operation!=OperationWorkOrderSources.CREATE)require(OperationWorkOrderSources.uuid(raw.optString("id"))&&OperationWorkOrderSources.version(raw.opt("version"))&&raw.getLong("version")>0)
        for(field in OperationWorkOrderCommands.formFields(operation))if(raw.has(field))require(raw.opt(field) is String&&raw.getString(field).length<=32768)
        require(JsonUtf8.bytes(input).size<=131072)
        if(row.has("remote"))require(OperationWorkOrderSources.uuid(row.getString("remote")))
        if(row.has("receipt"))require(row.optJSONObject("receipt")!=null)
        if(row.has("acknowledgedVersion"))require(OperationWorkOrderSources.version(row.opt("acknowledgedVersion")))
        true
    }.getOrDefault(false)
    fun references(menu:String,queue:JSONObject)=rows(queue).filter(::proven).map {ProtectedOriginals.LegacyWorkOrder(menu,project(it),it.getString("key"))}
    fun inspect(ref:ProtectedOriginals.LegacyWorkOrder,queue:JSONObject):JSONObject {
        val row=rows(queue).single {it.getString("key")==ref.key};require(proven(row)&&project(row)==ref.projectId)
        val evidence=if(listOf("remote","receipt","acknowledgedVersion").any(row::has))JSONObject().put("kind","stored_legacy_evidence").put("remoteId",row.opt("remote")?:JSONObject.NULL).put("acknowledgedVersion",row.opt("acknowledgedVersion")?:JSONObject.NULL).put("receipt",row.optJSONObject("receipt")?.let {JSONObject(it.toString())}?:JSONObject.NULL)else JSONObject.NULL
        return JSONObject().put("status",row.getString("state")).put("target",JSONObject.NULL).put("values",JSONObject.NULL).put("submissionId",ref.key).put("receipt",JSONObject.NULL).put("attachments",JSONObject.NULL).put("legacyInput",JSONObject(row.getJSONObject("input").toString())).put("legacyAcknowledgment",evidence).put("canCheckReceipt",false).put("canRestore",false).put("canRequeue",false).put("hasHistory",false)
    }
}
