package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/** Immutable raw commands, canonical snag inputs and full physical effects. */
internal object OperationSnagCommands {
    private fun copy(v:JSONObject)=JSONObject(v.toString())
    private fun exact(a:Any?,b:Any?)=OperationSnagSources.exact(a,b)
    private fun rows(v:JSONArray?)=(0 until (v?.length()?:0)).map {v!!.getJSONObject(it)}
    fun fields(operation:String):Set<String> =when(operation) {
        OperationSnagSources.CREATE->linkedSetOf("project_id","title","description","priority")
        OperationSnagSources.ASSIGN->linkedSetOf("assigned_to","vendor_id")
        in OperationSnagSources.operations->linkedSetOf("status","resolution","verification")
        else->error("Unknown snag action")
    }
    fun validateValues(operation:String,values:JSONObject) {
        require(OperationSnagSources.fields(values)==fields(operation))
        for(k in fields(operation))require(values.opt(k) is String && values.getString(k).length<=if(k in setOf("title","description","resolution","verification"))32768 else 128)
        require(OperationPlanSnapshots.compactBytes(values)<=OperationSnagSources.MAX_ORIGINAL_BYTES)
    }
    fun originalTarget(input:JSONObject):JSONObject {
        require(OperationSnagSources.fields(input)==setOf("operation","projectId","target","values") && OperationSnagSources.uuid(input.optString("projectId")))
        val op=input.getString("operation");OperationSnagSources.target(op,input.getJSONObject("target"));validateValues(op,input.getJSONObject("values"));require(OperationPlanSnapshots.compactBytes(input)<=OperationSnagSources.MAX_ORIGINAL_BYTES);return copy(input.getJSONObject("target"))
    }
    fun original(input:JSONObject)=runCatching {originalTarget(input);true}.getOrDefault(false)
    fun original(target:OperationSnagSources.Selection,values:JSONObject):JSONObject {val input=JSONObject().put("operation",target.operation).put("projectId",target.projectId).put("target",target.publicJson()).put("values",copy(values));originalTarget(input);return input}
    fun jsonbBytes(v:Any?):Long {
        fun spaces(x:Any?):Long=when(x) {is JSONObject->x.length().toLong()+maxOf(0,x.length()-1)+x.keys().asSequence().sumOf {spaces(x.get(it))};is JSONArray->maxOf(0,x.length()-1).toLong()+(0 until x.length()).sumOf {spaces(x.get(it))};else->0L}
        return OperationPlanSnapshots.compactBytes(v)+spaces(v)
    }
    /** ECMAScript TrimString whitespace. Kotlin trim() additionally removes
     * control characters that the real creation form preserves. */
    fun trimJs(value:String)=value.trim {it in "\u0009\u000a\u000b\u000c\u000d\u0020\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"}
    fun canonicalInput(command:JSONObject):JSONObject {
        val target=originalTarget(command);val op=command.getString("operation");val values=command.getJSONObject("values");val input=JSONObject()
        require(fields(op).all {ProjectStageQcSources.unicode(values.getString(it))})
        if(op==OperationSnagSources.CREATE) {
            val title=trimJs(values.getString("title"));require(title.length in 1..200 && values.getString("description").length<=3000 && values.getString("priority") in OperationSnagRecords.priorities)
            require(OperationSnagSources.rawUuid(values.getString("project_id")) && values.getString("project_id").lowercase()==command.getString("projectId"))
            input.put("project_id",values.getString("project_id")).put("title",title).put("description",values.getString("description")).put("priority",values.getString("priority"))
        } else {
            require(target.getLong("version")<=OperationSnagSources.MAX_VERSION);input.put("id",target.getString("snagId")).put("version",target.getLong("version"))
            if(op==OperationSnagSources.ASSIGN) {
                for(kind in OperationSnagSources.kinds) {val field=OperationSnagSources.rawReferences.getValue(kind);val raw=values.getString(field);val p=target.getJSONObject("selection").optJSONObject(kind);if(raw.isEmpty())require(p==null) else {require(OperationSnagSources.rawUuid(raw) && p?.getString("id")==raw.lowercase());input.put(field,raw)}}
                require(input.has("assigned_to") || input.has("vendor_id"))
            } else {
                require(values.getString("status")==op.removePrefix("snag_"));input.put("status",values.getString("status"))
                for(k in listOf("resolution","verification")) {val raw=values.getString(k);require(raw.codePointCount(0,raw.length)<=10000);if(raw.isNotEmpty())input.put(k,raw)}
                val required=when(op) {"snag_ready_for_review"->"resolution";"snag_verified","snag_closed","snag_reopened"->"verification";else->null}
                if(required!=null) {val raw=values.getString(required);val spaced=raw.trim(' ');require(trimJs(raw).isNotEmpty() && spaced.codePointCount(0,spaced.length)>=3)}
            }
        }
        require(jsonbBytes(input)<=20000);return input
    }
    fun valid(input:JSONObject)=runCatching {canonicalInput(input);true}.getOrDefault(false)
    fun derive(target:OperationSnagSources.Selection,values:JSONObject)=original(target,values).also(::canonicalInput)
    fun submission(identity:OperationSnagSources.Identity,values:JSONObject,review:JSONObject?):JSONObject?=runCatching {val source=requireNotNull(OperationSnagSources.compose(identity,review,values));validateSubmission(OperationSnagSources.selected(identity,source.getJSONObject("target")),values,source);source}.getOrNull()
    fun validateSubmission(target:OperationSnagSources.Selection,values:JSONObject,source:JSONObject) {
        canonicalInput(original(target,values));val s=OperationSnagSources.source(source)
        require(s.getString("operation")==target.operation && s.getString("projectId")==target.projectId && exact(s.getJSONObject("target"),target.publicJson()))
        if(target.operation==OperationSnagSources.ASSIGN) {val review=copy(s);review.remove("target");require(exact(s,OperationSnagSources.compose(target.identity,review,values)))}
    }
    fun marked(row:JSONObject)=row.has("operationSnag")
    fun snag(row:JSONObject)=row.optString("kind")=="site" && row.optJSONObject("input")?.let {it.optString("operation") in OperationSnagSources.operations || it.optString("action") in OperationSnagSources.operations}==true
    fun legacy(row:JSONObject)=row.optString("kind") in setOf("record","operation") && row.optJSONObject("input")?.let {input->val command=if(row.optString("kind")=="operation")input else input.optJSONObject("values");(row.optString("kind")=="operation" || input.optString("section") in setOf("operations","operation_snag")) && (command?.optString("action") in OperationSnagSources.operations || command?.optString("operation") in OperationSnagSources.operations)}==true
    fun legacyEdit(kind:String)=kind=="cmd_snag" || kind in OperationSnagSources.operations.map {"cmd_op_$it"}
    fun envelope(owner:String,input:JSONObject,submission:String,receiptOnly:Boolean):JSONObject {
        require(OperationSnagSources.owner(owner) && OperationSnagSources.uuid(submission) && if(receiptOnly)original(input) else valid(input))
        return JSONObject().put("owner",owner).put("kind",if(receiptOnly)"operation-snag-receipt" else "operation-snag").put("input",copy(input)).put("submissionId",submission)
    }
    fun genericAllowed(row:JSONObject,bundled:Boolean)=!marked(row) && !snag(row) && !legacy(row)
    fun target(row:JSONObject):OperationSnagSources.Selection {val input=row.getJSONObject("input");originalTarget(input);val marker=row.getJSONObject("operationSnag");val id=OperationSnagSources.locator(input.getString("projectId"),marker.getString("sourceId"));require(id.operation==input.getString("operation") && id.mode==marker.getString("mode") && id.recordId==marker.getString("recordId"));return OperationSnagSources.selected(id,input.getJSONObject("target"))}
    fun same(a:OperationSnagSources.Selection,b:OperationSnagSources.Selection)=a.projectId==b.projectId && a.mode==b.mode && a.recordId==b.recordId
    fun acknowledged(receipt:JSONObject,target:OperationSnagSources.Selection,original:OperationSnagSources.Selection):Long=if(same(target,original))original.version else -1
    data class Evidence(val pending:Boolean=false,val acknowledgedVersion:Long=-1)
    fun evidence(queue:JSONObject,target:OperationSnagSources.Selection,exclude:String?=null,input:JSONObject?=null,independent:(JSONObject)->Boolean={false}):Evidence {
        var held=false;var acknowledged=-1L
        for(row in rows(queue.optJSONArray("rows"))) {if(row.optString("key")==exclude)continue;if(!(marked(row)||snag(row)||legacy(row)))continue
            val project=row.optJSONObject("input")?.optString("projectId");if(OperationSnagSources.uuid(project?:"") && project!=target.projectId)continue
            if(legacy(row))continue // Independently proven legacy scope is handled by the snag interlock.
            if(!marked(row)||!independent(row)) {held=true;continue}
            val other=target(row);if(row.optString("state")=="done")acknowledged=maxOf(acknowledged,acknowledged(row.getJSONObject("receipt"),target,other)) else if(same(other,target))held=true
        };return Evidence(held,acknowledged)
    }
    fun legacyEdits(owner:String,all:JSONObject):JSONObject {val out=JSONObject();for(key in all.keys().asSequence()) {val body=all.optJSONObject(key)?.optJSONObject("body");if(key.startsWith("$owner:cmd_snag:") || OperationSnagSources.operations.any {key.startsWith("$owner:cmd_op_$it:")} || body?.optString("scope")==owner && legacyEdit(body.optString("kind")))out.put(key,all.get(key))};return out}
    fun legacyEditEvidence(owner:String,target:OperationSnagSources.Selection,all:JSONObject):Evidence {val edits=legacyEdits(owner,all);for(k in edits.keys().asSequence()) {val unrelated=runCatching {val original=OperationSnagLegacyEdits.original(owner,k,edits.getJSONObject(k));original.projectId!=null && original.projectId!=target.projectId}.getOrDefault(false);if(!unrelated)return Evidence(true)};return Evidence()}
    fun merge(prior:JSONArray,incoming:JSONArray,allows:(JSONObject)->Boolean,bundled:Boolean):JSONArray {val old=rows(prior).associateBy {it.getString("key")};fun protected(row:JSONObject)=marked(row)||snag(row)||legacy(row)
        for(row in rows(incoming)) {val previous=old[row.getString("key")];if(protected(row)||previous?.let(::protected)==true)require(previous!=null && exact(previous,row)) {"Snag commands use their retained original controls."}}
        val result=OperationStockCommands.merge(prior,incoming,allows,bundled);val ids=rows(result).map {it.getString("key")}.toSet();for(row in old.values)if(protected(row) && (row.optString("state")!="done" || legacy(row)) && row.getString("key") !in ids)result.put(row);require(result.length()<=250);return result
    }
    private fun witness(value:JSONObject):JSONObject {
        require(OperationSnagSources.fields(value)==setOf("nonce","inputsText") && OperationSnagSources.generation(value.optString("nonce")))
        val raw=OperationPlanSnapshots.text(value.opt("inputsText"),128,false);require(raw.toByteArray(Charsets.UTF_8).size<=128)
        val parser=JSONTokener(raw);val input=parser.nextValue();require(input is JSONObject && parser.nextClean()==0.toChar() && OperationSnagSources.fields(input)==setOf("post_handover") && input.opt("post_handover") is Boolean);return input
    }
    fun receiptEnvelope(owner:String,input:JSONObject,submission:String,value:JSONObject):Boolean=runCatching {
        require(OperationSnagSources.owner(owner) && OperationSnagSources.uuid(submission));val target=originalTarget(input);val op=input.getString("operation")
        require(OperationSnagSources.fields(value)==setOf("ok","operation","projectId","target","values","submissionId","result") && value.opt("ok")==true && value.optString("submissionId")==submission && listOf("operation","projectId","target","values").all {exact(input.get(it),value.get(it))})
        val result=value.getJSONObject("result");require(OperationSnagSources.fields(result)==setOf("entity","id","version","status","record","postHandoverCommitment","postHandoverWitness") && result.optString("entity")=="project_snags" && OperationSnagSources.uuid(result.optString("id")))
        val row=OperationSnagRecords.record(result.getJSONObject("record"));require(row.getString("id")==result.getString("id") && row.getLong("version")==target.getLong("version")+1 && exact(row.get("version"),result.get("version")) && row.getString("status")==result.getString("status") && row.getString("organization_id")==owner.substringAfter(':') && row.getString("project_id")==input.getString("projectId"))
        if(op==OperationSnagSources.CREATE) {require(row.getString("created_by")==owner.substringBefore(':') && row.getString("status")=="open" && row.getString("created_at")==row.getString("updated_at"));OperationSnagSources.commitment(result.getJSONObject("postHandoverCommitment"));witness(result.getJSONObject("postHandoverWitness"))}
        else require(row.getString("id")==target.getString("snagId") && result.isNull("postHandoverCommitment") && result.isNull("postHandoverWitness"))
        require(OperationPlanSnapshots.compactBytes(value)<=OperationSnagSources.MAX_RETAINED_BYTES);true
    }.getOrDefault(false)
    fun receipt(owner:String,input:JSONObject,submission:String,value:JSONObject,source:JSONObject):Boolean=runCatching {
        require(receiptEnvelope(owner,input,submission,value));val s=OperationSnagSources.source(source);val op=input.getString("operation");val values=input.getJSONObject("values");val public=input.getJSONObject("target");require(s.getString("organizationId")==owner.substringAfter(':') && s.getString("actorId")==owner.substringBefore(':') && s.getString("projectId")==input.getString("projectId") && s.getString("operation")==op && exact(s.getJSONObject("target"),public));val canonical=canonicalInput(input)
        val result=value.getJSONObject("result");val actual=result.getJSONObject("record");val expected:JSONObject
        if(op==OperationSnagSources.CREATE) {
            val proof=result.getJSONObject("postHandoverWitness");val commitment=s.getJSONObject("base").getJSONObject("postHandoverCommitment");require(exact(result.getJSONObject("postHandoverCommitment"),commitment) && LocalWork.digest("operation-snag-post-handover-v1\n"+proof.getString("nonce")+"\n"+proof.getString("inputsText"))==commitment.getString("sha256"));val disclosed=witness(proof)
            expected=JSONObject().put("organization_id",owner.substringAfter(':')).put("project_id",input.getString("projectId")).put("title",canonical.getString("title")).put("description",values.getString("description")).put("priority",values.getString("priority")).put("status","open").put("version",1).put("created_by",owner.substringBefore(':')).put("resolution","").put("verification","").put("post_handover",disclosed.getBoolean("post_handover"))
            for(k in listOf("area_id","task_id","inspection_id","assigned_to","vendor_id","due_date"))expected.put(k,JSONObject.NULL)
        } else {
            expected=copy(s.getJSONObject("record")).put("version",public.getLong("version")+1).put("status",if(op==OperationSnagSources.ASSIGN)"assigned" else op.removePrefix("snag_"));expected.remove("updated_at")
            if(op==OperationSnagSources.ASSIGN)for(k in listOf("assigned_to","vendor_id"))expected.put(k,values.getString(k).takeIf {it.isNotEmpty()}?.lowercase()?:JSONObject.NULL)
            else for(k in listOf("resolution","verification"))if(values.getString(k).isNotEmpty())expected.put(k,values.getString(k))
        }
        require(expected.keys().asSequence().all {exact(expected.get(it),actual.get(it))});true
    }.getOrDefault(false)
}
