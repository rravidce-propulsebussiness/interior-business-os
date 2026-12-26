package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject

/** Stored legacy inputs are evidence only. They have no typed target or new
 * receipt, and can never be copied, cancelled, restored or replayed. */
internal object OperationHandoverLegacyOriginals {
    private val states=setOf("draft","pending","sending","review","done")
    private fun rows(queue:JSONObject):List<JSONObject> {
        require(!queue.has("rows") || queue.optJSONArray("rows")!=null)
        val values=queue.optJSONArray("rows")?:JSONArray();require(values.length()<=250)
        return (0 until values.length()).map {values.getJSONObject(it)}.also {require(it.map {row->row.getString("key")}.distinct().size==it.size)}
    }
    fun creation(row:JSONObject)=row.optJSONObject("input")?.optString("section")=="operation_create"
    fun project(row:JSONObject)=row.getJSONObject("input").getString("projectId")
    fun recordInput(form:JSONObject):Boolean=runCatching {
        val required=setOf("id","version","results")
        require(OperationHandoverSources.fields(form).containsAll(required) && OperationHandoverSources.fields(form).all {it in required+OperationHandoverSources.notes+OperationHandoverSources.dates} &&
            OperationHandoverSources.uuid(form.optString("id")) && OperationHandoverSources.version(form.opt("version")) && form.getLong("version")>0)
        val answers=form.getJSONArray("results");require(answers.length()<=100)
        for(i in 0 until answers.length()) {
            val item=answers.getJSONObject(i);require(OperationHandoverSources.fields(item) in setOf(setOf("key","result"),setOf("key","result","note")))
            for(field in OperationHandoverSources.fields(item))require(item.opt(field) is String && item.getString(field).length<=if(field=="note")6000 else if(field=="key")200 else 128)
        }
        for(field in OperationHandoverSources.notes+OperationHandoverSources.dates)if(form.has(field))require(form.opt(field) is String && form.getString(field).length<=if(field in OperationHandoverSources.notes)16000 else 128)
        true
    }.getOrDefault(false)
    fun proven(row:JSONObject):Boolean=runCatching {
        require(OperationHandoverCommands.legacy(row) && OperationHandoverSources.uuid(row.optString("key")) && OperationHandoverSources.uuid(project(row)) && row.optString("state") in states && !row.has("recovery") && !row.has("file"))
        val input=row.getJSONObject("input");require(OperationHandoverSources.fields(input)==setOf("section","projectId","values"))
        val values=input.getJSONObject("values");require(OperationHandoverSources.fields(values)==setOf("action","input"))
        if(creation(row))require(values.getString("action")==OperationHandoverSources.CREATE && OperationCreation.original(row))
        else {
            require(values.getString("action") in setOf(OperationHandoverSources.SAVE,OperationHandoverSources.APPROVE))
            require(recordInput(values.getJSONObject("input")))
        }
        require(input.toString().toByteArray().size<=640000)
        require(!row.has("remote") || OperationHandoverSources.uuid(row.getString("remote")))
        if(creation(row) && row.getString("state")=="done")require(row.has("remote"))
        if(row.has("receipt"))require(row.optJSONObject("receipt")!=null)
        if(row.has("acknowledgedVersion"))require((row.opt("acknowledgedVersion") is Int || row.opt("acknowledgedVersion") is Long) && row.getLong("acknowledgedVersion") in 0..9007199254740991L)
        true
    }.getOrDefault(false)
    fun references(menu:String,queue:JSONObject):List<ProtectedOriginals.LegacyHandover> = rows(queue).filter(::proven).map {
        ProtectedOriginals.LegacyHandover(menu,project(it),it.getString("key"),creation(it))
    }
    fun inspect(ref:ProtectedOriginals.LegacyHandover,queue:JSONObject):JSONObject {
        val row=rows(queue).single {it.getString("key")==ref.key};require(proven(row) && project(row)==ref.projectId && creation(row)==ref.creation)
        val evidence=if(listOf("remote","receipt","acknowledgedVersion").any(row::has))JSONObject().put("kind","stored_legacy_evidence")
            .put("remoteId",row.opt("remote")?:JSONObject.NULL).put("acknowledgedVersion",row.opt("acknowledgedVersion")?:JSONObject.NULL)
            .put("receipt",row.optJSONObject("receipt")?.let {JSONObject(it.toString())}?:JSONObject.NULL) else JSONObject.NULL
        return JSONObject().put("status",row.getString("state")).put("target",JSONObject.NULL).put("values",JSONObject.NULL)
            .put("submissionId",ref.key).put("receipt",JSONObject.NULL).put("attachments",JSONObject.NULL)
            .put("legacyInput",JSONObject(row.getJSONObject("input").toString())).put("legacyAcknowledgment",evidence)
            .put("canCheckReceipt",false).put("canRestore",false).put("canRequeue",false).put("hasHistory",false)
    }
}
