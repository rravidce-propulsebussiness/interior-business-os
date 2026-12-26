package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/** Immutable raw commands, canonical inspection inputs and full physical effects. */
internal object OperationInspectionCommands {
    private fun copy(v:JSONObject)=JSONObject(v.toString())
    private fun exact(a:Any?,b:Any?)=OperationInspectionSources.exact(a,b)
    private fun rows(v:JSONArray?)=(0 until (v?.length()?:0)).map {v!!.getJSONObject(it)}
    fun fields(operation:String):Set<String> =when(operation) {
        OperationInspectionSources.CREATE->linkedSetOf("project_id","template_id","predecessor_id","area_id","work_package_id","inspector_id","inspection_date","notes")
        OperationInspectionSources.SAVE->linkedSetOf("results","notes")
        OperationInspectionSources.APPROVE->linkedSetOf("results","notes","status")
        else->error("Unknown inspection action")
    }
    fun validateValues(operation:String,values:JSONObject) {
        require(OperationInspectionSources.fields(values)==fields(operation))
        fun text(value:Any?,max:Int) {require(value is String && value.length<=max)}
        for(k in fields(operation))if(k=="results") {val results=values.getJSONArray(k);require(results.length()<=100);for(row in rows(results)) {require(OperationInspectionSources.fields(row)==setOf("key","result","note"));text(row.opt("key"),128);text(row.opt("result"),128);text(row.opt("note"),32768)}} else text(values.opt(k),if(k=="notes")32768 else 128)
        require(OperationPlanSnapshots.compactBytes(values)<=OperationInspectionSources.MAX_ORIGINAL_BYTES)
    }
    fun originalTarget(input:JSONObject):JSONObject {
        require(OperationInspectionSources.fields(input)==setOf("operation","projectId","target","values") && OperationInspectionSources.uuid(input.optString("projectId")))
        val op=input.getString("operation");OperationInspectionSources.target(op,input.getJSONObject("target"));validateValues(op,input.getJSONObject("values"));require(OperationPlanSnapshots.compactBytes(input)<=OperationInspectionSources.MAX_ORIGINAL_BYTES);return copy(input.getJSONObject("target"))
    }
    fun original(input:JSONObject)=runCatching {originalTarget(input);true}.getOrDefault(false)
    fun original(target:OperationInspectionSources.Selection,values:JSONObject):JSONObject {val input=JSONObject().put("operation",target.operation).put("projectId",target.projectId).put("target",target.publicJson()).put("values",copy(values));originalTarget(input);return input}
    fun jsonbBytes(v:Any?):Long {
        fun spaces(x:Any?):Long=when(x) {is JSONObject->x.length().toLong()+maxOf(0,x.length()-1)+x.keys().asSequence().sumOf {spaces(x.get(it))};is JSONArray->maxOf(0,x.length()-1).toLong()+(0 until x.length()).sumOf {spaces(x.get(it))};else->0L}
        return OperationPlanSnapshots.compactBytes(v)+spaces(v)
    }
    private fun scalar(s:String)=ProjectStageQcSources.unicode(s)
    private fun characters(s:String,max:Int)=scalar(s) && OperationInspectionRecords.count(s)<=max
    fun canonicalInput(command:JSONObject):JSONObject {
        val target=originalTarget(command);val op=command.getString("operation");val values=command.getJSONObject("values");val input=JSONObject()
        require(characters(values.getString("notes"),10000));if(values.getString("notes").isNotEmpty())input.put("notes",values.getString("notes"))
        if(op==OperationInspectionSources.CREATE) {
            require(fields(op).all {scalar(values.getString(it))} && OperationInspectionSources.rawUuid(values.getString("project_id")) && values.getString("project_id").lowercase()==command.getString("projectId"));input.put("project_id",values.getString("project_id"))
            for(kind in OperationInspectionSources.kinds) {val key=OperationInspectionSources.rawReferences.getValue(kind);val raw=values.getString(key);val selected=target.getJSONObject("selection").optJSONObject(kind);if(raw.isEmpty())require(selected==null) else {require(OperationInspectionSources.rawUuid(raw) && selected?.getString("id")==raw.lowercase());input.put(key,raw)}}
            val date=values.getString("inspection_date");if(date.isNotEmpty()) {require(OperationPlanCommands.date(date));input.put("inspection_date",date)}
        } else {
            require(target.getLong("version")<=OperationInspectionSources.MAX_VERSION);val results=rows(values.getJSONArray("results"));require(results.size in 1..100 && results.map {it.getString("key")}.distinct().size==results.size)
            input.put("id",target.getString("inspectionId")).put("version",target.getLong("version")).put("results",JSONArray(results.map {r->require(Regex("[a-z][a-z0-9_]{0,63}").matches(r.getString("key")) && r.getString("result") in OperationInspectionRecords.results && characters(r.getString("note"),3000));JSONObject().put("key",r.getString("key")).put("result",r.getString("result")).also {if(r.getString("note").isNotEmpty())it.put("note",r.getString("note"))}}))
            if(op==OperationInspectionSources.APPROVE) {require(values.getString("status") in OperationInspectionRecords.decisions);input.put("status",values.getString("status"))}
        }
        require(jsonbBytes(input)<=100000);return input
    }
    fun valid(input:JSONObject)=runCatching {canonicalInput(input);true}.getOrDefault(false)
    fun derive(target:OperationInspectionSources.Selection,values:JSONObject)=original(target,values).also(::canonicalInput)
    fun submission(identity:OperationInspectionSources.Identity,values:JSONObject,review:JSONObject?):JSONObject?=runCatching {val source=requireNotNull(OperationInspectionSources.compose(identity,review,values));validateSubmission(OperationInspectionSources.selected(identity,source.getJSONObject("target")),values,source);source}.getOrNull()
    fun results(source:JSONObject,values:JSONObject,approval:Boolean):JSONArray {
        val record=source.getJSONObject("record");val frozen=rows(record.getJSONObject("template_snapshot").getJSONArray("checklist"));val input=rows(values.getJSONArray("results"));require(input.size==frozen.size && input.map {it.getString("key")}.toSet()==frozen.map {it.getString("key")}.toSet())
        return JSONArray(frozen.map {definition->val raw=input.single {it.getString("key")==definition.getString("key")};val result=raw.getString("result");if(approval) {require(!definition.getBoolean("required") || result in setOf("pass","fail"));if(values.getString("status")=="passed")require(result!="fail" && (!definition.getBoolean("required") || result=="pass"))};copy(definition).put("result",result).put("note",raw.getString("note"))})
    }
    fun validateSubmission(target:OperationInspectionSources.Selection,values:JSONObject,source:JSONObject) {
        canonicalInput(original(target,values));val s=OperationInspectionSources.source(source)
        require(s.getString("operation")==target.operation && s.getString("projectId")==target.projectId && exact(s.getJSONObject("target"),target.publicJson()))
        if(target.operation!=OperationInspectionSources.CREATE)results(s,values,target.operation==OperationInspectionSources.APPROVE)
    }
    fun marked(row:JSONObject)=row.has("operationInspection")
    fun inspection(row:JSONObject)=row.optString("kind")=="site" && row.optJSONObject("input")?.let {it.optString("operation") in OperationInspectionSources.operations || it.optString("action") in OperationInspectionSources.operations}==true
    fun legacy(row:JSONObject)=row.optString("kind") in setOf("record","operation") && row.optJSONObject("input")?.let {input->val command=if(row.optString("kind")=="operation")input else input.optJSONObject("values");(row.optString("kind")=="operation" || input.optString("section") in setOf("operations","operation_create","operation_inspection")) && (command?.optString("action") in OperationInspectionSources.operations || command?.optString("operation") in OperationInspectionSources.operations)}==true
    fun legacyEdit(kind:String)=kind in OperationInspectionSources.operations.map {"cmd_op_$it"}
    fun envelope(owner:String,input:JSONObject,submission:String,receiptOnly:Boolean):JSONObject {
        require(OperationInspectionSources.owner(owner) && OperationInspectionSources.uuid(submission) && if(receiptOnly)original(input) else valid(input))
        return JSONObject().put("owner",owner).put("kind",if(receiptOnly)"operation-inspection-receipt" else "operation-inspection").put("input",copy(input)).put("submissionId",submission)
    }
    fun genericAllowed(row:JSONObject,bundled:Boolean)=!marked(row) && !inspection(row) && !legacy(row)
    fun target(row:JSONObject):OperationInspectionSources.Selection {val input=row.getJSONObject("input");originalTarget(input);val marker=row.getJSONObject("operationInspection");val id=OperationInspectionSources.locator(input.getString("projectId"),marker.getString("sourceId"));require(id.operation==input.getString("operation") && id.mode==marker.getString("mode") && id.recordId==marker.getString("recordId"));return OperationInspectionSources.selected(id,input.getJSONObject("target"))}
    private fun predecessor(target:OperationInspectionSources.Selection)=target.publicJson().optJSONObject("selection")?.optJSONObject("predecessor")?.getString("id")
    fun same(a:OperationInspectionSources.Selection,b:OperationInspectionSources.Selection):Boolean {
        if(a.projectId!=b.projectId || a.mode!=b.mode)return false
        if(a.recordId==b.recordId)return true
        val prior=predecessor(a)
        return a.mode==OperationInspectionSources.CREATION && prior!=null && prior==predecessor(b)
    }
    fun acknowledged(receipt:JSONObject,target:OperationInspectionSources.Selection,original:OperationInspectionSources.Selection):Long=if(same(target,original) && target.context==original.context)original.version else -1
    data class Evidence(val pending:Boolean=false,val acknowledgedVersion:Long=-1)
    fun evidence(queue:JSONObject,target:OperationInspectionSources.Selection,exclude:String?=null,input:JSONObject?=null,independent:(JSONObject)->Boolean={false}):Evidence {
        var held=false;var acknowledged=-1L
        for(row in rows(queue.optJSONArray("rows"))) {if(row.optString("key")==exclude)continue;if(!(marked(row)||inspection(row)||legacy(row)))continue
            val project=row.optJSONObject("input")?.optString("projectId");if(OperationInspectionSources.uuid(project?:"") && project!=target.projectId)continue
            if(legacy(row)||!marked(row)||!independent(row)) {held=true;continue}
            val other=target(row);if(row.optString("state")=="done")acknowledged=maxOf(acknowledged,acknowledged(row.getJSONObject("receipt"),target,other)) else if(same(other,target))held=true
        };return Evidence(held,acknowledged)
    }
    fun legacyEdits(owner:String,all:JSONObject):JSONObject {val out=JSONObject();for(key in all.keys().asSequence()) {val body=all.optJSONObject(key)?.optJSONObject("body");if(OperationInspectionSources.operations.any {key.startsWith("$owner:cmd_op_$it:")} || body?.optString("scope")==owner && legacyEdit(body.optString("kind")))out.put(key,all.get(key))};return out}
    fun legacyEditEvidence(owner:String,target:OperationInspectionSources.Selection,all:JSONObject):Evidence {val edits=legacyEdits(owner,all);for(k in edits.keys().asSequence()) {val unrelated=runCatching {val original=OperationInspectionLegacyEdits.original(owner,k,edits.getJSONObject(k));original.projectId!=null && original.projectId!=target.projectId}.getOrDefault(false);if(!unrelated)return Evidence(true)};return Evidence()}
    fun merge(prior:JSONArray,incoming:JSONArray,allows:(JSONObject)->Boolean,bundled:Boolean):JSONArray {val old=rows(prior).associateBy {it.getString("key")};fun protected(row:JSONObject)=marked(row)||inspection(row)||legacy(row)
        for(row in rows(incoming)) {val previous=old[row.getString("key")];if(protected(row)||previous?.let(::protected)==true)require(previous!=null && exact(previous,row)) {"Inspection commands use their retained original controls."}}
        val result=OperationStructureCommands.merge(prior,incoming,allows,bundled);val ids=rows(result).map {it.getString("key")}.toSet();for(row in old.values)if(protected(row) && (row.optString("state")!="done" || legacy(row)) && row.getString("key") !in ids)result.put(row);require(result.length()<=250);return result
    }
    fun receiptEnvelope(owner:String,input:JSONObject,submission:String,value:JSONObject):Boolean=runCatching {
        require(OperationInspectionSources.owner(owner) && OperationInspectionSources.uuid(submission));val target=originalTarget(input);val op=input.getString("operation")
        require(OperationInspectionSources.fields(value)==setOf("ok","operation","projectId","target","values","submissionId","result") && value.opt("ok")==true && value.optString("submissionId")==submission && listOf("operation","projectId","target","values").all {exact(input.get(it),value.get(it))})
        val result=value.getJSONObject("result");require(OperationInspectionSources.fields(result)==setOf("entity","id","version","status","record","documentCommitment","documentWitness") && result.optString("entity")=="project_inspections" && OperationInspectionSources.uuid(result.optString("id")))
        val record=OperationInspectionRecords.record(result.getJSONObject("record"));require(record.getString("id")==result.getString("id") && record.getLong("version")==target.getLong("version")+1 && exact(record.get("version"),result.get("version")) && record.getString("status")==result.getString("status") && record.getString("organization_id")==owner.substringAfter(':') && record.getString("project_id")==input.getString("projectId"))
        if(op==OperationInspectionSources.CREATE)require(record.getString("created_by")==owner.substringBefore(':') && record.getString("status")=="draft" && record.getString("created_at")==record.getString("updated_at")) else require(record.getString("id")==target.getString("inspectionId"))
        if(op==OperationInspectionSources.APPROVE) {require(record.getString("approved_at")==record.getString("updated_at"));OperationInspectionSources.commitment(result.getJSONObject("documentCommitment"));val witness=result.getJSONObject("documentWitness");require(OperationInspectionSources.fields(witness)==setOf("nonce","inputsText") && OperationInspectionSources.generation(witness.optString("nonce")) && witness.opt("inputsText") is String && witness.getString("inputsText").toByteArray(Charsets.UTF_8).size<=OperationInspectionSources.MAX_CONTEXT_BYTES)} else require(result.isNull("documentCommitment") && result.isNull("documentWitness"))
        require(OperationPlanSnapshots.compactBytes(value)<=OperationInspectionSources.MAX_RETAINED_BYTES);true
    }.getOrDefault(false)
    fun receipt(owner:String,input:JSONObject,submission:String,value:JSONObject,source:JSONObject):Boolean=runCatching {
        require(receiptEnvelope(owner,input,submission,value));val s=OperationInspectionSources.source(source);val op=input.getString("operation");val values=input.getJSONObject("values");val public=input.getJSONObject("target");require(s.getString("organizationId")==owner.substringAfter(':') && s.getString("actorId")==owner.substringBefore(':') && s.getString("projectId")==input.getString("projectId") && s.getString("operation")==op && exact(s.getJSONObject("target"),public));canonicalInput(input)
        val result=value.getJSONObject("result");val actual=result.getJSONObject("record");val expected:JSONObject
        if(op==OperationInspectionSources.CREATE) {
            val fragments=s.getJSONObject("fragments");val snapshot=fragments.optJSONObject("predecessor")?.getJSONObject("body")?.getJSONObject("templateSnapshot")?:fragments.getJSONObject("template").getJSONObject("body").getJSONObject("snapshot")
            expected=JSONObject().put("organization_id",owner.substringAfter(':')).put("project_id",input.getString("projectId")).put("template_id",values.getString("template_id").lowercase()).put("inspector_id",values.getString("inspector_id").lowercase()).put("status","draft").put("version",1).put("notes",values.getString("notes")).put("created_by",owner.substringBefore(':')).put("is_final",snapshot.getBoolean("is_final")).put("mandatory",snapshot.getBoolean("mandatory")).put("template_snapshot",snapshot).put("approved_at",JSONObject.NULL).put("approved_by",JSONObject.NULL).put("document_snapshot",JSONObject.NULL)
            for(k in listOf("predecessor_id","area_id","work_package_id"))expected.put(k,values.getString(k).takeIf {it.isNotEmpty()}?.lowercase()?:JSONObject.NULL)
            expected.put("checklist",JSONArray(rows(snapshot.getJSONArray("checklist")).map {copy(it).put("result","not_checked").put("note","")}))
            if(values.getString("inspection_date").isNotEmpty())expected.put("inspection_date",values.getString("inspection_date"))
        } else {
            expected=copy(s.getJSONObject("record"));expected.put("version",public.getLong("version")+1).put("checklist",results(s,values,op==OperationInspectionSources.APPROVE)).put("status",if(op==OperationInspectionSources.APPROVE)values.getString("status") else "in_progress");expected.remove("updated_at")
            if(values.getString("notes").isNotEmpty())expected.put("notes",values.getString("notes"))
            if(op==OperationInspectionSources.APPROVE) {
                require(exact(result.getJSONObject("documentCommitment"),s.getJSONObject("documentCommitment")));val witness=result.getJSONObject("documentWitness");val raw=witness.getString("inputsText");val digest=LocalWork.digest("operation-inspection-document-v1\n"+witness.getString("nonce")+"\n"+raw);require(digest==s.getJSONObject("documentCommitment").getString("sha256"))
                val parser=JSONTokener(raw);val inputs=parser.nextValue();require(inputs is JSONObject && parser.nextClean()==0.toChar());OperationInspectionRecords.documentInputs(inputs)
                val doc=copy(inputs.getJSONObject("header")).put("kind","inspection").put("number",expected.getString("number")).put("date",expected.getString("inspection_date")).put("type",expected.getJSONObject("template_snapshot").getString("name")).put("area",inputs.get("area")).put("inspector",inputs.get("inspector")).put("checklist",expected.getJSONArray("checklist")).put("result",expected.getString("status")).put("notes",expected.getString("notes"))
                expected.put("document_snapshot",doc).put("approved_by",owner.substringBefore(':'));expected.remove("approved_at")
            }
        }
        require(expected.keys().asSequence().all {exact(expected.get(it),actual.get(it))});true
    }.getOrDefault(false)
}
