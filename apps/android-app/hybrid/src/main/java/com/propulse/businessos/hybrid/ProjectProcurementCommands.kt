package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject

/** Raw preparation cannot imply delegation, settlement or a financial receipt.
 * Each authoritative outcome must match its own exact original command. */
internal object ProjectProcurementCommands {
    private val permissionFields=setOf("user_id","allowed")
    private val cashFields=setOf("supplier","amount","paid_date","reference","note")
    private fun fields(value:JSONObject)=value.keys().asSequence().toSet()
    fun marked(row:JSONObject)=row.has("projectProcurement")
    fun transition(row:JSONObject)=row.optString("kind")=="site" && row.optJSONObject("input")?.optString("operation") in ProjectProcurementSources.operations
    fun legacy(row:JSONObject)=row.optString("kind")=="site" && row.optJSONObject("input")?.optString("operation") in setOf("material_permission","cash")
    fun legacyAllowed(row:JSONObject,bundled:Boolean)=!bundled || !legacy(row)
    fun genericAllowed(row:JSONObject,bundled:Boolean)=!marked(row) && !transition(row) && legacyAllowed(row,bundled)
    fun validateValues(operation:String,values:JSONObject) {
        require(operation in ProjectProcurementSources.operations)
        val expected=if(operation==ProjectProcurementSources.PERMISSION)permissionFields else cashFields
        require(fields(values)==expected)
        for(name in expected)require(values.opt(name) is String && values.getString(name).length<=if(name in setOf("supplier","reference","note"))16000 else 128)
        require(expected.all {Charsets.UTF_8.newEncoder().canEncode(values.getString(it))}) {"The procurement form contains an incomplete Unicode character. Its earlier saved copy remains retained."}
    }
    private fun points(value:String)=value.codePointCount(0,value.length)
    fun derive(target:ProjectProcurementSources.Target,values:JSONObject):JSONObject {
        require(ProjectProcurementSources.target(target.json())==target);validateValues(target.operation,values)
        require(target.version<=ProjectProcurementSources.maxVersion(target.operation) && fields(values).all {ProjectStageQcSources.unicode(values.getString(it))} && ProjectStageFieldCommands.jsonbSize(values)<=131072)
        if(target.operation==ProjectProcurementSources.PERMISSION)require(ProjectProcurementSources.uuid(values.getString("user_id")) && values.getString("allowed") in setOf("true","false")) else {
            require(ProjectMaterialTransitionCommands.decimal(values.getString("amount"),2,false)!=null && ProjectMaterialTransitionSources.date(values.getString("paid_date")))
            require(points(ProjectMaterialTransitionCommands.trim(values.getString("supplier"))) in 2..200 && points(ProjectMaterialTransitionCommands.trim(values.getString("reference")))<=200 &&
                points(ProjectMaterialTransitionCommands.trim(values.getString("note"))) in 3..1500)
        }
        return JSONObject().put("operation",target.operation).put("projectId",target.projectId).put("target",target.publicJson()).put("values",JSONObject(values.toString()))
    }
    fun original(target:ProjectProcurementSources.Target,values:JSONObject):JSONObject {
        require(ProjectProcurementSources.target(target.json())==target);validateValues(target.operation,values)
        require(target.version<=ProjectProcurementSources.maxVersion(target.operation) && fields(values).all {ProjectStageQcSources.unicode(values.getString(it))} &&
            ProjectStageFieldCommands.jsonbSize(values)<=131072)
        if(target.operation==ProjectProcurementSources.PERMISSION)require(ProjectProcurementSources.uuid(values.getString("user_id")) && values.getString("allowed") in setOf("true","false"))
        return JSONObject().put("operation",target.operation).put("projectId",target.projectId).put("target",target.publicJson()).put("values",JSONObject(values.toString()))
    }
    fun original(input:JSONObject):Boolean=runCatching {
        require(fields(input)==setOf("operation","projectId","target","values"));original(target(input),input.getJSONObject("values"));true
    }.getOrDefault(false)
    fun target(input:JSONObject):ProjectProcurementSources.Target {
        val operation=input.getString("operation");val project=input.getString("projectId");val target=input.getJSONObject("target")
        return ProjectProcurementSources.selected(operation,project,if(operation==ProjectProcurementSources.PERMISSION)project else target.getString("materialId"),target)
    }
    fun valid(input:JSONObject)=runCatching {
        require(fields(input)==setOf("operation","projectId","target","values"));derive(target(input),input.getJSONObject("values"));true
    }.getOrDefault(false)
    fun expected(target:ProjectProcurementSources.Target,values:JSONObject):JSONObject {
        derive(target,values)
        return if(target.operation==ProjectProcurementSources.PERMISSION)JSONObject().put("userId",values.getString("user_id")).put("allowed",values.getString("allowed")=="true") else
            JSONObject().put("method","cash").put("amount",ProjectMaterialTransitionCommands.decimal(values.getString("amount"),2,false)).put("paidDate",values.getString("paid_date"))
                .put("supplier",ProjectMaterialTransitionCommands.trim(values.getString("supplier"))).put("reference",ProjectMaterialTransitionCommands.trim(values.getString("reference"))).put("note",ProjectMaterialTransitionCommands.trim(values.getString("note")))
    }
    fun receipt(input:JSONObject,submission:String,result:JSONObject):Boolean=runCatching {
        require(original(input) && ProjectProcurementSources.uuid(submission));val target=target(input)
        fields(result)==setOf("ok","operation","projectId","submissionId","target","values","result")+(if(target.operation==ProjectProcurementSources.CASH)setOf("materialId") else emptySet()) &&
            result.opt("ok")==true && result.optString("operation")==target.operation && result.optString("projectId")==target.projectId && result.optString("submissionId")==submission &&
            (target.operation!=ProjectProcurementSources.CASH || result.optString("materialId")==target.recordId) &&
            EditorRecovery.fingerprint(result.getJSONObject("target"))==EditorRecovery.fingerprint(target.publicJson()) &&
            EditorRecovery.fingerprint(result.getJSONObject("values"))==EditorRecovery.fingerprint(input.getJSONObject("values")) &&
            EditorRecovery.fingerprint(result.getJSONObject("result"))==EditorRecovery.fingerprint(expected(target,input.getJSONObject("values")))
    }.getOrDefault(false)
    fun envelope(owner:String,input:JSONObject,submission:String,receiptOnly:Boolean):JSONObject {
        require(owner.length==73 && ProjectProcurementSources.uuid(owner.substringBefore(':')) && ProjectProcurementSources.uuid(owner.substringAfter(':')) && (if(receiptOnly)original(input) else valid(input)) && ProjectProcurementSources.uuid(submission))
        return JSONObject().put("owner",owner).put("kind",if(receiptOnly)"project-procurement-receipt" else "project-procurement").put("input",JSONObject(input.toString())).put("submissionId",submission)
    }
    fun same(a:ProjectProcurementSources.Target,b:ProjectProcurementSources.Target)=a.projectId==b.projectId && a.id==b.id
    data class Evidence(val pending:Boolean=false,val acknowledgedVersion:Long=-1)
    fun evidence(queue:JSONObject,target:ProjectProcurementSources.Target,exclude:String?=null):Evidence {
        require(!queue.has("rows") || queue.optJSONArray("rows")!=null);val rows=queue.optJSONArray("rows")?:JSONArray();require(rows.length()<=250)
        require((0 until rows.length()).map {rows.getJSONObject(it).getString("key")}.distinct().size==rows.length())
        var pending=false;var acknowledged=-1L
        for(i in 0 until rows.length()) {
            val row=rows.getJSONObject(i);if(row.optString("key")==exclude)continue
            if(marked(row))require(transition(row) && original(row.getJSONObject("input")))
            if(row.optString("kind")!="site")continue
            val input=row.optJSONObject("input")?:continue;val phase=row.optString("state")
            if(transition(row) && !ProjectProcurementSources.uuid(input.optString("projectId"))) {if(phase!="done")pending=true;continue}
            if(input.optString("projectId")!=target.projectId)continue
            if(phase in setOf("sending","review"))pending=true
            if(!transition(row))continue
            val other=runCatching {target(input)}.getOrNull()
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
            if(marked(row) || transition(row) || bundled && legacy(row) || before?.let {marked(it) || transition(it) || bundled && legacy(it)}==true)
                require(before!=null && EditorRecovery.fingerprint(before)==EditorRecovery.fingerprint(row)) {"Procurement commands use their dedicated original review and receipt controls."}
        }
        val merged=CompanySettingsCommands.merge(prior,incoming,allows,bundled);val ids=(0 until merged.length()).map {merged.getJSONObject(it).getString("key")}.toSet()
        for(row in old.values)if((marked(row) || transition(row) || bundled && legacy(row)) && row.optString("state")!="done" && row.getString("key") !in ids)merged.put(row)
        require(merged.length()<=250);return merged
    }
}
