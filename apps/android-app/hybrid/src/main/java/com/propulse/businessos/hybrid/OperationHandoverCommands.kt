package com.propulse.businessos.hybrid

import java.time.LocalDate
import org.json.JSONArray
import org.json.JSONObject

/** A handover receipt confirms only its original handover and plan transition.
 * It does not establish customer acceptance, a payment or a new checklist. */
internal object OperationHandoverCommands {
    private fun fields(value:JSONObject)=OperationHandoverSources.fields(value)
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    fun marked(row:JSONObject)=row.has("operationHandover")
    fun handover(row:JSONObject)=row.optString("kind")=="site" && row.optJSONObject("input")?.let {it.optString("operation") in OperationHandoverSources.operations || it.optString("action") in OperationHandoverSources.operations}==true
    fun legacy(row:JSONObject)=row.optString("kind")=="record" && row.optJSONObject("input")?.let {
        it.optString("section")=="operation_handover" || it.optString("section")=="operation_create" && it.optJSONObject("values")?.optString("action")==OperationHandoverSources.CREATE
    }==true
    fun legacyEdit(kind:String)=kind in OperationHandoverSources.operations.map {"cmd_op_$it"}
    fun genericAllowed(row:JSONObject,bundled:Boolean)=!marked(row) && !handover(row) && !legacy(row)
    private fun raw(value:JSONObject,key:String,max:Int) {
        val text=value.opt(key);require(text is String && text.length<=max && Charsets.UTF_8.newEncoder().canEncode(text)) {"The handover text exceeds the phone limit or has an incomplete Unicode character. Earlier text remains saved."}
    }
    private fun results(value:JSONObject):List<JSONObject> {
        val all=value.getJSONArray("results");require(all.length()<=100);return (0 until all.length()).map {all.getJSONObject(it)}
    }
    fun validateValues(operation:String,value:JSONObject) {
        when(operation) {
            OperationHandoverSources.CREATE -> {require(fields(value)==setOf("plan_id","template_id"));raw(value,"plan_id",128);raw(value,"template_id",128)}
            OperationHandoverSources.SAVE,OperationHandoverSources.APPROVE -> {
                require(fields(value)==setOf("results")+OperationHandoverSources.notes+OperationHandoverSources.dates)
                for(item in results(value)) {require(fields(item)==setOf("key","result","note"));raw(item,"key",200);raw(item,"result",128);raw(item,"note",6000)}
                for(key in OperationHandoverSources.notes)raw(value,key,16000)
                for(key in OperationHandoverSources.dates)raw(value,key,128)
            }
            else -> error("Unknown handover action")
        }
    }
    fun date(value:String)=Regex("[0-9]{4}-[0-9]{2}-[0-9]{2}").matches(value) && runCatching {LocalDate.parse(value).year>0}.getOrDefault(false)
    private fun count(value:String)=value.trim(' ').let {it.codePointCount(0,it.length)}
    private fun static(target:OperationHandoverSources.Target,values:JSONObject) {
        validateValues(target.operation,values);require(target.version<=OperationHandoverSources.MAX_VERSION)
        if(target.operation==OperationHandoverSources.CREATE) {
            require(OperationHandoverSources.rawUuid(values.getString("plan_id")) && values.getString("plan_id").lowercase()==target.planId && OperationHandoverSources.rawUuid(values.getString("template_id")));return
        }
        val rows=results(values);require(rows.isNotEmpty() && rows.map {it.getString("key")}.distinct().size==rows.size)
        for(item in rows)require(item.getString("key").isNotEmpty() && ProjectStageQcSources.unicode(item.getString("key")) && item.getString("result") in OperationHandoverSources.results && ProjectStageQcSources.unicode(item.getString("note")) && item.getString("note").let {it.codePointCount(0,it.length)}<=3000)
        for(key in OperationHandoverSources.notes)require(ProjectStageQcSources.unicode(values.getString(key)) && values.getString(key).let {it.codePointCount(0,it.length)}<=10000)
        for(key in OperationHandoverSources.dates)require(values.getString(key).let {it.isEmpty() || date(it)})
        val start=values.getString("warranty_start");val end=values.getString("warranty_end");require(start.isEmpty() || end.isEmpty() || start<=end)
        if(target.operation==OperationHandoverSources.APPROVE)require(target.planVersion<=OperationHandoverSources.MAX_VERSION && rows.none {it.getString("result")=="fail"} && listOf("commercial_review","materials_review").all {count(values.getString(it))>=3})
    }
    fun derive(target:OperationHandoverSources.Target,values:JSONObject):JSONObject {
        OperationHandoverSources.target(target.json());static(target,values)
        return JSONObject().put("operation",target.operation).put("projectId",target.projectId).put("target",target.publicJson()).put("values",copy(values)).also {require(it.toString().toByteArray(Charsets.UTF_8).size<=14000)}
    }
    fun target(row:JSONObject):OperationHandoverSources.Target {
        val input=row.getJSONObject("input");val marker=row.getJSONObject("operationHandover")
        val target=OperationHandoverSources.selected(input.getString("operation"),input.getString("projectId"),marker.getString("recordId"),input.getJSONObject("target"))
        require(marker.getString("sourceId")==target.id);return target
    }
    private fun inputTarget(input:JSONObject):OperationHandoverSources.Target {
        require(fields(input)==setOf("operation","projectId","target","values") && OperationHandoverSources.uuid(input.optString("projectId")))
        val raw=input.getJSONObject("target");OperationHandoverSources.publicTarget(raw)
        return OperationHandoverSources.selected(input.getString("operation"),input.getString("projectId"),raw.getString(if(raw.isNull("handoverId"))"planId" else "handoverId"),raw)
    }
    fun original(input:JSONObject)=runCatching {val target=inputTarget(input);validateValues(target.operation,input.getJSONObject("values"));true}.getOrDefault(false)
    fun valid(input:JSONObject)=runCatching {derive(inputTarget(input),input.getJSONObject("values"));true}.getOrDefault(false)
    fun validateSubmission(target:OperationHandoverSources.Target,values:JSONObject,source:JSONObject,templates:JSONArray) {
        derive(target,values);val original=OperationHandoverSources.source(source);val current=OperationHandoverSources.templates(templates)
        require(EditorRecovery.fingerprint(original.getJSONObject("target"))==EditorRecovery.fingerprint(target.publicJson()))
        val actions=original.getJSONArray("actions");require((0 until actions.length()).any {actions.getString(it)==target.operation})
        if(target.operation==OperationHandoverSources.CREATE)require((0 until current.length()).any {current.getJSONObject(it).getString("id").equals(values.getString("template_id"),true)})
        else {
            require(current.length()==0)
            val frozen=original.getJSONArray("checklist");val answers=results(values);require(answers.size==frozen.length())
            for(i in 0 until frozen.length()) {
                val check=frozen.getJSONObject(i);val answer=answers.single {it.getString("key")==check.getString("key")}
                if(target.operation==OperationHandoverSources.APPROVE && check.getBoolean("required"))require(answer.getString("result")=="pass")
            }
            val prior=original.getJSONObject("values")
            val start=values.getString("warranty_start").ifEmpty {prior.getString("warranty_start")};val end=values.getString("warranty_end").ifEmpty {prior.getString("warranty_end")}
            require(start.isEmpty() || end.isEmpty() || start<=end) {"Blank dates keep their saved values. Review the effective warranty dates."}
        }
    }
    fun receipt(input:JSONObject,submission:String,result:JSONObject):Boolean=runCatching {
        require(original(input) && OperationHandoverSources.uuid(submission) && fields(result)==setOf("ok","operation","projectId","target","values","submissionId","result") && result.opt("ok")==true)
        require(result.optString("submissionId")==submission && listOf("operation","projectId","target","values").all {EditorRecovery.fingerprint(input.get(it))==EditorRecovery.fingerprint(result.get(it))})
        val saved=result.getJSONObject("result");require(fields(saved)==setOf("id","entity","version","status","planId","planVersion","planStatus") && OperationHandoverSources.uuid(saved.optString("id")) && saved.optString("entity")=="handover_records" &&
            OperationHandoverSources.version(saved.opt("version")) && saved.getLong("version")>0 && OperationHandoverSources.version(saved.opt("planVersion")) && saved.getLong("planVersion")>0 && saved.optString("planStatus") in OperationHandoverSources.planStatuses)
        val target=input.getJSONObject("target");val operation=input.getString("operation")
        saved.getString("planId")==target.getString("planId") && saved.getLong("version")==target.getLong("version")+1 &&
            (operation==OperationHandoverSources.CREATE || saved.getString("id")==target.getString("handoverId")) &&
            if(operation==OperationHandoverSources.APPROVE)saved.optString("status")=="approved" && saved.optString("planStatus")=="handed_over" && saved.getLong("planVersion")==target.getLong("planVersion")+1
            else saved.optString("status")=="draft" && saved.getLong("planVersion")==target.getLong("planVersion")
    }.getOrDefault(false)
    fun envelope(owner:String,input:JSONObject,submission:String,receiptOnly:Boolean):JSONObject {
        require(owner.length==73 && OperationHandoverSources.uuid(owner.substringBefore(':')) && OperationHandoverSources.uuid(owner.substringAfter(':')) && OperationHandoverSources.uuid(submission) && if(receiptOnly)original(input) else valid(input))
        return JSONObject().put("owner",owner).put("kind",if(receiptOnly)"operation-handover-receipt" else "operation-handover").put("input",copy(input)).put("submissionId",submission)
    }
    fun same(a:OperationHandoverSources.Target,b:OperationHandoverSources.Target)=a.projectId==b.projectId && a.planId==b.planId
    data class Evidence(val pending:Boolean=false,val acknowledgedVersion:Long=-1)
    private fun legacyConflicts(row:JSONObject,target:OperationHandoverSources.Target):Boolean {
        val input=row.optJSONObject("input")?:return true
        if(input.optString("projectId").isNotBlank() && input.optString("projectId")!=target.projectId)return false
        val command=input.optJSONObject("values")?.optJSONObject("input")?:return true
        if(input.optString("section")=="operation_create") {
            val plan=command.optString("plan_id");if(OperationHandoverSources.uuid(plan) && plan!=target.planId)return false
            return !(row.optString("state")=="done" && OperationHandoverLegacyOriginals.proven(row) && target.handoverId!=null && row.optString("remote")==target.handoverId)
        }
        val id=command.optString("id")
        return target.handoverId==null || !OperationHandoverSources.uuid(id) || id==target.handoverId
    }
    fun evidence(queue:JSONObject,target:OperationHandoverSources.Target,exclude:String?=null,input:JSONObject?=null,independent:(JSONObject)->Boolean={false}):Evidence {
        require(!queue.has("rows") || queue.optJSONArray("rows")!=null);val rows=queue.optJSONArray("rows")?:JSONArray();require(rows.length()<=250)
        require((0 until rows.length()).map {rows.getJSONObject(it).getString("key")}.distinct().size==rows.length());var pending=false;var acknowledged=-1L
        for(i in 0 until rows.length()) {
            val row=rows.getJSONObject(i);if(row.optString("key")==exclude)continue
            val phase=row.optString("state");val command=row.optJSONObject("input")
            if(legacy(row)) {if(legacyConflicts(row,target))pending=true;continue}
            if(marked(row))require(handover(row) && original(requireNotNull(command)))
            if(command?.optString("projectId")!=target.projectId)continue
            if(!handover(row))continue
            if(!marked(row)) {if(phase!="done")pending=true;continue}
            val other=target(row)
            if(phase=="done") {
                require(receipt(command,row.getString("key"),row.getJSONObject("receipt")))
                if(same(target,other))acknowledged=maxOf(acknowledged,other.version)
                continue
            }
            val duplicate=input!=null && EditorRecovery.fingerprint(input)==EditorRecovery.fingerprint(command)
            if(same(target,other) || duplicate || !independent(row))pending=true
        }
        return Evidence(pending,acknowledged)
    }
    fun legacyEdits(owner:String,all:JSONObject):JSONObject {
        val selected=JSONObject()
        for(key in all.keys().asSequence()) {
            val item=all.optJSONObject(key);val body=item?.optJSONObject("body")
            if((key.startsWith("$owner:cmd_op_handover_") || body?.optString("scope")==owner && legacyEdit(body.optString("kind"))))selected.put(key,all.get(key))
        }
        return selected
    }
    fun legacyEditEvidence(owner:String,target:OperationHandoverSources.Target,all:JSONObject):Evidence {
        val selected=legacyEdits(owner,all);if(selected.length()>250)return Evidence(true)
        for(key in selected.keys().asSequence()) {
            val conflict=runCatching {
                val original=OperationHandoverLegacyEdits.original(owner,key,selected.getJSONObject(key))
                val value=original.input;val id=value.optString("id")
                if(target.handoverId!=null && OperationHandoverSources.uuid(id) && id!=target.handoverId)false
                else if(original.kind=="cmd_op_handover_create" && OperationHandoverSources.uuid(value.optString("plan_id")) && value.optString("plan_id")!=target.planId)false
                else true
            }.getOrDefault(true)
            if(conflict)return Evidence(true)
        }
        return Evidence()
    }
    fun merge(prior:JSONArray,incoming:JSONArray,allows:(JSONObject)->Boolean,bundled:Boolean):JSONArray {
        val old=(0 until prior.length()).map {prior.getJSONObject(it)}.associateBy {it.getString("key")}
        fun protected(row:JSONObject)=marked(row) || handover(row) || legacy(row)
        for(i in 0 until incoming.length()) {
            val row=incoming.getJSONObject(i);val previous=old[row.getString("key")]
            if(protected(row) || previous?.let(::protected)==true)require(previous!=null && EditorRecovery.fingerprint(previous)==EditorRecovery.fingerprint(row)) {"Handovers use their retained original preparation and receipt controls."}
        }
        val merged=OperationRequestCommands.merge(prior,incoming,allows,bundled);val ids=(0 until merged.length()).map {merged.getJSONObject(it).getString("key")}.toSet()
        for(row in old.values)if(protected(row) && (row.optString("state")!="done" || legacy(row)) && row.getString("key") !in ids)merged.put(row)
        require(merged.length()<=250);return merged
    }
}
