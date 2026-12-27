package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject

/** A decision is submitted once with its reviewed field result and immutable
 * evidence. Receipt lookup never prepares a file or repeats that decision. */
internal object ProjectStageQcCommands {
    fun marked(row:JSONObject)=row.has("projectStageQc")
    fun qc(row:JSONObject)=row.optString("kind")=="site" && row.optJSONObject("input")?.optString("operation")=="stage_qc"
    fun validateValues(values:JSONObject) {
        require(values.keys().asSequence().toSet()==setOf("decision","notes","onsite","photo") && values.opt("decision") is String &&
            (values.getString("decision").isEmpty() || values.getString("decision") in ProjectStageQcSources.decisions) &&
            values.opt("notes") is String && values.getString("notes").length<=16000 && Charsets.UTF_8.newEncoder().canEncode(values.getString("notes")) && values.opt("onsite") is Boolean)
        if(!values.isNull("photo"))ProjectStageQcSources.evidence(values.getJSONObject("photo"))
    }
    fun canonicalNotes(value:String)=value.trim(' ')
    fun derive(target:ProjectStageQcSources.Target,values:JSONObject):JSONObject {
        ProjectStageQcSources.target(target.json());validateValues(values)
        val notes=canonicalNotes(values.getString("notes"));val decision=values.getString("decision")
        require(target.version<=ProjectStageQcSources.MAX_WRITE_VERSION && decision in ProjectStageQcSources.decisions && (decision!="passed" || target.fieldStatus=="passed") &&
            values.getBoolean("onsite") && ProjectStageQcSources.unicode(notes) && notes.codePointCount(0,notes.length)<=2000 && !values.isNull("photo")) {
            "Choose the decision, confirm the on-site review, and select complete photo evidence. Notes must fit the current QC entry."
        }
        val canonical=JSONObject(values.toString()).put("notes",notes)
        return JSONObject().put("operation","stage_qc").put("projectId",target.projectId).put("target",target.publicJson()).put("values",canonical)
    }
    fun target(input:JSONObject):ProjectStageQcSources.Target {
        require(input.optString("operation")=="stage_qc");return ProjectStageQcSources.selected(input.getString("projectId"),input.getJSONObject("target"))
    }
    fun valid(input:JSONObject):Boolean=runCatching {
        require(input.keys().asSequence().toSet()==setOf("operation","projectId","target","values"))
        EditorRecovery.fingerprint(derive(target(input),input.getJSONObject("values")))==EditorRecovery.fingerprint(input)
    }.getOrDefault(false)
    fun receipt(input:JSONObject,submission:String,result:JSONObject):Boolean=runCatching {
        require(valid(input) && ProjectStageQcSources.uuid(submission));val target=target(input);val values=input.getJSONObject("values");val photo=values.getJSONObject("photo")
        result.keys().asSequence().toSet()==setOf("ok","operation","projectId","stageId","index","submissionId","reviewId","photoId","target","values","reworkRequired") &&
            result.opt("ok")==true && result.optString("operation")=="stage_qc" && result.optString("projectId")==target.projectId && result.optString("stageId")==target.stageId &&
            ProjectStageQcSources.index(result.opt("index")) && result.getInt("index")==target.index && result.optString("submissionId")==submission &&
            ProjectStageQcSources.uuid(result.optString("reviewId")) && ProjectStageQcSources.uuid(result.optString("photoId")) &&
            (photo.getString("kind")!="existing" || result.getString("photoId")==photo.getString("mediaId")) &&
            EditorRecovery.fingerprint(result.getJSONObject("target"))==EditorRecovery.fingerprint(target.publicJson()) &&
            EditorRecovery.fingerprint(result.getJSONObject("values"))==EditorRecovery.fingerprint(values) && result.opt("reworkRequired")== (values.getString("decision")=="failed")
    }.getOrDefault(false)
    fun envelope(owner:String,input:JSONObject,submission:String,receiptOnly:Boolean):JSONObject {
        require(owner.length==73 && ProjectStageQcSources.uuid(owner.substringBefore(':')) && ProjectStageQcSources.uuid(owner.substringAfter(':')) && valid(input) && ProjectStageQcSources.uuid(submission))
        return JSONObject().put("owner",owner).put("kind",if(receiptOnly)"project-stage-qc-receipt" else "project-stage-qc").put("input",JSONObject(input.toString())).put("submissionId",submission)
    }
    fun same(a:ProjectStageQcSources.Target,b:ProjectStageQcSources.Target)=a.projectId==b.projectId && a.stageId==b.stageId && a.index==b.index
    data class Evidence(val pending:Boolean=false,val acknowledgedVersion:Long=-1)
    fun evidence(queue:JSONObject,target:ProjectStageQcSources.Target,exclude:String?=null):Evidence {
        require(!queue.has("rows") || queue.optJSONArray("rows")!=null);val rows=queue.optJSONArray("rows")?:JSONArray();require(rows.length()<=250)
        require((0 until rows.length()).map {rows.getJSONObject(it).getString("key")}.distinct().size==rows.length());var pending=false;var acknowledged=-1L
        for(i in 0 until rows.length()) {
            val row=rows.getJSONObject(i);if(row.optString("key")==exclude)continue
            if(marked(row))require(qc(row) && valid(row.getJSONObject("input")))
            if(row.optString("kind")!="site")continue;val input=row.optJSONObject("input")?:continue;val phase=row.optString("state")
            if(qc(row) && !ProjectStageQcSources.uuid(input.optString("projectId"))) {if(phase!="done")pending=true;continue}
            if(input.optString("projectId")!=target.projectId)continue
            if(phase in setOf("sending","review"))pending=true
            if(!qc(row))continue;val other=runCatching {target(input)}.getOrNull()
            if(other==null) {if(phase!="done")pending=true;continue}
            if(!same(target,other))continue
            if(phase!="done")pending=true else if(marked(row)) {
                require(receipt(input,row.getString("key"),row.getJSONObject("receipt")))
                if(other.context==target.context)acknowledged=maxOf(acknowledged,other.version)
            }
        }
        return Evidence(pending,acknowledged)
    }
    fun merge(prior:JSONArray,incoming:JSONArray,allows:(JSONObject)->Boolean,bundled:Boolean):JSONArray {
        val old=(0 until prior.length()).map {prior.getJSONObject(it)}.associateBy {it.getString("key")}
        for(i in 0 until incoming.length()) {
            val row=incoming.getJSONObject(i);val before=old[row.getString("key")]
            if(marked(row) || qc(row) || before?.let(::marked)==true || before?.let(::qc)==true)
                require(before!=null && EditorRecovery.fingerprint(before)==EditorRecovery.fingerprint(row)) {"QC decisions use their dedicated saved review and original receipt controls."}
        }
        val merged=ProjectMarketplaceRequestCommands.merge(prior,incoming,allows,bundled);val ids=(0 until merged.length()).map {merged.getJSONObject(it).getString("key")}.toSet()
        for(row in old.values)if((marked(row) || qc(row)) && row.optString("state")!="done" && row.getString("key") !in ids)merged.put(row)
        require(merged.length()<=250);return merged
    }
}
