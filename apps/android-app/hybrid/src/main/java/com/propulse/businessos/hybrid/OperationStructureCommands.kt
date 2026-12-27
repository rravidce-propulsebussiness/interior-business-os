package com.propulse.businessos.hybrid

import java.math.BigInteger
import org.json.JSONArray
import org.json.JSONObject

/** Raw command retention and the existing canonical input boundary. Source
 * eligibility, effective kept fields and dispatch remain independent checks. */
internal object OperationStructureCommands {
    private val work=linkedSetOf("project_id","plan_id","area_id","scope_id","name","source_type","source_id","scope_state","weight","notes")
    private val milestone=linkedSetOf("project_id","plan_id","name","description","sequence","owner_id","planned_start","planned_end","notes")
    private val task=linkedSetOf("project_id","plan_id","area_id","work_package_id","milestone_id","title","description","assigned_to","priority","weight","planned_start","planned_end","notes")
    private val long=setOf("name","title","description","notes")
    private val refs=setOf("project_id","plan_id","area_id","scope_id","source_id","owner_id","work_package_id","milestone_id","assigned_to","predecessor_id")
    val sourceTypes=setOf("manual","quotation","change_order")
    val scopeStates=setOf("not_estimated","estimated","procurement_required","procurement_ready","in_execution","completed","removed_pending_confirmation","no_longer_required")
    val priorities=setOf("low","normal","high","urgent")
    private val jsWhitespace="\u0009\u000a\u000b\u000c\u000d\u0020\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"
    private val decimalNumber=Regex("[+-]?(?:[0-9]+(?:\\.[0-9]*)?|\\.[0-9]+)(?:[eE][+-]?[0-9]+)?")
    private val weight=Regex("(?:0|[1-9][0-9]{0,17})(?:\\.[0-9]{1,6})?")
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    fun fields(operation:String):Set<String> =when(operation) {
        OperationStructureSources.WORK->work;OperationStructureSources.MILESTONE->milestone;OperationStructureSources.TASK->task
        OperationStructureSources.ADD,OperationStructureSources.REMOVE->setOf("predecessor_id");else->error("Unknown structure action")
    }
    fun validateValues(operation:String,value:JSONObject) {
        val names=fields(operation);require(OperationStructureSources.fields(value)==names)
        for(key in names) {
            val raw=value.opt(key);require(raw is String && raw.length<=if(key in long)16000 else 128)
            require(Charsets.UTF_8.newEncoder().canEncode(raw)) {"This raw text cannot be stored in UTF-8. The earlier original remains retained."}
        }
    }
    fun original(input:JSONObject):Boolean=runCatching {originalTarget(input);true}.getOrDefault(false)
    fun originalTarget(input:JSONObject):OperationStructureSources.Target {
        require(OperationStructureSources.fields(input)==setOf("operation","projectId","target","values"))
        val target=OperationStructureSources.target(input.getString("operation"),input.getString("projectId"),input.getJSONObject("target"))
        validateValues(target.operation,input.getJSONObject("values"))
        require(OperationPlanSnapshots.compactBytes(input)<=OperationStructureSources.MAX_ORIGINAL_BYTES)
        return target
    }
    fun original(target:OperationStructureSources.Target,value:JSONObject):JSONObject {
        val result=JSONObject().put("operation",target.operation).put("projectId",target.projectId).put("target",target.json()).put("values",copy(value))
        originalTarget(result);return result
    }
    /** ECMAScript Number(raw), followed by the hosted integer/range check.
     * Empty raw fields are omitted by canonicalInput before this conversion. */
    fun sequence(raw:String):Int {
        val text=raw.trim {it in jsWhitespace}
        val number=when {
            text.isEmpty()->0.0
            Regex("0[xX][0-9a-fA-F]+").matches(text)->BigInteger(text.substring(2),16).toDouble()
            Regex("0[bB][01]+").matches(text)->BigInteger(text.substring(2),2).toDouble()
            Regex("0[oO][0-7]+").matches(text)->BigInteger(text.substring(2),8).toDouble()
            decimalNumber.matches(text)->text.toDouble()
            else->error("Enter a whole milestone sequence from 0 to 1000000.")
        }
        require(number.isFinite() && number>=0.0 && number<=1000000.0 && number%1.0==0.0) {"Enter a whole milestone sequence from 0 to 1000000."}
        return number.toInt()
    }
    fun date(value:String)=OperationPlanCommands.date(value)
    private fun nonblank(value:String)=value.trim {it in jsWhitespace}.isNotEmpty()
    private fun required(input:JSONObject,key:String) {require(input.opt(key) is String && nonblank(input.getString(key))) {"Complete the required structure fields."}}
    fun canonicalBytes(input:JSONObject)=OperationPlanSnapshots.compactBytes(input)+2*input.length()-1
    fun canonicalInput(command:JSONObject):JSONObject {
        val target=originalTarget(command);val values=command.getJSONObject("values")
        require(target.revisionId!=null && target.recordVersion<=OperationStructureSources.MAX_VERSION)
        require(fields(target.operation).all {ProjectStageQcSources.unicode(values.getString(it))}) {"The original fields contain unsupported text."}
        val input=JSONObject()
        for(key in fields(target.operation)) {
            val raw=values.getString(key);if(raw.isEmpty())continue
            if(key=="sequence")input.put(key,sequence(raw)) else input.put(key,raw)
        }
        if(target.operation in OperationStructureSources.saves)require(values.getString("project_id")==target.projectId && values.getString("plan_id")==target.planId) {"The project and plan must match the original source."}
        if(target.recordId!=null)input.put("id",target.recordId).put("version",target.recordVersion)
        for(key in refs)if(input.has(key))require(OperationStructureSources.rawUuid(input.getString(key)))
        for(key in long)if(input.has(key))require(input.getString(key).let {it.codePointCount(0,it.length)}<=10000)
        if(values.has("weight"))require(weight.matches(values.getString("weight")) && !Regex("0(?:\\.0+)?").matches(values.getString("weight"))) {"Enter a positive exact weight with at most six decimal places."}
        for(key in listOf("name","title"))if(input.has(key)) {
            required(input,key);val text=input.getString(key).trim(' ');require(text.codePointCount(0,text.length)<=200)
        }
        when(target.operation) {
            OperationStructureSources.WORK->{required(input,"name");require(input.optString("source_type") in sourceTypes && input.optString("scope_state") in scopeStates)}
            OperationStructureSources.MILESTONE->required(input,"name")
            OperationStructureSources.TASK->{required(input,"title");require(input.optString("priority") in priorities)}
            else->{required(input,"predecessor_id");require(OperationStructureSources.rawUuid(input.getString("predecessor_id")) && input.getString("predecessor_id").lowercase()!=target.recordId)}
        }
        for(key in listOf("planned_start","planned_end"))if(input.has(key))require(date(input.getString(key)))
        if(input.has("planned_start") && input.has("planned_end"))require(input.getString("planned_start")<=input.getString("planned_end"))
        require(canonicalBytes(input)<=if(target.operation in OperationStructureSources.saves)60000 else 15000) {"The original command exceeds the canonical field budget."}
        return input
    }
    fun valid(input:JSONObject)=runCatching {canonicalInput(input);true}.getOrDefault(false)
    fun derive(target:OperationStructureSources.Target,value:JSONObject)=original(target,value).also(::canonicalInput)
    fun derive(target:OperationStructureSources.Selection,value:JSONObject)=derive(target.target,value)
    fun marked(row:JSONObject)=row.has("operationStructure")
    fun structure(row:JSONObject)=row.optString("kind")=="site" && row.optJSONObject("input")?.let {it.optString("operation") in OperationStructureSources.operations || it.optString("action") in OperationStructureSources.operations}==true
    fun legacy(row:JSONObject)=row.optString("kind") in setOf("record","operation") && row.optJSONObject("input")?.let {input->
        val command=if(row.optString("kind")=="operation")input else input.optJSONObject("values")
        (row.optString("kind")=="operation" || input.optString("section") in setOf("operations","operation_create","operation_structure")) &&
            (command?.optString("action") in OperationStructureSources.operations || command?.optString("operation") in OperationStructureSources.operations)
    }==true
    fun legacyEdit(kind:String)=kind in OperationStructureSources.operations.map {"cmd_op_$it"}
    fun genericAllowed(row:JSONObject,bundled:Boolean)=!marked(row) && !structure(row) && !legacy(row)
    fun target(row:JSONObject):OperationStructureSources.Selection {
        val input=row.getJSONObject("input");originalTarget(input);val marker=row.getJSONObject("operationStructure")
        val id=OperationStructureSources.locator(input.getString("projectId"),marker.getString("sourceId"))
        require(id.operation==input.getString("operation") && id.planId==marker.getString("planId") && id.mode==marker.getString("mode") && id.recordId==marker.getString("recordId"))
        return OperationStructureSources.selected(id,input.getJSONObject("target"))
    }
    private fun rows(value:JSONArray?)=(0 until (value?.length()?:0)).map {value!!.getJSONObject(it)}
    /** Compute exactly the fields the existing writer retains, defaults or
     * changes. This uses the private captured context, never a public projection. */
    fun effects(target:OperationStructureSources.Target,values:JSONObject,source:JSONObject,inventory:JSONObject,requireAction:Boolean=true):JSONObject {
        val body=canonicalInput(original(target,values));val s=OperationStructureSources.source(source);val choices=OperationStructureSources.choices(inventory)
        require(s.getString("entity")==target.entity && EditorRecovery.fingerprint(s.getJSONObject("target"))==EditorRecovery.fingerprint(target.json()))
        if(requireAction)require(rowsOfStrings(s.getJSONArray("actions")).contains(target.operation))
        val prior=s.optJSONObject("record");val result=prior?.let(::copy)?:JSONObject()
        val kept=rows(s.getJSONArray("keptReferences")).associateBy {it.getString("field")}
        val contract=s.getJSONObject("plan").getString("contractId")
        fun optional(field:String):Any=if(body.has(field))body.get(field).let {if(it is String && field in refs)it.lowercase() else it} else prior?.opt(field)?:JSONObject.NULL
        fun proof(field:String,id:String)=kept[field]?.takeIf {it.getString("id")==id && it.getBoolean("eligible") && prior?.optString(field)==id}
        fun choice(kind:String,id:String)=rows(choices.optJSONArray(kind)).singleOrNull {it.optString("id")==id}
        fun reference(field:String,kind:String):Any {
            val id=optional(field);if(id===JSONObject.NULL)return id
            require(id is String && OperationStructureSources.uuid(id))
            val row=choice(kind,id)
            require(row!=null && (!row.has("planId") || row.getString("planId")==target.planId) || proof(field,id)!=null) {"The effective $field needs a current eligible reference or an exact kept-reference proof."}
            return id
        }
        if(target.operation !in OperationStructureSources.saves) {
            require(prior!=null && s.getJSONObject("plan").getString("status") !in setOf("completed","cancelled","handed_over") && !choices.isNull("tasks") && !choices.isNull("dependencies"))
            val predecessor=values.getString("predecessor_id").lowercase();val tasks=rows(choices.getJSONArray("tasks"))
            require(tasks.any {it.getString("id")==target.recordId && it.getString("planId")==target.planId && it.getLong("version")==target.recordVersion} && tasks.any {it.getString("id")==predecessor && it.getString("planId")==target.planId})
            if(target.operation==OperationStructureSources.ADD) {
                val edges=rows(choices.getJSONArray("dependencies")).filter {it.getString("planId")==target.planId}
                val visited=mutableSetOf<String>();val pending=ArrayDeque<String>();pending.add(predecessor)
                while(pending.isNotEmpty()) {val id=pending.removeFirst();require(id!=target.recordId) {"This predecessor would form a circular dependency."};if(visited.add(id))for(edge in edges)if(edge.getString("taskId")==id)pending.add(edge.getString("predecessorId"))}
            }
            return result
        }
        result.put("project_id",target.projectId).put("plan_id",target.planId)
        for(field in fields(target.operation)-refs-setOf("sequence"))if(body.has(field))result.put(field,body.get(field))
        if(prior==null) {
            result.put("notes",body.opt("notes")?:"")
            if(target.entity!="work_packages") {
                result.put("description",body.opt("description")?:"").put("completion_percentage","0").put("actual_start",JSONObject.NULL).put("actual_end",JSONObject.NULL)
                result.put("status",if(target.entity=="project_tasks")"todo" else "not_started")
                if(target.entity=="project_tasks")result.put("block_reason","").put("blocked_at",JSONObject.NULL).put("blocked_by",JSONObject.NULL)
            }
        }
        when(target.operation) {
            OperationStructureSources.WORK->{
                result.put("area_id",reference("area_id","areas"));val scope=optional("scope_id")
                if(scope!==JSONObject.NULL) {
                    require(scope is String);val selected=choice("scopes",scope)?.takeIf {it.getString("contractId")==contract};val retained=proof("scope_id",scope)
                    require(selected!=null || retained!=null) {"The effective commercial scope needs current eligibility."}
                    result.put("scope_id",scope).put("source_type",(selected?:retained!!).getString("sourceType")).put("source_id",(selected?:retained!!).getString("sourceId"))
                } else {
                    result.put("scope_id",JSONObject.NULL);val type=body.getString("source_type");val id=optional("source_id")
                    if(type=="manual")require(id===JSONObject.NULL) {"A manual package cannot retain a commercial source."}
                    else {
                        require(id is String);val selected=rows(choices.optJSONArray("commercialSources")).any {it.getString("contractId")==contract && it.getString("sourceType")==type && it.getString("sourceId")==id}
                        val retained=proof("source_id",id)?.let {it.getString("sourceType")==type && prior?.optString("source_type")==type}==true
                        require(selected || retained) {"The effective commercial source needs current eligibility."}
                    }
                    result.put("source_type",type).put("source_id",id)
                }
            }
            OperationStructureSources.MILESTONE->{result.put("owner_id",reference("owner_id","members"));result.put("sequence",body.opt("sequence")?:prior?.opt("sequence")?:0)}
            else->{for((field,kind) in listOf("area_id" to "areas","work_package_id" to "workPackages","milestone_id" to "milestones","assigned_to" to "members"))result.put(field,reference(field,kind))}
        }
        if(target.entity!="work_packages") {
            for(field in listOf("planned_start","planned_end"))result.put(field,optional(field))
            if(!result.isNull("planned_start") && !result.isNull("planned_end"))require(result.getString("planned_start")<=result.getString("planned_end")) {"The effective planned end cannot precede the saved planned start."}
        }
        return result
    }
    private fun rowsOfStrings(value:JSONArray)=(0 until value.length()).map {value.getString(it)}
    fun validateSubmission(target:OperationStructureSources.Selection,values:JSONObject,source:JSONObject,choices:JSONObject) {OperationStructureSources.selection(target.json());effects(target.target,values,source,choices)}
    fun receipt(owner:String,input:JSONObject,submission:String,value:JSONObject,source:JSONObject,choices:JSONObject):Boolean=runCatching {
        require(receiptEnvelope(owner,input,submission,value));val target=originalTarget(input);val expected=effects(target,input.getJSONObject("values"),source,choices,false)
        val row=value.getJSONObject("result").getJSONObject("record");val prior=source.optJSONObject("record")
        for(field in OperationStructureSources.fields(row)-setOf("id","version","updated_at","created_by","created_at","organization_id"))require(expected.has(field) && EditorRecovery.fingerprint(expected.get(field))==EditorRecovery.fingerprint(row.get(field))) {"The receipt does not preserve the original effective $field."}
        if(prior!=null)require(listOf("created_by","created_at").all {EditorRecovery.fingerprint(prior.get(it))==EditorRecovery.fingerprint(row.get(it))})
        else require(row.optString("created_by")==owner.substringBefore(':') && row.getString("created_at")==row.getString("updated_at"))
        if(target.operation==OperationStructureSources.ADD) {
            val predecessor=input.getJSONObject("values").getString("predecessor_id").lowercase();val edge=value.getJSONObject("result").getJSONObject("dependency").getJSONObject("record")
            val original=rows(choices.optJSONArray("dependencies")).singleOrNull {it.getString("taskId")==target.recordId && it.getString("predecessorId")==predecessor}
            if(original==null)require(edge.getLong("version")==1L && edge.optString("created_by")==owner.substringBefore(':') && edge.getString("created_at")==edge.getString("updated_at"))
            else require(edge.getString("id")==original.getString("id") && edge.getLong("version")==original.getLong("version"))
        }
        true
    }.getOrDefault(false)
    fun envelope(owner:String,input:JSONObject,submission:String,receiptOnly:Boolean):JSONObject {
        require(OperationStructureSources.owner(owner) && OperationStructureSources.uuid(submission) && if(receiptOnly)original(input) else valid(input))
        return JSONObject().put("owner",owner).put("kind",if(receiptOnly)"operation-structure-receipt" else "operation-structure").put("input",copy(input)).put("submissionId",submission)
    }
    fun same(a:OperationStructureSources.Selection,b:OperationStructureSources.Selection)=a.identity==b.identity || a.projectId==b.projectId && a.entity==b.entity && a.mode==OperationStructureSources.RECORD && b.mode==OperationStructureSources.RECORD && a.recordId==b.recordId
    fun acknowledged(receipt:JSONObject,target:OperationStructureSources.Selection,original:OperationStructureSources.Selection):Long {
        if(target.projectId!=original.projectId || target.entity!=original.entity)return -1
        val result=receipt.getJSONObject("result")
        return if(target.mode==OperationStructureSources.CREATION) {if(target.identity==original.identity)target.version else -1}
        else if(result.getString("id")==target.recordId && result.getLong("version")>target.version)target.version else -1
    }
    data class Evidence(val pending:Boolean=false,val acknowledgedVersion:Long=-1)
    fun evidence(queue:JSONObject,target:OperationStructureSources.Selection,exclude:String?=null,input:JSONObject?=null,independent:(JSONObject)->Boolean={false}):Evidence {
        require(!queue.has("rows") || queue.optJSONArray("rows")!=null);val all=rows(queue.optJSONArray("rows"));require(all.size<=250 && all.map {it.getString("key")}.distinct().size==all.size)
        var pending=false;var acknowledged=-1L
        for(row in all) {
            if(row.optString("key")==exclude)continue
            if(legacy(row)) {if(legacyConflict(row,target))pending=true;continue}
            if(marked(row))require(structure(row) && original(row.getJSONObject("input")))
            if(!structure(row) || row.getJSONObject("input").optString("projectId")!=target.projectId)continue
            if(!marked(row)) {pending=true;continue}
            val other=target(row)
            if(!independent(row)) {pending=true;continue}
            if(row.optString("state")=="done")acknowledged=maxOf(acknowledged,acknowledged(row.getJSONObject("receipt"),target,other))
            else if(same(other,target) || input!=null && EditorRecovery.fingerprint(input)==EditorRecovery.fingerprint(row.getJSONObject("input")))pending=true
        }
        return Evidence(pending,acknowledged)
    }
    private fun legacyConflict(row:JSONObject,target:OperationStructureSources.Selection):Boolean {
        val input=row.optJSONObject("input")?:return true;val command=(if(row.optString("kind")=="operation")input else input.optJSONObject("values"))?:return true
        val form=command.optJSONObject("input")?:return true
        if(OperationStructureSources.rawUuid(form.optString("project_id")) && form.getString("project_id").lowercase()!=target.projectId)return false
        if(OperationStructureSources.rawUuid(form.optString("plan_id")) && form.getString("plan_id").lowercase()!=target.planId)return false
        // Old creates have no proven local identity. Their uncertainty cannot
        // be turned into another independent retained creation.
        if(!OperationStructureSources.rawUuid(form.optString("id")))return true
        if(target.mode==OperationStructureSources.CREATION)return false
        val actions=listOf(command.optString("action"),command.optString("operation")).filter {it in OperationStructureSources.operations}
        return actions.any {OperationStructureSources.entity(it)==target.entity} && form.getString("id").lowercase()==target.recordId
    }
    fun legacyEdits(owner:String,all:JSONObject):JSONObject {
        val out=JSONObject();for(key in all.keys().asSequence()) {val body=all.optJSONObject(key)?.optJSONObject("body");if(OperationStructureSources.operations.any {key.startsWith("$owner:cmd_op_$it:")} || body?.optString("scope")==owner && legacyEdit(body.optString("kind")))out.put(key,all.get(key))};return out
    }
    fun legacyEditEvidence(owner:String,target:OperationStructureSources.Selection,all:JSONObject):Evidence {
        val selected=legacyEdits(owner,all);if(selected.length()>250)return Evidence(true)
        for(key in selected.keys().asSequence()) {
            val conflict=runCatching {
                val original=OperationStructureLegacyEdits.original(owner,key,selected.getJSONObject(key))
                val payload=JSONObject().put("action",original.kind.removePrefix("cmd_op_")).put("input",original.input)
                legacyConflict(JSONObject().put("kind","operation").put("input",payload),target)
            }.getOrDefault(true)
            if(conflict)return Evidence(true)
        }
        return Evidence()
    }
    fun merge(prior:JSONArray,incoming:JSONArray,allows:(JSONObject)->Boolean,bundled:Boolean):JSONArray {
        val old=rows(prior).associateBy {it.getString("key")};fun protected(row:JSONObject)=marked(row) || structure(row) || legacy(row)
        for(row in rows(incoming)) {val previous=old[row.getString("key")];if(protected(row) || previous?.let(::protected)==true)require(previous!=null && EditorRecovery.fingerprint(previous)==EditorRecovery.fingerprint(row)) {"Structure commands use their retained original preparation and receipt controls."}}
        val merged=OperationPlanCommands.merge(prior,incoming,allows,bundled);val ids=rows(merged).map {it.getString("key")}.toSet();for(row in old.values)if(protected(row) && (row.optString("state")!="done" || legacy(row)) && row.getString("key") !in ids)merged.put(row)
        require(merged.length()<=250);return merged
    }
    /** A structural receipt check only. Authoritative acknowledgement must also
     * verify canonical effects against the captured source and choice proofs. */
    fun receiptEnvelope(owner:String,input:JSONObject,submission:String,value:JSONObject):Boolean=runCatching {
        require(OperationStructureSources.owner(owner) && OperationStructureSources.uuid(submission));val target=originalTarget(input)
        require(OperationStructureSources.fields(value)==setOf("ok","operation","projectId","target","values","submissionId","result") && value.opt("ok")==true && value.optString("submissionId")==submission)
        require(listOf("operation","projectId","target","values").all {EditorRecovery.fingerprint(input.get(it))==EditorRecovery.fingerprint(value.get(it))})
        val result=value.getJSONObject("result");require(OperationStructureSources.fields(result)==setOf("id","entity","version","planId","planVersion","revisionId","revisionVersion","record","dependency"))
        require(result.optString("entity")==target.entity && OperationStructureSources.uuid(result.optString("id")) && (target.recordId==null || result.getString("id")==target.recordId))
        require(target.revisionId!=null)
        require(result.optString("planId")==target.planId && result.optString("revisionId")==target.revisionId)
        for(key in listOf("version","planVersion","revisionVersion"))OperationPlanSnapshots.integer(result.opt(key))
        require(result.getLong("version")==target.recordVersion+1 && result.getLong("planVersion")==target.planVersion && result.getLong("revisionVersion")==target.revisionVersion)
        val record=OperationStructureRecords.record(target.entity,result.getJSONObject("record"))
        require(record.getString("id")==result.getString("id") && record.getLong("version")==result.getLong("version") && record.getString("organization_id")==owner.substringAfter(':') && record.getString("project_id")==target.projectId && record.getString("plan_id")==target.planId)
        if(target.operation in OperationStructureSources.saves)require(result.isNull("dependency")) else {
            val dependency=result.getJSONObject("dependency");require(OperationStructureSources.fields(dependency)==setOf("predecessorId","present","record"))
            val predecessor=input.getJSONObject("values").getString("predecessor_id").lowercase();require(OperationStructureSources.uuid(predecessor) && predecessor!=target.recordId && dependency.optString("predecessorId")==predecessor)
            val present=target.operation==OperationStructureSources.ADD;require(dependency.opt("present")==present)
            if(!present)require(dependency.isNull("record")) else {
                val edge=OperationStructureRecords.dependency(dependency.getJSONObject("record"))
                require(edge.getString("organization_id")==owner.substringAfter(':') && edge.getString("project_id")==target.projectId && edge.getString("task_id")==target.recordId && edge.getString("predecessor_id")==predecessor)
            }
        }
        true
    }.getOrDefault(false)
}
