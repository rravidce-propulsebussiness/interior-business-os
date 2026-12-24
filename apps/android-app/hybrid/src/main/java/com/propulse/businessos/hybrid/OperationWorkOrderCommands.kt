package com.propulse.businessos.hybrid

import java.math.BigDecimal
import org.json.JSONArray
import org.json.JSONObject

/** Originals retain raw fields. Only an exact canonical receipt acknowledges them. */
internal object OperationWorkOrderCommands {
    private fun fields(value:JSONObject)=OperationWorkOrderSources.fields(value)
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    fun marked(row:JSONObject)=row.has("operationWorkOrder")
    private fun recognizable(input:JSONObject?)=input?.let {it.optString("operation") in OperationWorkOrderSources.operations || it.optString("action") in OperationWorkOrderSources.operations}==true
    fun request(row:JSONObject)=row.optString("kind") in setOf("site","operation") && recognizable(row.optJSONObject("input"))
    fun legacy(row:JSONObject)=row.optString("kind")=="record" && row.optJSONObject("input")?.let {it.optString("section") in setOf("operations","operation_create") && recognizable(it.optJSONObject("values"))}==true
    fun genericAllowed(row:JSONObject,bundled:Boolean)=!marked(row) && !request(row) && (!bundled || !legacy(row))
    fun formFields(operation:String):List<String> = when(operation) {
        "work_order_create"->listOf("plan_id","vendor_id","area_id","title","scope","unit","quantity","agreed_amount","planned_start","planned_end","notes")
        "work_order_issue"->emptyList()
        "work_order_progress"->listOf("completed_percentage","accepted_percentage")
        "work_order_measure"->listOf("quantity","area_id","measurement_date","note")
        "work_order_cancel","measurement_verify","measurement_reject","measurement_certify"->listOf("reason")
        else->error("Unknown work order action")
    }
    fun validateValues(operation:String,value:JSONObject) {
        val keys=formFields(operation);require(fields(value)==keys.toSet())
        for(key in keys){val text=value.opt(key);require(text is String && text.length<=(if(key in setOf("title","scope","unit","notes","note","reason"))32768 else 128))}
        require(JsonUtf8.bytes(value).size<=131072)
    }
    private fun count(text:String)=text.trim(' ').let {it.codePointCount(0,it.length)}
    fun canonical(target:OperationWorkOrderSources.Target,values:JSONObject):JSONObject {
        validateValues(target.operation,values);require(target.version<=2147483646L)
        val output=JSONObject()
        for(key in formFields(target.operation)){
            val value=values.getString(key);require(ProjectStageQcSources.unicode(value))
            if(value.isEmpty())continue
            if(key in setOf("plan_id","vendor_id","area_id")){require(OperationWorkOrderSources.rawUuid(value));output.put(key,value.lowercase())}
            else if(key in setOf("planned_start","planned_end","measurement_date")){require(OperationPlanCommands.date(value));output.put(key,value)}
            else {require(value.codePointCount(0,value.length)<=10000);output.put(key,value)}
        }
        for(key in listOf("title","scope","unit","note","reason"))if(output.has(key))require(OperationSnagCommands.trimJs(output.getString(key)).isNotEmpty())
        if(target.targetId!=null)output.put("id",target.targetId).put("version",target.version)
        fun dec(key:String)=OperationWorkOrderSources.decimal(output.getString(key))?:error("Incomplete decimal")
        when(target.operation){
            "work_order_create"->{require(output.has("plan_id")&&output.has("vendor_id")&&OperationSnagCommands.trimJs(output.optString("title")).isNotEmpty()&&OperationSnagCommands.trimJs(output.optString("unit")).isNotEmpty()&&count(output.optString("scope")) in 3..10000&&dec("quantity")>BigDecimal.ZERO&&dec("agreed_amount")>=BigDecimal.ZERO);if(output.has("planned_start")&&output.has("planned_end"))require(output.getString("planned_end")>=output.getString("planned_start"))}
            "work_order_progress"->{val done=dec("completed_percentage");val accepted=dec("accepted_percentage");require(done>=BigDecimal.ZERO&&done<=BigDecimal(100)&&accepted>=BigDecimal.ZERO&&accepted<=done)}
            "work_order_measure"->require(dec("quantity")>BigDecimal.ZERO&&count(output.optString("note")) in 3..3000)
            "work_order_cancel","measurement_verify","measurement_reject","measurement_certify"->require(count(output.optString("reason"))>=3)
        }
        require(output.toString().toByteArray(Charsets.UTF_8).size+maxOf(0,output.length()*2-1)<=30000)
        return output
    }
    fun derive(target:OperationWorkOrderSources.Target,values:JSONObject):JSONObject {OperationWorkOrderSources.target(target.json());canonical(target,values);return JSONObject().put("operation",target.operation).put("projectId",target.projectId).put("target",target.publicJson()).put("values",copy(values)).also {require(it.toString().toByteArray(Charsets.UTF_8).size<=131072)}}
    fun target(row:JSONObject):OperationWorkOrderSources.Target {val input=row.getJSONObject("input");val marker=row.getJSONObject("operationWorkOrder");val target=OperationWorkOrderSources.selected(input.getString("operation"),input.getString("projectId"),marker.getString("recordId"),input.getJSONObject("target"));require(marker.getString("sourceId")==target.id);return target}
    fun valid(input:JSONObject)=runCatching {require(fields(input)==setOf("operation","projectId","target","values"));val raw=OperationWorkOrderSources.publicTarget(input.getJSONObject("target"));derive(OperationWorkOrderSources.selected(input.getString("operation"),input.getString("projectId"),if(raw.isNull("targetId"))input.getString("projectId") else raw.getString("targetId"),raw),input.getJSONObject("values"));true}.getOrDefault(false)
    fun validateSubmission(target:OperationWorkOrderSources.Target,values:JSONObject,source:JSONObject,choices:JSONObject){derive(target,values);val reviewed=OperationWorkOrderSources.source(source);val options=OperationWorkOrderSources.choices(choices,target.projectId);require(EditorRecovery.fingerprint(reviewed.getJSONObject("target"))==EditorRecovery.fingerprint(target.publicJson()));val actions=reviewed.getJSONArray("actions");require((0 until actions.length()).any {actions.getString(it)==target.operation});val input=canonical(target,values)
        fun find(group:String,id:String)=options.getJSONArray(group).let {a->(0 until a.length()).map {a.getJSONObject(it)}.singleOrNull {it.getString("id")==id}}
        if(target.operation==OperationWorkOrderSources.CREATE){val plan=requireNotNull(find("plans",input.getString("plan_id")));require(find("vendors",input.getString("vendor_id"))!=null);require(requireNotNull(OperationWorkOrderSources.decimal(input.getString("agreed_amount"))).stripTrailingZeros().scale()<=plan.getInt("precision"))}
        if(input.has("area_id"))require(find("areas",input.getString("area_id"))!=null)
    }
    fun receipt(input:JSONObject,submission:String,result:JSONObject,source:JSONObject?=null,owner:String?=null):Boolean=runCatching {
        require(valid(input)&&OperationWorkOrderSources.uuid(submission)&&fields(result)==setOf("ok","operation","projectId","target","values","submissionId","result")&&result.opt("ok")==true&&result.optString("submissionId")==submission)
        require(listOf("operation","projectId","target","values").all {EditorRecovery.fingerprint(input.get(it))==EditorRecovery.fingerprint(result.get(it))})
        val saved=result.getJSONObject("result");require(fields(saved)==setOf("id","entity","version","status","record","workOrder"));val row=OperationWorkOrderSources.record(saved.getJSONObject("record"),saved.getString("entity"));val parent=OperationWorkOrderSources.record(saved.getJSONObject("workOrder"),"subcontractor_work_orders")
        require(OperationWorkOrderSources.version(saved.opt("version")) && saved.getString("id")==row.getString("id")&&saved.getString("status")==row.getString("status")&&saved.getLong("version")==row.getLong("version")&&row.getString("organization_id")==parent.getString("organization_id")&&row.getString("project_id")==input.getString("projectId")&&parent.getString("project_id")==input.getString("projectId"))
        val operation=input.getString("operation");val raw=input.getJSONObject("target");val target=OperationWorkOrderSources.selected(operation,input.getString("projectId"),if(raw.isNull("targetId"))input.getString("projectId") else raw.getString("targetId"),raw);val value=canonical(target,input.getJSONObject("values"));val measure=operation=="work_order_measure";val create=operation=="work_order_create"
        require(row.getLong("version")==if(measure||create)1L else target.version+1)
        if(!measure&&!create)require(row.getString("id")==target.targetId)
        val expected=when(operation){"work_order_create"->"draft";"work_order_issue"->"issued";"work_order_cancel"->"cancelled";"work_order_measure"->"measured";"measurement_verify"->"verified";"measurement_reject"->"rejected";"measurement_certify"->"certified";else->if(BigDecimal(value.getString("completed_percentage")).compareTo(BigDecimal(100))==0&&BigDecimal(value.getString("accepted_percentage")).compareTo(BigDecimal(100))==0)"completed" else if(BigDecimal(value.getString("completed_percentage"))>BigDecimal.ZERO)"partially_completed" else "in_progress"}
        require(row.getString("status")==expected)
        if(saved.getString("entity")=="work_measurements")require(row.getString("work_order_id")==parent.getString("id")) else require(EditorRecovery.fingerprint(row)==EditorRecovery.fingerprint(parent))
        if(create){require(saved.getString("entity")=="subcontractor_work_orders");for(key in listOf("plan_id","vendor_id","title","scope","unit"))require(row.getString(key)==value.getString(key));for(key in listOf("area_id","planned_start","planned_end"))require(row.opt(key)==(value.opt(key)?:JSONObject.NULL));require(BigDecimal(row.getString("quantity")).compareTo(BigDecimal(value.getString("quantity")))==0&&row.getString("notes")==value.optString("notes")&&row.getString("completed_percentage")=="0"&&row.getString("accepted_percentage")=="0"&&row.isNull("document_snapshot")&&row.isNull("actual_start")&&row.isNull("actual_end"))}
        if(measure){require(saved.getString("entity")=="work_measurements"&&parent.getString("id")==target.targetId&&parent.getLong("version")==target.version+1&&row.getString("note")==value.getString("note")&&row.getString("unit")==parent.getString("unit")&&row.opt("area_id")== (value.opt("area_id")?:JSONObject.NULL)&&BigDecimal(row.getString("quantity")).compareTo(BigDecimal(value.getString("quantity")))==0&&row.getString("decision_reason")==""&&row.isNull("certified_by")&&row.isNull("certified_at"));if(value.has("measurement_date"))require(row.getString("measurement_date")==value.getString("measurement_date"))}
        if(operation.startsWith("measurement_")){require(saved.getString("entity")=="work_measurements"&&row.getString("decision_reason")==value.getString("reason"));require(if(operation=="measurement_certify")!row.isNull("certified_by")&&!row.isNull("certified_at") else row.isNull("certified_by")&&row.isNull("certified_at"))}
        if(operation=="work_order_progress")for(key in listOf("completed_percentage","accepted_percentage"))require(BigDecimal(row.getString(key)).compareTo(BigDecimal(value.getString(key)))==0)
        if(owner!=null){require(row.getString("organization_id")==owner.substringAfter(':'));if(create||measure)require(row.optString("created_by")==owner.substringBefore(':'));if(operation=="measurement_certify")require(row.optString("certified_by")==owner.substringBefore(':'))}
        if(operation=="work_order_issue")require(!row.isNull("document_snapshot"))
        if(source!=null){val reviewed=OperationWorkOrderSources.source(source);require(EditorRecovery.fingerprint(reviewed.getJSONObject("target"))==EditorRecovery.fingerprint(raw));val before=reviewed.optJSONObject("workOrder");val original=reviewed.optJSONObject("record");if(original!=null)require(original.getString("organization_id")==row.getString("organization_id"));fun without(v:JSONObject,keys:List<String>)=copy(v).also {for(key in keys)it.remove(key)}
            if(before!=null){if(measure)require(EditorRecovery.fingerprint(without(parent,listOf("version","updated_at")))==EditorRecovery.fingerprint(without(before,listOf("version","updated_at"))))
                else if(operation.startsWith("measurement_")){require(EditorRecovery.fingerprint(parent)==EditorRecovery.fingerprint(before));val changed=listOf("version","status","decision_reason","certified_by","certified_at","updated_at");require(original!=null&&EditorRecovery.fingerprint(without(row,changed))==EditorRecovery.fingerprint(without(original,changed)))}
                else{val changed=listOf("version","status","updated_at")+when(operation){"work_order_issue"->listOf("document_snapshot");"work_order_progress"->listOf("completed_percentage","accepted_percentage","actual_start","actual_end");else->emptyList()};require(EditorRecovery.fingerprint(without(parent,changed))==EditorRecovery.fingerprint(without(before,changed)))}
            }
        }
        true
    }.getOrDefault(false)
    fun envelope(owner:String,input:JSONObject,submission:String,receiptOnly:Boolean):JSONObject {require(owner.length==73&&OperationWorkOrderSources.uuid(owner.substringBefore(':'))&&OperationWorkOrderSources.uuid(owner.substringAfter(':'))&&valid(input)&&OperationWorkOrderSources.uuid(submission));return JSONObject().put("owner",owner).put("kind",if(receiptOnly)"operation-work-order-receipt" else "operation-work-order").put("input",copy(input)).put("submissionId",submission)}
    fun same(a:OperationWorkOrderSources.Target,b:OperationWorkOrderSources.Target)=a.projectId==b.projectId&&(if(a.targetId==null||b.targetId==null)a.targetId==null&&b.targetId==null&&a.recordId==b.recordId else a.targetId==b.targetId)
    data class Evidence(val pending:Boolean=false,val acknowledgedVersion:Long=-1)
    fun evidence(queue:JSONObject,target:OperationWorkOrderSources.Target,exclude:String?=null,input:JSONObject?=null,independent:(JSONObject)->Boolean={false}):Evidence{
        require(!queue.has("rows")||queue.optJSONArray("rows")!=null);val rows=queue.optJSONArray("rows")?:JSONArray();require(rows.length()<=250);require((0 until rows.length()).map {rows.getJSONObject(it).getString("key")}.distinct().size==rows.length());var pending=false;var acknowledged=-1L
        for(i in 0 until rows.length()){val row=rows.getJSONObject(i);if(row.optString("key")==exclude)continue;val phase=row.optString("state");val command=row.optJSONObject("input");if(legacy(row)){if(phase!="done")pending=true;continue};if(marked(row))require(request(row)&&valid(requireNotNull(command)));if(command?.optString("projectId")!=target.projectId)continue;if(!request(row)){if(row.optString("kind")=="site"&&phase in setOf("sending","review"))pending=true;continue};if(!marked(row)){if(phase!="done")pending=true;continue};val other=target(row);if(phase=="done"){require(receipt(command,row.getString("key"),row.getJSONObject("receipt")));if(same(target,other)&&target.context==other.context)acknowledged=maxOf(acknowledged,other.version);continue};val duplicate=input!=null&&EditorRecovery.fingerprint(input)==EditorRecovery.fingerprint(command);if(same(target,other)||duplicate||!independent(row))pending=true}
        return Evidence(pending,acknowledged)
    }
    fun merge(prior:JSONArray,incoming:JSONArray,allows:(JSONObject)->Boolean,bundled:Boolean):JSONArray {
        val old=(0 until prior.length()).map {prior.getJSONObject(it)}.associateBy {it.getString("key")}
        fun protectedRow(row:JSONObject)=marked(row) || request(row) || bundled && legacy(row)
        for(i in 0 until incoming.length()) {
            val row=incoming.getJSONObject(i)
            val previous=old[row.getString("key")]
            if(protectedRow(row) || previous?.let(::protectedRow)==true)
                require(previous!=null && EditorRecovery.fingerprint(previous)==EditorRecovery.fingerprint(row)) {
                    "Work orders use their retained original preparation and receipt controls."
                }
        }
        val merged=ProjectProcurementCommands.merge(prior,incoming,allows,bundled)
        val ids=(0 until merged.length()).map {merged.getJSONObject(it).getString("key")}.toSet()
        for(row in old.values)
            if(protectedRow(row) && (row.optString("state")!="done" || legacy(row)) && row.getString("key") !in ids)
                merged.put(row)
        require(merged.length()<=250)
        return merged
    }
}
