package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject

/** One fixed planning action. The preserved form is the only command source. */
internal object ProjectScheduleCommands {
    fun marked(row:JSONObject)=row.has("projectSchedule")
    fun schedule(row:JSONObject)=row.optString("kind")=="site" && row.optJSONObject("input")?.optString("operation")=="schedule"
    fun validateValues(values:JSONObject) {
        require(values.keys().asSequence().toSet()==setOf("form"))
        val form=values.getJSONObject("form")
        require(form.keys().asSequence().toSet()==setOf("planned_start","planned_finish","note"))
        for(key in listOf("planned_start","planned_finish"))require(form.opt(key) is String &&
            (form.getString(key).isEmpty() || ProjectScheduleSources.date(form.getString(key))))
        require(form.opt("note") is String && form.getString("note").length<=500)
    }
    fun derive(target:ProjectScheduleSources.Target,values:JSONObject):JSONObject {
        ProjectScheduleSources.target(target.json());require(target.version<ProjectScheduleSources.MAX_VERSION)
        validateValues(values);val form=values.getJSONObject("form")
        require(form.getString("planned_start").isNotEmpty() && form.getString("planned_finish").isNotEmpty() &&
            form.getString("planned_finish")>=form.getString("planned_start")) {"Choose both dates with finish on or after start. Unfinished inputs remain saved."}
        val selected=target.json();selected.remove("projectId")
        return JSONObject().put("operation","schedule").put("projectId",target.projectId).put("target",selected).put("values",JSONObject(form.toString()))
    }
    fun target(input:JSONObject):ProjectScheduleSources.Target {
        require(input.optString("operation")=="schedule")
        return ProjectScheduleSources.target(JSONObject(input.getJSONObject("target").toString()).put("projectId",input.getString("projectId")))
    }
    fun valid(input:JSONObject):Boolean=runCatching {
        require(input.keys().asSequence().toSet()==setOf("operation","projectId","target","values"))
        require(input.getJSONObject("target").keys().asSequence().toSet()==setOf("stageId","kind","index","title","version"))
        val target=target(input)
        require(EditorRecovery.fingerprint(derive(target,JSONObject().put("form",input.getJSONObject("values"))))==EditorRecovery.fingerprint(input))
        true
    }.getOrDefault(false)
    fun envelope(owner:String,input:JSONObject,submissionId:String,receiptOnly:Boolean):JSONObject {
        require(owner.length==73 && NativeCallUiPolicy.validConnection(owner.substringBefore(':')) &&
            NativeCallUiPolicy.validConnection(owner.substringAfter(':')) && NativeCallUiPolicy.validConnection(submissionId) && valid(input))
        // Distinct kinds fail closed on old servers which strip unknown fields.
        return JSONObject().put("owner",owner).put("kind",if(receiptOnly)"project-schedule-receipt" else "project-schedule")
            .put("input",JSONObject(input.toString())).put("submissionId",submissionId)
    }
    fun receipt(input:JSONObject,result:JSONObject):Boolean=runCatching {
        require(valid(input));val target=target(input)
        result.keys().asSequence().toSet()==setOf("ok","operation","projectId","stageId","kind","index","version") &&
            result.opt("ok")==true && result.optString("operation")=="schedule" && result.optString("projectId")==target.projectId &&
            result.optString("stageId")==target.stageId && result.optString("kind")==target.kind && result.opt("index")==target.index &&
            result.opt("version").let {it is Int || it is Long} && result.optLong("version")==target.version+1
    }.getOrDefault(false)
    fun same(a:ProjectScheduleSources.Target,b:ProjectScheduleSources.Target)=a.projectId==b.projectId && a.id==b.id
    data class Evidence(val pending:Boolean=false,val acknowledgedVersion:Long=0)
    fun evidence(queue:JSONObject,target:ProjectScheduleSources.Target,exclude:String?=null):Evidence {
        require(!queue.has("rows") || queue.optJSONArray("rows")!=null)
        val rows=queue.optJSONArray("rows")?:JSONArray();var held=false;var acknowledged=0L
        for(i in 0 until rows.length()) {
            val row=rows.getJSONObject(i);if(row.optString("key")==exclude)continue
            if(marked(row))require(schedule(row) && valid(row.getJSONObject("input")))
            if(row.optString("kind")!="site")continue
            val input=row.optJSONObject("input")?:continue
            if(input.optString("operation")=="schedule" && !NativeCallUiPolicy.validConnection(input.optString("projectId"))) {
                if(row.optString("state")!="done")held=true
                continue
            }
            if(input.optString("projectId")!=target.projectId)continue
            val state=row.optString("state")
            // Keep the established project-wide uncertain-site hold as well
            // as the exact composite schedule interlock.
            if(state in setOf("sending","review"))held=true
            if(input.optString("operation")!="schedule")continue
            val other=runCatching {ProjectScheduleCommands.target(input)}.getOrNull()
            if(other==null) {if(state!="done")held=true;continue}
            if(!same(target,other))continue
            if(state!="done")held=true
            else if(marked(row)) {
                val receipt=row.opt("acknowledgedVersion")
                require((receipt is Int || receipt is Long) && (receipt as Number).toLong()==other.version+1)
                acknowledged=maxOf(acknowledged,(receipt as Number).toLong())
            }
        }
        return Evidence(held,acknowledged)
    }
    fun merge(prior:JSONArray,incoming:JSONArray,allows:(JSONObject)->Boolean,bundled:Boolean):JSONArray {
        val old=(0 until prior.length()).map {prior.getJSONObject(it)}.associateBy {it.getString("key")}
        for(i in 0 until incoming.length()) {
            val row=incoming.getJSONObject(i);val before=old[row.getString("key")]
            if(marked(row) || before?.let(::marked)==true)require(before!=null && EditorRecovery.fingerprint(before)==EditorRecovery.fingerprint(row)) {
                "Saved planning dates use their dedicated save and confirmation controls."
            }
            if(bundled && schedule(row) && (before==null || !schedule(before)))error("Open the item's planning editor to save dates on this phone.")
            if(bundled && before?.let(::schedule)==true && !marked(before) && EditorRecovery.fingerprint(before)!=EditorRecovery.fingerprint(row)) {
                val from=before.optString("state");val to=row.optString("state")
                require(from in setOf("pending","sending") && (to==from || from=="pending" && to=="sending" || from=="sending" && to in setOf("pending","review","done"))) {
                    "An earlier schedule cannot be rearmed. Its original inputs remain saved for review."
                }
                if(to!="done")require(schedule(row) && EditorRecovery.fingerprint(before.getJSONObject("input"))==EditorRecovery.fingerprint(row.optJSONObject("input"))) {
                    "An earlier queued schedule keeps its original target and inputs until confirmation."
                }
            }
        }
        val merged=OperationDrafts.merge(prior,incoming,allows)
        val ids=(0 until merged.length()).map {merged.getJSONObject(it).getString("key")}.toSet()
        for(row in old.values)if((marked(row) || schedule(row)) && row.optString("state")!="done" && row.getString("key") !in ids)merged.put(row)
        require(merged.length()<=250);return merged
    }
}
