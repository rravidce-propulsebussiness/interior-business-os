package com.propulse.businessos.hybrid

import java.time.LocalDate
import org.json.JSONArray
import org.json.JSONObject

/** Immutable physical plan commands and exact two-level canonical receipts. */
internal object OperationPlanCommands {
    private fun fields(v:JSONObject)=OperationPlanSources.fields(v)
    private fun copy(v:JSONObject)=JSONObject(v.toString())
    fun marked(row:JSONObject)=row.has("operationPlan")
    fun plan(row:JSONObject)=row.optString("kind")=="site" && row.optJSONObject("input")?.let {it.optString("operation") in OperationPlanSources.operations || it.optString("action") in OperationPlanSources.operations}==true
    fun legacy(row:JSONObject)=row.optString("kind") in setOf("record","operation") && row.optJSONObject("input")?.let {
        val values=if(row.optString("kind")=="operation")it else it.optJSONObject("values")
        (row.optString("kind")=="operation" || it.optString("section") in setOf("operations","operation_create","operation_plan")) && (values?.optString("action") in OperationPlanSources.operations || values?.optString("operation") in OperationPlanSources.operations)
    }==true
    fun legacyEdit(kind:String)=kind in OperationPlanSources.operations.map {"cmd_op_$it"}
    fun genericAllowed(row:JSONObject,bundled:Boolean)=!marked(row) && !plan(row) && !legacy(row)
    private fun raw(v:JSONObject,key:String,max:Int) {val s=v.opt(key);require(s is String && s.length<=max && Charsets.UTF_8.newEncoder().canEncode(s)) {"The raw plan text cannot be stored in this format. Earlier text remains retained."}}
    fun validateValues(operation:String,v:JSONObject) {
        val keys=when(operation) {OperationPlanSources.CREATE->setOf("contract_id","manager_id","planned_start","planned_end","notes");OperationPlanSources.REVISE->setOf("notes");OperationPlanSources.STATUS->setOf("status","reason");OperationPlanSources.REFRESH,OperationPlanSources.APPROVE->emptySet();else->error("Unknown plan action")}
        require(fields(v)==keys);for(k in keys)raw(v,k,if(k in setOf("notes","reason"))16000 else 128)
    }
    fun date(v:String)=Regex("[0-9]{4}-[0-9]{2}-[0-9]{2}").matches(v) && runCatching {LocalDate.parse(v).year in 1..9999}.getOrDefault(false)
    private fun scalar(v:String)=ProjectStageQcSources.unicode(v)
    private fun nonblank(v:String)=v.trim {it in "\u0009\u000a\u000b\u000c\u000d\u0020\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"}.isNotEmpty()
    fun canonicalBytes(t:OperationPlanSources.Target,v:JSONObject):Int {
        val body=when(t.operation) {
            OperationPlanSources.CREATE->JSONObject().put("contract_id",v.getString("contract_id")).put("notes",v.getString("notes")).also {for(k in listOf("manager_id","planned_start","planned_end"))if(v.getString(k).isNotEmpty())it.put(k,v.getString(k))}
            OperationPlanSources.REVISE->JSONObject().put("id",t.planId).put("version",t.planVersion).put("notes",v.getString("notes"))
            OperationPlanSources.STATUS->JSONObject().put("id",t.planId).put("version",t.planVersion).put("status",v.getString("status")).put("reason",v.getString("reason"))
            else->JSONObject().put("id",t.revisionId).put("version",t.revisionVersion)
        }
        return (OperationPlanSnapshots.compactBytes(body)+2*body.length()-1).toInt()
    }
    private fun static(t:OperationPlanSources.Target,v:JSONObject) {
        validateValues(t.operation,v);require(t.version<=OperationPlanSources.MAX_VERSION && canonicalBytes(t,v)<=20000)
        when(t.operation) {
            OperationPlanSources.CREATE->{require(OperationPlanSources.rawUuid(v.getString("contract_id")) && v.getString("contract_id").lowercase()==t.contractId && (v.getString("manager_id").isEmpty() || OperationPlanSources.rawUuid(v.getString("manager_id"))))
                val start=v.getString("planned_start");val end=v.getString("planned_end");require((start.isEmpty() || date(start)) && (end.isEmpty() || date(end)) && (start.isEmpty() || end.isEmpty() || start<=end) && scalar(v.getString("notes")) && v.getString("notes").let {it.codePointCount(0,it.length)}<=10000)}
            OperationPlanSources.REVISE->require(scalar(v.getString("notes")) && v.getString("notes").let {it.codePointCount(0,it.length)}<=10000)
            OperationPlanSources.STATUS->{val reason=v.getString("reason");require(v.getString("status") in OperationPlanSources.nextStatuses && scalar(reason) && reason.codePointCount(0,reason.length)<=10000 && nonblank(reason));if(v.getString("status") in setOf("on_hold","cancelled"))require(reason.trim(' ').let {it.codePointCount(0,it.length)}>=3)}
        }
    }
    fun derive(t:OperationPlanSources.Target,v:JSONObject):JSONObject {OperationPlanSources.target(t.json());static(t,v);return JSONObject().put("operation",t.operation).put("projectId",t.projectId).put("target",t.publicJson()).put("values",copy(v))}
    fun target(row:JSONObject):OperationPlanSources.Target {val input=row.getJSONObject("input");val marker=row.getJSONObject("operationPlan");val t=OperationPlanSources.selected(input.getString("operation"),input.getString("projectId"),marker.getString("recordId"),input.getJSONObject("target"));require(marker.getString("sourceId")==t.id);return t}
    private fun inputTarget(input:JSONObject):OperationPlanSources.Target {require(fields(input)==setOf("operation","projectId","target","values"));val operation=input.getString("operation");val t=input.getJSONObject("target");return OperationPlanSources.selected(operation,input.getString("projectId"),t.getString(OperationPlanSources.identity(operation)),t)}
    fun original(input:JSONObject)=runCatching {val t=inputTarget(input);validateValues(t.operation,input.getJSONObject("values"));true}.getOrDefault(false)
    fun valid(input:JSONObject)=runCatching {derive(inputTarget(input),input.getJSONObject("values"));true}.getOrDefault(false)
    fun validateSubmission(t:OperationPlanSources.Target,v:JSONObject,source:JSONObject,managers:JSONArray) {
        derive(t,v);val s=OperationPlanSources.source(source);val choices=OperationPlanSources.managers(managers);require(EditorRecovery.fingerprint(s.getJSONObject("target"))==EditorRecovery.fingerprint(t.publicJson()))
        val actions=s.getJSONArray("actions");require((0 until actions.length()).any {actions.getString(it)==t.operation})
        if(t.operation==OperationPlanSources.CREATE)require(v.getString("manager_id").isEmpty() || (0 until choices.length()).any {choices.getJSONObject(it).getString("id")==v.getString("manager_id").lowercase()}) else require(choices.length()==0)
        if(t.operation==OperationPlanSources.STATUS)require(s.getJSONArray("allowedStatuses").let {a->(0 until a.length()).any {a.getString(it)==v.getString("status")}})
    }
    fun receipt(input:JSONObject,submission:String,value:JSONObject,source:JSONObject?=null):Boolean=runCatching {
        require(original(input) && OperationPlanSources.uuid(submission) && fields(value)==setOf("ok","operation","projectId","target","values","submissionId","result") && value.opt("ok")==true && value.optString("submissionId")==submission && listOf("operation","projectId","target","values").all {EditorRecovery.fingerprint(input.get(it))==EditorRecovery.fingerprint(value.get(it))})
        val r=value.getJSONObject("result");require(fields(r)==setOf("id","entity","version","status","planId","planVersion","planStatus","revisionId","revisionVersion","revisionStatus","estimateRevisionId","scopeFingerprint","supersededRevision"))
        for(k in listOf("id","planId"))require(OperationPlanSources.uuid(r.optString(k)));for(k in listOf("version","planVersion"))OperationPlanSnapshots.integer(r.opt(k))
        require(r.getString("planStatus") in OperationPlanSources.planStatuses && r.getString("status") in OperationPlanSources.planStatuses+OperationPlanSources.revisionStatuses)
        for(k in listOf("revisionId","estimateRevisionId"))if(!r.isNull(k))require(OperationPlanSources.uuid(r.optString(k)))
        if(!r.isNull("revisionVersion"))OperationPlanSnapshots.integer(r.opt("revisionVersion"));if(!r.isNull("revisionStatus"))require(r.getString("revisionStatus") in OperationPlanSources.revisionStatuses)
        if(!r.isNull("scopeFingerprint"))require(Regex("[a-f0-9]{32}").matches(r.getString("scopeFingerprint")))
        if(!r.isNull("supersededRevision")) {val old=r.getJSONObject("supersededRevision");require(fields(old)==setOf("id","version","status") && OperationPlanSources.uuid(old.optString("id")) && old.optString("status")=="superseded");OperationPlanSnapshots.integer(old.opt("version"))}
        val t=inputTarget(input);if(t.operation!=OperationPlanSources.CREATE)require(r.getString("planId")==t.planId)
        if(t.operation==OperationPlanSources.STATUS) {
            require(r.getString("id")==r.getString("planId") && r.getString("entity")=="execution_plans" && r.getLong("version")==t.planVersion+1 && r.getLong("planVersion")==r.getLong("version") && r.getString("status")==r.getString("planStatus") && r.getString("planStatus")==input.getJSONObject("values").getString("status") && listOf("revisionId","revisionVersion","revisionStatus","estimateRevisionId","scopeFingerprint","supersededRevision").all(r::isNull))
        } else {
            require(listOf("revisionId","revisionVersion","revisionStatus","estimateRevisionId","scopeFingerprint").none(r::isNull))
            if(t.operation==OperationPlanSources.CREATE)require(r.getString("id")==r.getString("planId") && r.getString("entity")=="execution_plans" && r.getLong("version")==1L && r.getLong("planVersion")==1L && r.getString("status")=="planning" && r.getString("planStatus")=="planning" && r.getLong("revisionVersion")==1L && r.getString("revisionStatus")=="draft" && r.isNull("supersededRevision"))
            else {
                require(r.getString("entity")=="execution_plan_revisions" && r.getString("id")==r.getString("revisionId") && r.getLong("version")==r.getLong("revisionVersion") && r.getString("status")==r.getString("revisionStatus"))
                if(t.operation==OperationPlanSources.REVISE)require(r.getLong("planVersion")==t.planVersion+1 && r.getLong("revisionVersion")==1L && r.getString("revisionStatus")=="draft" && r.isNull("supersededRevision"))
                else require(r.getLong("planVersion")==t.planVersion && r.getString("revisionId")==t.revisionId && r.getLong("revisionVersion")==t.revisionVersion+1 && if(t.operation==OperationPlanSources.REFRESH)r.getString("revisionStatus")=="draft" && r.isNull("supersededRevision") else r.getString("revisionStatus")=="approved" && (r.isNull("supersededRevision") || r.getJSONObject("supersededRevision").getString("id")!=r.getString("revisionId")))
            }
        }
        if(source!=null) {
            val s=OperationPlanSources.source(source);require(EditorRecovery.fingerprint(s.getJSONObject("target"))==EditorRecovery.fingerprint(t.publicJson()))
            if(t.operation!=OperationPlanSources.STATUS) {val estimate=s.getJSONObject("estimate");require(r.getString("estimateRevisionId")==estimate.getString("id") && r.getString("scopeFingerprint")==estimate.getString("scopeFingerprint"))}
            if(t.operation !in setOf(OperationPlanSources.CREATE,OperationPlanSources.STATUS))require(r.getString("planStatus")==s.getJSONObject("plan").getString("status"))
            if(t.operation==OperationPlanSources.APPROVE) {
                val prior=s.optJSONObject("approvedRevision");val old=r.optJSONObject("supersededRevision");require((prior==null)==(old==null));if(prior!=null)require(old!!.getString("id")==prior.getString("id") && old.getLong("version")==prior.getLong("version"))
            }
        }
        true
    }.getOrDefault(false)
    fun envelope(owner:String,input:JSONObject,submission:String,receiptOnly:Boolean):JSONObject {require(owner.length==73 && OperationPlanSources.uuid(owner.substringBefore(':')) && OperationPlanSources.uuid(owner.substringAfter(':')) && OperationPlanSources.uuid(submission) && if(receiptOnly)original(input) else valid(input));return JSONObject().put("owner",owner).put("kind",if(receiptOnly)"operation-plan-receipt" else "operation-plan").put("input",copy(input)).put("submissionId",submission)}
    fun same(a:OperationPlanSources.Target,b:OperationPlanSources.Target)=a.projectId==b.projectId && a.contractId==b.contractId
    /** Compare the affected axis. A confirmed revision never invents a plan-version advance. */
    fun acknowledged(receipt:JSONObject,t:OperationPlanSources.Target):Long {
        val input=JSONObject();for(k in listOf("operation","projectId","target","values"))input.put(k,receipt.get(k));require(receipt(input,receipt.getString("submissionId"),receipt))
        val old=inputTarget(input);if(!same(old,t))return -1
        val r=receipt.getJSONObject("result")
        val held=t.operation==OperationPlanSources.CREATE || r.getString("planId")!=t.planId || r.getLong("planVersion")>t.planVersion ||
            t.revisionId!=null && (r.optString("revisionId")==t.revisionId && r.optLong("revisionVersion")>t.revisionVersion || r.optJSONObject("supersededRevision")?.optString("id")==t.revisionId)
        return if(held)t.version else -1
    }
    data class Evidence(val pending:Boolean=false,val acknowledgedVersion:Long=-1)
    private fun legacyConflicts(row:JSONObject,t:OperationPlanSources.Target):Boolean {
        val input=row.optJSONObject("input")?:return true;val command=(if(row.optString("kind")=="operation")input else input.optJSONObject("values"))?:return true
        val form=command.optJSONObject("input")?:return true
        return when(command.optString("action")) {
            OperationPlanSources.CREATE->!OperationPlanSources.rawUuid(form.optString("contract_id")) || form.optString("contract_id").lowercase()==t.contractId
            OperationPlanSources.REVISE,OperationPlanSources.STATUS->t.planId==null || !OperationPlanSources.rawUuid(form.optString("id")) || form.optString("id").lowercase()==t.planId
            else->true // A different revision can still belong to this plan.
        }
    }
    fun evidence(queue:JSONObject,t:OperationPlanSources.Target,exclude:String?=null,input:JSONObject?=null,independent:(JSONObject)->Boolean={false}):Evidence {
        require(!queue.has("rows") || queue.optJSONArray("rows")!=null);val rows=queue.optJSONArray("rows")?:JSONArray();require(rows.length()<=250 && (0 until rows.length()).map {rows.getJSONObject(it).getString("key")}.distinct().size==rows.length());var pending=false;var ack=-1L
        for(i in 0 until rows.length()) {
            val row=rows.getJSONObject(i);if(row.optString("key")==exclude)continue
            if(legacy(row)) {if(legacyConflicts(row,t))pending=true;continue}
            val command=row.optJSONObject("input");if(marked(row))require(plan(row) && original(requireNotNull(command)))
            if(command?.optString("projectId")!=t.projectId || !plan(row))continue
            if(!marked(row)) {pending=true;continue}
            val other=target(row)
            if(row.optString("state")=="done") {require(receipt(command,row.getString("key"),row.getJSONObject("receipt")));ack=maxOf(ack,acknowledged(row.getJSONObject("receipt"),t));continue}
            if(same(t,other) || input!=null && EditorRecovery.fingerprint(input)==EditorRecovery.fingerprint(command) || !independent(row))pending=true
        }
        return Evidence(pending,ack)
    }
    fun legacyEdits(owner:String,all:JSONObject):JSONObject {val out=JSONObject();for(key in all.keys().asSequence()) {val body=all.optJSONObject(key)?.optJSONObject("body");if(key.startsWith("$owner:cmd_op_plan_") || body?.optString("scope")==owner && legacyEdit(body.optString("kind")))out.put(key,all.get(key))};return out}
    fun legacyEditEvidence(owner:String,t:OperationPlanSources.Target,all:JSONObject):Evidence {
        val selected=legacyEdits(owner,all);if(selected.length()>250)return Evidence(true)
        for(key in selected.keys().asSequence()) {val conflict=runCatching {val o=OperationPlanLegacyEdits.original(owner,key,selected.getJSONObject(key));val row=JSONObject().put("kind","operation").put("input",JSONObject().put("action",o.kind.removePrefix("cmd_op_")).put("input",o.input));legacyConflicts(row,t)}.getOrDefault(true);if(conflict)return Evidence(true)}
        return Evidence()
    }
    fun merge(prior:JSONArray,incoming:JSONArray,allows:(JSONObject)->Boolean,bundled:Boolean):JSONArray {
        val old=(0 until prior.length()).map {prior.getJSONObject(it)}.associateBy {it.getString("key")};fun protected(r:JSONObject)=marked(r) || plan(r) || legacy(r)
        for(i in 0 until incoming.length()) {val row=incoming.getJSONObject(i);val previous=old[row.getString("key")];if(protected(row) || previous?.let(::protected)==true)require(previous!=null && EditorRecovery.fingerprint(previous)==EditorRecovery.fingerprint(row)) {"Plans use their retained original preparation and receipt controls."}}
        val merged=OperationHandoverCommands.merge(prior,incoming,allows,bundled);val ids=(0 until merged.length()).map {merged.getJSONObject(it).getString("key")}.toSet();for(row in old.values)if(protected(row) && (row.optString("state")!="done" || legacy(row)) && row.getString("key") !in ids)merged.put(row);require(merged.length()<=250);return merged
    }
}
