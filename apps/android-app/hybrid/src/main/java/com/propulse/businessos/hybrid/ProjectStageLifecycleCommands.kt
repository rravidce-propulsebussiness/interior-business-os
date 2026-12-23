package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject

/** An explicitly queued choice is fixed to one stage generation, agreement
 * scope and revision. Only its exact original receipt may acknowledge it. */
internal object ProjectStageLifecycleCommands {
    fun marked(row:JSONObject)=row.has("projectStageLifecycle")
    fun lifecycle(row:JSONObject)=row.optString("kind")=="site" && row.optJSONObject("input")?.optString("operation")=="stage_execution"
    fun validateValues(values:JSONObject) {
        require(values.keys().asSequence().toSet()==setOf("action") && values.opt("action") is String &&
            (values.getString("action").isEmpty() || values.getString("action") in ProjectStageLifecycleSources.actions))
    }
    fun resultingStatus(status:String,action:String):String?=when {
        status=="not_started" && action=="start" -> "in_progress"
        status=="in_progress" && action=="pause" -> "on_hold"
        status=="on_hold" && action=="resume" -> "in_progress"
        status=="in_progress" && action=="submit_for_qc" -> "ready_for_qc"
        status=="ready_for_qc" && action=="reopen" -> "in_progress"
        status=="in_progress" && action=="mark_complete" -> "completed"
        else -> null
    }
    fun derive(target:ProjectStageLifecycleSources.Target,values:JSONObject):JSONObject {
        ProjectStageLifecycleSources.target(target.json());validateValues(values)
        require(target.version<ProjectStageLifecycleSources.MAX_VERSION && resultingStatus(target.status,values.getString("action"))!=null) {
            "Choose an available stage action. The original choice remains saved."
        }
        return JSONObject().put("operation","stage_execution").put("projectId",target.projectId)
            .put("target",target.publicJson()).put("values",JSONObject(values.toString()))
    }
    fun target(input:JSONObject):ProjectStageLifecycleSources.Target {
        require(input.optString("operation")=="stage_execution")
        return ProjectStageLifecycleSources.selected(input.getString("projectId"),input.getJSONObject("target"))
    }
    fun valid(input:JSONObject):Boolean=runCatching {
        require(input.keys().asSequence().toSet()==setOf("operation","projectId","target","values"))
        EditorRecovery.fingerprint(derive(target(input),input.getJSONObject("values")))==EditorRecovery.fingerprint(input)
    }.getOrDefault(false)
    fun receipt(input:JSONObject,submission:String,result:JSONObject):Boolean=runCatching {
        require(valid(input) && NativeCallUiPolicy.validConnection(submission))
        val target=target(input);val action=input.getJSONObject("values").getString("action")
        result.keys().asSequence().toSet()==setOf("ok","operation","projectId","stageId","action","context","version","status","submissionId") &&
            result.opt("ok")==true && result.optString("operation")=="stage_execution" && result.optString("projectId")==target.projectId &&
            result.optString("stageId")==target.stageId && result.optString("action")==action && result.optString("context")==target.context &&
            ProjectStageLifecycleSources.version(result.opt("version")) && result.getLong("version")==target.version+1 &&
            result.optString("status")==resultingStatus(target.status,action) && result.optString("submissionId")==submission
    }.getOrDefault(false)
    fun envelope(owner:String,input:JSONObject,submission:String,receiptOnly:Boolean):JSONObject {
        require(owner.length==73 && NativeCallUiPolicy.validConnection(owner.substringBefore(':')) &&
            NativeCallUiPolicy.validConnection(owner.substringAfter(':')) && valid(input) && NativeCallUiPolicy.validConnection(submission))
        return JSONObject().put("owner",owner).put("kind",if(receiptOnly)"project-stage-lifecycle-receipt" else "project-stage-lifecycle")
            .put("input",JSONObject(input.toString())).put("submissionId",submission)
    }
    fun same(a:ProjectStageLifecycleSources.Target,b:ProjectStageLifecycleSources.Target)=a.projectId==b.projectId && a.stageId==b.stageId
    data class Evidence(val pending:Boolean=false,val acknowledgedVersion:Long=0)
    fun evidence(queue:JSONObject,target:ProjectStageLifecycleSources.Target,exclude:String?=null):Evidence {
        require(!queue.has("rows") || queue.optJSONArray("rows")!=null)
        val rows=queue.optJSONArray("rows")?:JSONArray();var held=false;var acknowledged=0L
        require((0 until rows.length()).map {rows.getJSONObject(it).getString("key")}.distinct().size==rows.length())
        for(i in 0 until rows.length()) {
            val row=rows.getJSONObject(i);if(row.optString("key")==exclude)continue
            if(marked(row))require(lifecycle(row) && valid(row.getJSONObject("input")))
            if(row.optString("kind")!="site")continue
            val input=row.optJSONObject("input")?:continue;val state=row.optString("state")
            if(lifecycle(row) && !NativeCallUiPolicy.validConnection(input.optString("projectId"))) {if(state!="done")held=true;continue}
            if(input.optString("projectId")!=target.projectId)continue
            if(state in setOf("sending","review"))held=true
            if(!lifecycle(row))continue
            val other=runCatching {ProjectStageLifecycleCommands.target(input)}.getOrNull()
            if(other==null) {if(state!="done")held=true;continue}
            if(!same(target,other))continue
            if(state!="done")held=true
            else if(marked(row)) {
                require(receipt(input,row.getString("key"),row.getJSONObject("receipt")))
                if(other.context==target.context)acknowledged=maxOf(acknowledged,other.version+1)
            }
        }
        return Evidence(held,acknowledged)
    }
    fun merge(prior:JSONArray,incoming:JSONArray,allows:(JSONObject)->Boolean,bundled:Boolean):JSONArray {
        val old=(0 until prior.length()).map {prior.getJSONObject(it)}.associateBy {it.getString("key")}
        for(i in 0 until incoming.length()) {
            val row=incoming.getJSONObject(i);val before=old[row.getString("key")]
            if(marked(row) || before?.let(::marked)==true || lifecycle(row) || before?.let(::lifecycle)==true)
                require(before!=null && EditorRecovery.fingerprint(before)==EditorRecovery.fingerprint(row)) {
                    "Saved stage actions use their dedicated review and confirmation controls."
                }
        }
        val merged=ProjectGateCommands.merge(prior,incoming,allows,bundled)
        val ids=(0 until merged.length()).map {merged.getJSONObject(it).getString("key")}.toSet()
        for(row in old.values)if((marked(row) || lifecycle(row)) && row.optString("state")!="done" && row.getString("key") !in ids)merged.put(row)
        require(merged.length()<=250);return merged
    }
}
