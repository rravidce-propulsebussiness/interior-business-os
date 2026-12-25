package com.propulse.businessos.hybrid

import java.math.BigInteger
import org.json.JSONArray
import org.json.JSONObject

/** Exact raw observations are retained; only the selected canonical material
 * action validates and normalizes its relevant business fields. */
internal object ProjectMaterialTransitionCommands {
    private val rawFields=setOf("action","decision_note","reference","delivery_date","delivery_window","order_amount","received_quantity")
    private fun fields(value:JSONObject)=value.keys().asSequence().toSet()
    fun marked(row:JSONObject)=row.has("projectMaterialTransition")
    fun transition(row:JSONObject)=row.optString("kind")=="site" && row.optJSONObject("input")?.optString("operation")=="material_transition"
    fun legacy(row:JSONObject)=row.optString("kind")=="site" && row.optJSONObject("input")?.optString("operation") in setOf("material_update","delivery","order_amount")
    fun legacyAllowed(row:JSONObject,bundled:Boolean)=!bundled || !legacy(row)
    fun genericAllowed(row:JSONObject,bundled:Boolean)=!marked(row) && !transition(row) && legacyAllowed(row,bundled)
    fun validateValues(values:JSONObject) {
        require(fields(values)==rawFields && values.opt("action") is String && (values.getString("action").isEmpty() || values.getString("action") in ProjectMaterialTransitionSources.actions))
        for(name in rawFields)require(values.opt(name) is String && values.getString(name).length<=if(name in setOf("decision_note","reference"))16000 else 128)
        require(rawFields.all {Charsets.UTF_8.newEncoder().canEncode(values.getString(it))}) {"The material form contains an incomplete Unicode character. Its earlier saved copy remains retained."}
    }
    fun trim(value:String)=ProjectStageFieldCommands.trim(value)
    fun decimal(raw:String,places:Int,zero:Boolean):String?=runCatching {
        require(places in setOf(2,3));val value=trim(raw);require(Regex("[0-9]+(?:\\.[0-9]{1,$places})?").matches(value))
        val parts=value.split('.');val scale=BigInteger.TEN.pow(places);val amount=BigInteger(parts[0])*scale+BigInteger(parts.getOrElse(1){""}.padEnd(places,'0'))
        require((if(zero)amount.signum()>=0 else amount.signum()>0) && amount<=BigInteger("100000000")*scale)
        val pair=amount.divideAndRemainder(scale);pair[0].toString()+"."+pair[1].toString().padStart(places,'0')
    }.getOrNull()
    private fun points(value:String)=value.codePointCount(0,value.length)
    fun derive(target:ProjectMaterialTransitionSources.Target,values:JSONObject):JSONObject {
        ProjectMaterialTransitionSources.target(target.json());validateValues(values)
        val action=values.getString("action");require(action in ProjectMaterialTransitionSources.actions && target.version<=ProjectMaterialTransitionSources.MAX_WRITE_VERSION &&
            rawFields.all {ProjectStageQcSources.unicode(values.getString(it))} && ProjectStageFieldCommands.jsonbSize(values)<=131072)
        val state=target.state
        when(action) {
            "approve","reject" -> {val note=trim(values.getString("decision_note"));require(state.status=="requested" && (note.isEmpty() || points(note) in 3..1000))}
            "place_outside_order" -> require(state.status=="approved" && !(state.marketplaceOrderId!=null && state.marketplaceStatus in setOf("requested","accepted")) &&
                points(trim(values.getString("reference"))) in 3..500 && ProjectMaterialTransitionSources.date(values.getString("delivery_date")) &&
                values.getString("delivery_window") in ProjectMaterialTransitionSources.windows && (trim(values.getString("order_amount")).isEmpty() || decimal(values.getString("order_amount"),2,true)!=null))
            "update_eta" -> require(state.status=="ordered" && ProjectMaterialTransitionSources.date(values.getString("delivery_date")) && values.getString("delivery_window") in ProjectMaterialTransitionSources.windows)
            "confirm_received" -> require(state.status=="ordered" && (trim(values.getString("received_quantity")).isEmpty() || decimal(values.getString("received_quantity"),3,false)!=null))
            "order_amount" -> require(state.status in setOf("ordered","received") && state.marketplaceOrderId==null && decimal(values.getString("order_amount"),2,true)!=null)
        }
        return JSONObject().put("operation","material_transition").put("projectId",target.projectId).put("target",target.publicJson()).put("values",JSONObject(values.toString()))
    }
    fun original(target:ProjectMaterialTransitionSources.Target,values:JSONObject):JSONObject {
        ProjectMaterialTransitionSources.target(target.json());validateValues(values)
        require(target.version<=ProjectMaterialTransitionSources.MAX_WRITE_VERSION && values.getString("action") in ProjectMaterialTransitionSources.actions &&
            rawFields.all {ProjectStageQcSources.unicode(values.getString(it))} && ProjectStageFieldCommands.jsonbSize(values)<=131072)
        return JSONObject().put("operation","material_transition").put("projectId",target.projectId).put("target",target.publicJson()).put("values",JSONObject(values.toString()))
    }
    fun original(input:JSONObject):Boolean=runCatching {
        require(fields(input)==setOf("operation","projectId","target","values"));original(target(input),input.getJSONObject("values"));true
    }.getOrDefault(false)
    fun expected(target:ProjectMaterialTransitionSources.Target,values:JSONObject):ProjectMaterialTransitionSources.State {
        original(target,values);val before=target.state
        return when(values.getString("action")) {
            "approve","reject" -> before.copy(status=if(values.getString("action")=="approve")"approved" else "rejected",source="undecided",reference="",
                decisionNote=trim(values.getString("decision_note")).ifEmpty {before.decisionNote})
            "place_outside_order" -> before.copy(status="ordered",source="outside",reference=trim(values.getString("reference")),deliveryDate=values.getString("delivery_date"),
                deliveryWindow=values.getString("delivery_window"),orderAmount=if(trim(values.getString("order_amount")).isEmpty())before.orderAmount else decimal(values.getString("order_amount"),2,true))
            "update_eta" -> before.copy(deliveryDate=values.getString("delivery_date"),deliveryWindow=values.getString("delivery_window"))
            "confirm_received" -> before.copy(status="received",receivedQuantity=if(trim(values.getString("received_quantity")).isEmpty())before.receivedQuantity else decimal(values.getString("received_quantity"),3,false))
            else -> before.copy(orderAmount=decimal(values.getString("order_amount"),2,true))
        }
    }
    fun target(input:JSONObject):ProjectMaterialTransitionSources.Target {
        require(input.optString("operation")=="material_transition")
        return ProjectMaterialTransitionSources.selected(input.getString("projectId"),input.getJSONObject("target"))
    }
    fun valid(input:JSONObject):Boolean=runCatching {
        require(fields(input)==setOf("operation","projectId","target","values"))
        EditorRecovery.fingerprint(derive(target(input),input.getJSONObject("values")))==EditorRecovery.fingerprint(input)
    }.getOrDefault(false)
    fun receipt(input:JSONObject,submission:String,result:JSONObject):Boolean=runCatching {
        require(original(input) && ProjectMaterialTransitionSources.uuid(submission));val target=target(input);val values=input.getJSONObject("values")
        fields(result)==setOf("ok","operation","projectId","materialId","submissionId","target","values","result") && result.opt("ok")==true &&
            result.optString("operation")=="material_transition" && result.optString("projectId")==target.projectId && result.optString("materialId")==target.id && result.optString("submissionId")==submission &&
            EditorRecovery.fingerprint(result.getJSONObject("target"))==EditorRecovery.fingerprint(target.publicJson()) &&
            EditorRecovery.fingerprint(result.getJSONObject("values"))==EditorRecovery.fingerprint(values) &&
            ProjectMaterialTransitionSources.state(result.getJSONObject("result"))==expected(target,values)
    }.getOrDefault(false)
    fun envelope(owner:String,input:JSONObject,submission:String,receiptOnly:Boolean):JSONObject {
        require(owner.length==73 && ProjectMaterialTransitionSources.uuid(owner.substringBefore(':')) && ProjectMaterialTransitionSources.uuid(owner.substringAfter(':')) && (if(receiptOnly)original(input) else valid(input)) && ProjectMaterialTransitionSources.uuid(submission))
        return JSONObject().put("owner",owner).put("kind",if(receiptOnly)"project-material-transition-receipt" else "project-material-transition")
            .put("input",JSONObject(input.toString())).put("submissionId",submission)
    }
    fun same(a:ProjectMaterialTransitionSources.Target,b:ProjectMaterialTransitionSources.Target)=a.projectId==b.projectId && a.materialId==b.materialId
    data class Evidence(val pending:Boolean=false,val acknowledgedVersion:Long=-1)
    fun evidence(queue:JSONObject,target:ProjectMaterialTransitionSources.Target,exclude:String?=null):Evidence {
        require(!queue.has("rows") || queue.optJSONArray("rows")!=null)
        val rows=queue.optJSONArray("rows")?:JSONArray();require(rows.length()<=250)
        require((0 until rows.length()).map {rows.getJSONObject(it).getString("key")}.distinct().size==rows.length())
        var pending=false;var acknowledged=-1L
        for(i in 0 until rows.length()) {
            val row=rows.getJSONObject(i);if(row.optString("key")==exclude)continue
            if(marked(row))require(transition(row) && original(row.getJSONObject("input")))
            if(row.optString("kind")!="site")continue
            val input=row.optJSONObject("input")?:continue;val phase=row.optString("state")
            if(transition(row) && !ProjectMaterialTransitionSources.uuid(input.optString("projectId"))) {if(phase!="done")pending=true;continue}
            if(input.optString("projectId")!=target.projectId)continue
            if(phase in setOf("sending","review"))pending=true
            if(!transition(row))continue
            val other=runCatching {target(input)}.getOrNull()
            if(other==null) {if(phase!="done")pending=true;continue}
            if(!same(target,other))continue
            if(phase!="done")pending=true
            else if(marked(row)) {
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
                require(before!=null && EditorRecovery.fingerprint(before)==EditorRecovery.fingerprint(row)) {"Material transitions use their dedicated original review and receipt controls."}
        }
        val merged=ProjectStageFieldCommands.merge(prior,incoming,allows,bundled)
        val ids=(0 until merged.length()).map {merged.getJSONObject(it).getString("key")}.toSet()
        for(row in old.values)if((marked(row) || transition(row) || bundled && legacy(row)) && row.optString("state")!="done" && row.getString("key") !in ids)merged.put(row)
        require(merged.length()<=250);return merged
    }
}
