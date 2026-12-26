package com.propulse.businessos.hybrid

import java.math.BigDecimal
import org.json.JSONArray
import org.json.JSONObject

/** Original request commands change demand only. A request receipt never proves
 * an inventory movement, payment, or the result of another request identity. */
internal object OperationRequestCommands {
    private fun fields(value:JSONObject)=OperationRequestSources.fields(value)
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    fun marked(row:JSONObject)=row.has("operationRequest")
    fun request(row:JSONObject)=row.optString("kind")=="site" && row.optJSONObject("input")?.let {it.optString("operation") in OperationRequestSources.operations || it.optString("action") in OperationRequestSources.operations}==true
    fun legacy(row:JSONObject)=OperationCreation.supported(row) && row.optJSONObject("input")?.optJSONObject("values")?.optString("action")==OperationRequestSources.CREATE
    fun genericAllowed(row:JSONObject,bundled:Boolean)=!marked(row) && !request(row) && (!bundled || !legacy(row))
    private fun raw(value:JSONObject,key:String,max:Int) {
        val text=value.opt(key);require(text is String && text.length<=max && Charsets.UTF_8.newEncoder().canEncode(text)) {"The request text exceeds the phone limit or has an incomplete Unicode character. Earlier text remains saved."}
    }
    private fun items(value:JSONObject):List<JSONObject> {
        val all=value.getJSONArray("items");require(all.length()<=100);return (0 until all.length()).map {all.getJSONObject(it)}
    }
    fun validateValues(operation:String,value:JSONObject) {
        when(operation) {
            OperationRequestSources.CREATE -> {
                require(fields(value)==setOf("source_location_id","destination_location_id","reason","items"))
                raw(value,"source_location_id",128);raw(value,"destination_location_id",128);raw(value,"reason",16000)
                for(item in items(value)) {require(fields(item)==setOf("variant_id","unit","quantity"));for(key in listOf("variant_id","unit","quantity"))raw(item,key,128)}
            }
            OperationRequestSources.APPROVE -> {
                require(fields(value)==setOf("items"));for(item in items(value)) {require(fields(item)==setOf("id","approved_quantity"));raw(item,"id",128);raw(item,"approved_quantity",128)}
            }
            OperationRequestSources.REJECT,OperationRequestSources.CANCEL -> {require(fields(value)==setOf("reason"));raw(value,"reason",16000)}
            OperationRequestSources.SUBMIT -> require(value.length()==0)
            else -> error("Unknown request action")
        }
    }
    private fun count(value:String)=value.trim(' ').let {it.codePointCount(0,it.length)}
    private fun static(operation:String,values:JSONObject) {
        validateValues(operation,values)
        if(values.has("reason")) {
            val reason=values.getString("reason");require(ProjectStageQcSources.unicode(reason) && reason.codePointCount(0,reason.length)<=10000 && count(reason)>=3 && (operation!=OperationRequestSources.CREATE || count(reason)<=3000))
        }
        if(operation==OperationRequestSources.CREATE) {
            require(OperationRequestSources.rawUuid(values.getString("source_location_id")) && OperationRequestSources.rawUuid(values.getString("destination_location_id")) &&
                !values.getString("source_location_id").equals(values.getString("destination_location_id"),true))
            val rows=items(values);require(rows.isNotEmpty() && rows.map {it.getString("variant_id").lowercase()+":"+it.getString("unit")}.distinct().size==rows.size)
            for(item in rows)require(OperationRequestSources.rawUuid(item.getString("variant_id")) && ProjectStageQcSources.unicode(item.getString("unit")) && count(item.getString("unit")) in 1..40 &&
                OperationRequestSources.decimal(item.getString("quantity"))?.let {it>BigDecimal.ZERO}==true)
        }
        if(operation==OperationRequestSources.APPROVE) {
            val rows=items(values);require(rows.isNotEmpty() && rows.map {it.getString("id").lowercase()}.distinct().size==rows.size)
            require(rows.all {OperationRequestSources.rawUuid(it.getString("id")) && OperationRequestSources.decimal(it.getString("approved_quantity"))?.let {n->n>=BigDecimal.ZERO}==true})
            require(rows.any {requireNotNull(OperationRequestSources.decimal(it.getString("approved_quantity")))>BigDecimal.ZERO})
        }
    }
    fun derive(target:OperationRequestSources.Target,values:JSONObject):JSONObject {
        OperationRequestSources.target(target.json());require(target.version<=OperationRequestSources.MAX_VERSION);static(target.operation,values)
        return JSONObject().put("operation",target.operation).put("projectId",target.projectId).put("target",target.publicJson()).put("values",copy(values)).also {
            require(it.toString().toByteArray(Charsets.UTF_8).size<=131072)
        }
    }
    fun target(row:JSONObject):OperationRequestSources.Target {
        val input=row.getJSONObject("input");val marker=row.getJSONObject("operationRequest");val record=marker.getString("recordId")
        val target=OperationRequestSources.selected(input.getString("operation"),input.getString("projectId"),record,input.getJSONObject("target"))
        require(marker.getString("sourceId")==target.id);return target
    }
    fun valid(input:JSONObject):Boolean=runCatching {
        require(fields(input)==setOf("operation","projectId","target","values") && OperationRequestSources.uuid(input.optString("projectId")))
        val raw=input.getJSONObject("target");OperationRequestSources.publicTarget(raw)
        // The local preparation UUID is not part of the server command. It is
        // proved separately by the native row marker and encrypted source.
        val record=if(raw.isNull("requestId"))input.getString("projectId") else raw.getString("requestId")
        derive(OperationRequestSources.selected(input.getString("operation"),input.getString("projectId"),record,raw),input.getJSONObject("values"));true
    }.getOrDefault(false)
    fun validateSubmission(target:OperationRequestSources.Target,values:JSONObject,source:JSONObject,choices:JSONObject) {
        derive(target,values);val original=OperationRequestSources.source(source);val current=OperationRequestSources.choices(choices,target.projectId)
        require(EditorRecovery.fingerprint(original.getJSONObject("target"))==EditorRecovery.fingerprint(target.publicJson()))
        val actions=original.getJSONArray("actions");require((0 until actions.length()).any {actions.getString(it)==target.operation})
        if(target.operation==OperationRequestSources.CREATE) {
            fun has(group:String,id:String)=current.getJSONArray(group).let {a->(0 until a.length()).any {a.getJSONObject(it).getString("id").equals(id,true)}}
            require(has("stores",values.getString("source_location_id")) && has("sites",values.getString("destination_location_id")))
            val materials=current.getJSONArray("materials")
            require(items(values).all {item->(0 until materials.length()).any {i->val m=materials.getJSONObject(i);m.getString("id").equals(item.getString("variant_id"),true) && m.getString("unit")==item.getString("unit")}})
        }
        if(target.operation==OperationRequestSources.APPROVE) {
            val requested=original.getJSONArray("items");val known=(0 until requested.length()).map {requested.getJSONObject(it)}
            require(items(values).size==known.size)
            for(item in items(values)) {
                val sourceItem=known.single {it.getString("id").equals(item.getString("id"),true)}
                val amount=requireNotNull(OperationRequestSources.decimal(item.getString("approved_quantity")))
                val minimum=if(sourceItem.isNull("approvedQuantity"))BigDecimal.ZERO else requireNotNull(OperationRequestSources.decimal(sourceItem.getString("approvedQuantity")))
                require(amount>=minimum && amount<=requireNotNull(OperationRequestSources.decimal(sourceItem.getString("quantity"))))
            }
        }
    }
    fun receipt(input:JSONObject,submission:String,result:JSONObject):Boolean=runCatching {
        require(valid(input) && OperationRequestSources.uuid(submission) && fields(result)==setOf("ok","operation","projectId","target","values","submissionId","result") && result.opt("ok")==true)
        require(result.optString("submissionId")==submission && listOf("operation","projectId","target","values").all {EditorRecovery.fingerprint(input.get(it))==EditorRecovery.fingerprint(result.get(it))})
        val saved=result.getJSONObject("result");require(fields(saved)==setOf("id","entity","version","status") && OperationRequestSources.uuid(saved.optString("id")) && saved.optString("entity")=="material_issue_requests" && OperationRequestSources.version(saved.opt("version")))
        val target=input.getJSONObject("target");val operation=input.getString("operation")
        if(operation==OperationRequestSources.CREATE)saved.getLong("version")==1L && saved.optString("status")=="draft"
        else saved.getString("id")==target.getString("requestId") && saved.getLong("version")==target.getLong("version")+1 && when(operation) {
            OperationRequestSources.SUBMIT -> saved.optString("status")=="submitted"
            OperationRequestSources.REJECT -> saved.optString("status")=="rejected"
            OperationRequestSources.CANCEL -> saved.optString("status")=="cancelled"
            else -> saved.optString("status") in setOf("approved","partially_issued")
        }
    }.getOrDefault(false)
    fun envelope(owner:String,input:JSONObject,submission:String,receiptOnly:Boolean):JSONObject {
        require(owner.length==73 && OperationRequestSources.uuid(owner.substringBefore(':')) && OperationRequestSources.uuid(owner.substringAfter(':')) && valid(input) && OperationRequestSources.uuid(submission))
        return JSONObject().put("owner",owner).put("kind",if(receiptOnly)"operation-request-receipt" else "operation-request").put("input",copy(input)).put("submissionId",submission)
    }
    fun same(a:OperationRequestSources.Target,b:OperationRequestSources.Target)=a.projectId==b.projectId &&
        if(a.requestId==null || b.requestId==null)a.requestId==null && b.requestId==null && a.recordId==b.recordId else a.requestId==b.requestId
    data class Evidence(val pending:Boolean=false,val acknowledgedVersion:Long=-1)
    fun evidence(queue:JSONObject,target:OperationRequestSources.Target,exclude:String?=null,input:JSONObject?=null,independent:(JSONObject)->Boolean={false}):Evidence {
        require(!queue.has("rows") || queue.optJSONArray("rows")!=null);val rows=queue.optJSONArray("rows")?:JSONArray();require(rows.length()<=250)
        require((0 until rows.length()).map {rows.getJSONObject(it).getString("key")}.distinct().size==rows.length());var pending=false;var acknowledged=-1L
        for(i in 0 until rows.length()) {
            val row=rows.getJSONObject(i);if(row.optString("key")==exclude)continue
            val phase=row.optString("state");val command=row.optJSONObject("input")
            if(legacy(row)) {if((phase!="done" || !OperationRequestLegacyOriginals.proven(row)) && (command?.optString("projectId").isNullOrBlank() || command?.optString("projectId")==target.projectId))pending=true;continue}
            if(marked(row))require(request(row) && valid(requireNotNull(command)))
            if(command?.optString("projectId")!=target.projectId)continue
            if(!request(row)) {if(row.optString("kind")=="site" && phase in setOf("sending","review"))pending=true;continue}
            if(!marked(row)) {if(phase!="done")pending=true;continue}
            val other=target(row)
            if(phase=="done") {
                require(receipt(command,row.getString("key"),row.getJSONObject("receipt")))
                if(same(target,other) && target.context==other.context)acknowledged=maxOf(acknowledged,other.version)
                continue
            }
            val duplicate=input!=null && EditorRecovery.fingerprint(input)==EditorRecovery.fingerprint(command)
            val unknownCreation=target.requestId!=null && other.requestId==null && phase in setOf("sending","review")
            if(same(target,other) || duplicate || unknownCreation || !independent(row))pending=true
        }
        return Evidence(pending,acknowledged)
    }
    fun merge(prior:JSONArray,incoming:JSONArray,allows:(JSONObject)->Boolean,bundled:Boolean):JSONArray {
        val old=(0 until prior.length()).map {prior.getJSONObject(it)}.associateBy {it.getString("key")}
        fun protected(row:JSONObject)=marked(row) || request(row) || bundled && legacy(row)
        for(i in 0 until incoming.length()) {
            val row=incoming.getJSONObject(i);val previous=old[row.getString("key")]
            if(protected(row) || previous?.let(::protected)==true)require(previous!=null && EditorRecovery.fingerprint(previous)==EditorRecovery.fingerprint(row)) {"Material requests use their retained original preparation and receipt controls."}
        }
        val merged=ProjectProcurementCommands.merge(prior,incoming,allows,bundled);val ids=(0 until merged.length()).map {merged.getJSONObject(it).getString("key")}.toSet()
        // A legacy creation has no separate retained source/receipt archive.
        // Its queue row remains the only original even after an old "done".
        for(row in old.values)if(protected(row) && (row.optString("state")!="done" || legacy(row)) && row.getString("key") !in ids)merged.put(row)
        require(merged.length()<=250);return merged
    }
}
