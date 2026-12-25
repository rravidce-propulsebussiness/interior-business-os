package com.propulse.businessos.hybrid

import java.math.BigDecimal
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/** Exact raw stock originals, canonical writer admission and full public effects.
 * Private cost/count/request rows remain outside the retained public receipt. */
internal object OperationStockCommands {
    private const val ADMISSION="11111111-1111-4111-8111-111111111111"
    private fun copy(value:JSONObject)=OperationStockSources.copy(value)
    private fun exact(a:Any?,b:Any?)=OperationStockSources.exact(a,b)
    private fun rows(value:JSONArray?)=(0 until (value?.length()?:0)).map {value!!.getJSONObject(it)}
    private val references=linkedSetOf("area_id","task_id","work_package_id","estimate_line_id","movement_date")
    fun fields(operation:String):Set<String> {
        require(operation in OperationStockSources.operations);val common=linkedSetOf("project_id","reason")
        if(operation==OperationStockSources.REVERSAL)return common+"original_transaction_id"
        val fields=common+references
        if(operation==OperationStockSources.PURCHASE)return fields+setOf("receipt_item_id","destination_location_id")
        val outgoing=fields+setOf("lot_id","source_location_id",if(operation==OperationStockSources.COUNT)"physical_quantity" else "quantity")
        return outgoing+when(operation) {OperationStockSources.TRANSFER->setOf("destination_location_id");OperationStockSources.ISSUE->setOf("destination_location_id","request_item_id","received_by");OperationStockSources.RETURN->setOf("destination_location_id","original_transaction_id");else->emptySet()}
    }
    fun validateValues(operation:String,values:JSONObject) {
        require(OperationStockSources.fields(values)==fields(operation))
        for(field in fields(operation))require(values.opt(field) is String && values.getString(field).length<=if(field in setOf("reason","received_by"))32768 else 128)
        require(OperationPlanSnapshots.compactBytes(values)<=OperationStockSources.MAX_ORIGINAL_BYTES)
    }
    fun scope(input:JSONObject):OperationStockSources.Scope {require(input.has("projectId"));return OperationStockSources.Scope(if(input.isNull("projectId"))null else input.getString("projectId"))}
    fun originalTarget(input:JSONObject):JSONObject {
        require(OperationStockSources.fields(input)==setOf("operation","projectId","target","values"));val scope=scope(input);val operation=input.getString("operation");require(scope.projectId!=null || operation in OperationStockSources.companyOperations)
        val target=OperationStockSources.target(operation,input.getJSONObject("target"));validateValues(operation,input.getJSONObject("values"));require(OperationPlanSnapshots.compactBytes(input)<=OperationStockSources.MAX_ORIGINAL_BYTES);return target
    }
    fun original(input:JSONObject)=runCatching {originalTarget(input);true}.getOrDefault(false)
    fun original(target:OperationStockSources.Selection,values:JSONObject)=JSONObject().put("operation",target.operation).put("projectId",target.projectId?:JSONObject.NULL).put("target",target.publicJson()).put("values",copy(values)).also(::originalTarget)
    fun canonicalInput(command:JSONObject,submission:String=ADMISSION):JSONObject {
        require(OperationStockSources.uuid(submission));val target=originalTarget(command);val operation=command.getString("operation");val raw=command.getJSONObject("values");val scope=scope(command)
        require(fields(operation).all {ProjectStageQcSources.unicode(raw.getString(it))})
        require(if(scope.projectId==null)raw.getString("project_id").isEmpty() else OperationStockSources.rawUuid(raw.getString("project_id")) && raw.getString("project_id").lowercase()==scope.projectId)
        val reason=raw.getString("reason").trim(' ');require(reason.codePointCount(0,reason.length) in 3..3000)
        val input=JSONObject().put("idempotency_key",submission).put("reason",raw.getString("reason"));if(scope.projectId!=null)input.put("project_id",raw.getString("project_id"))
        val selection=target.getJSONObject("selection")
        for(role in OperationStockFragments.selectedRoles(operation)-"sourceBalance") {
            val field=OperationStockFragments.rawReferences.getValue(role);val value=raw.getString(field);val selected=selection.optJSONObject(role)
            if(value.isEmpty())require(role in OperationStockFragments.optional && selected==null)
            else {require(OperationStockSources.rawUuid(value) && selected?.getString("id")==value.lowercase() && (scope.projectId!=null || role !in OperationStockFragments.optional));input.put(field,value)}
        }
        if(raw.has("movement_date") && raw.getString("movement_date").isNotEmpty()) {require(OperationPlanCommands.date(raw.getString("movement_date")));input.put("movement_date",raw.getString("movement_date"))}
        if(raw.has("quantity")) {val value=OperationStockRecords.decimal(raw.get("quantity"),financeRange=true,nonzero=true);require(operation==OperationStockSources.ADJUSTMENT || value.toBigDecimal().signum()>0);input.put("quantity",value)}
        if(raw.has("physical_quantity"))input.put("physical_quantity",OperationStockRecords.decimal(raw.get("physical_quantity"),financeRange=true,nonnegative=true))
        if(raw.has("received_by") && raw.getString("received_by").isNotEmpty())input.put("received_by",raw.getString("received_by"))
        require(OperationInspectionCommands.jsonbBytes(input)<=OperationStockSources.MAX_CANONICAL_BYTES);return input
    }
    fun valid(input:JSONObject)=runCatching {canonicalInput(input);true}.getOrDefault(false)
    fun derive(target:OperationStockSources.Selection,values:JSONObject)=original(target,values).also {canonicalInput(it)}
    fun submission(identity:OperationStockSources.Identity,values:JSONObject,review:JSONObject?)=OperationStockSources.submission(identity,review,values)
    fun sourceQuantity(source:JSONObject,values:JSONObject):BigDecimal {
        val fragments=source.getJSONObject("fragments")
        return when(source.getString("operation")) {OperationStockSources.PURCHASE->OperationStockRecords.number(fragments.getJSONObject("receipt").getJSONObject("body").getString("acceptedQuantity"));OperationStockSources.REVERSAL->error("A reversal uses its exact original movement set");OperationStockSources.COUNT->OperationStockRecords.number(values.getString("physical_quantity"))-balance(fragments);else->OperationStockRecords.number(values.getString("quantity"))}
    }
    private fun balance(fragments:JSONObject):BigDecimal {val balance=fragments.optJSONObject("sourceBalance");return if(balance?.optString("kind")=="known")OperationStockRecords.number(balance.getJSONObject("fragment").getJSONObject("body").getString("quantity")) else BigDecimal.ZERO}
    fun validateSubmission(target:OperationStockSources.Selection,values:JSONObject,source:JSONObject) {
        canonicalInput(original(target,values));val s=OperationStockSources.source(source);val review=copy(s);review.remove("target")
        require(s.getString("operation")==target.operation && exact(s.get("projectId"),target.projectId?:JSONObject.NULL) && exact(s.getJSONObject("target"),target.publicJson()) && exact(s,OperationStockSources.compose(target.identity,review,values)))
        if(target.operation==OperationStockSources.REVERSAL)return
        val fragments=s.getJSONObject("fragments");val src=fragments.optJSONObject("source")?.getJSONObject("body")?.getJSONObject("record");val dst=fragments.optJSONObject("destination")?.getJSONObject("body")?.getJSONObject("record")
        require(src==null || dst==null || src.getString("id")!=dst.getString("id"))
        if(target.operation==OperationStockSources.TRANSFER)require(src!=null && src.isNull("site_project_id") && dst!=null && dst.getString("kind")!="project_site")
        if(target.operation in OperationStockSources.usageOperations+OperationStockSources.RETURN)require(target.projectId!=null && src?.optString("site_project_id")==target.projectId)
        val lot=fragments.optJSONObject("lot")?.getJSONObject("body")?.getJSONObject("record");val receipt=fragments.optJSONObject("receipt")?.getJSONObject("body")
        val variant=lot?.getString("variant_id")?:receipt?.getString("variantId");val unit=lot?.getString("unit")?:receipt?.getString("unit")
        fragments.optJSONObject("estimateLine")?.getJSONObject("body")?.let {require(it.opt("variantId")==variant && it.getString("purchaseUnit")==unit)}
        val quantity=sourceQuantity(s,values);if(quantity.signum()!=0)OperationStockRecords.decimal(OperationStockRecords.normalized(quantity),financeRange=true,nonzero=true)
        val withdrawal=when(target.operation) {OperationStockSources.ADJUSTMENT,OperationStockSources.COUNT->if(quantity.signum()<0)quantity.negate() else BigDecimal.ZERO;OperationStockSources.PURCHASE->BigDecimal.ZERO;else->quantity};require(withdrawal<=balance(fragments))
        if(target.operation==OperationStockSources.ISSUE) {val request=fragments.getJSONObject("requestItem").getJSONObject("body");require(request.getString("projectId")==target.projectId && request.getString("sourceLocationId")==src?.getString("id") && request.getString("destinationLocationId")==dst?.getString("id") && request.getString("variantId")==variant && request.getString("unit")==unit && dst?.optString("site_project_id")==target.projectId && quantity<=OperationStockRecords.number(request.getString("remainingQuantity")))}
        if(target.operation==OperationStockSources.RETURN) {val prior=fragments.getJSONObject("originalIssue").getJSONObject("body");val record=prior.getJSONObject("record");val issued=rows(prior.getJSONArray("movements")).singleOrNull {it.getString("lot_id")==lot?.getString("id") && it.getString("location_id")==src?.getString("id")};val returned=rows(prior.getJSONArray("returns")).singleOrNull {it.getString("lotId")==lot?.getString("id")};require(record.optString("project_id")==target.projectId && record.optString("destination_location_id")==src?.getString("id") && record.optString("source_location_id")==dst?.getString("id") && issued!=null && quantity+(returned?.let {OperationStockRecords.number(it.getString("quantity"))}?:BigDecimal.ZERO)<=OperationStockRecords.number(issued.getString("quantity")))}
    }
    fun requiredFields(values:JSONObject,operation:String)=operation!=OperationStockSources.ISSUE || values.getString("received_by").isNotEmpty()
    fun marked(row:JSONObject)=row.has("operationStock")
    fun stock(row:JSONObject)=row.optString("kind")=="site" && row.optJSONObject("input")?.let {it.optString("operation") in OperationStockSources.operations || it.optString("action") in OperationStockSources.operations}==true
    fun legacy(row:JSONObject)=row.optString("kind") in setOf("record","operation") && row.optJSONObject("input")?.let {input->val command=if(row.optString("kind")=="operation")input else input.optJSONObject("values");(row.optString("kind")=="operation" || input.optString("section") in setOf("operations","operation_stock")) && (command?.optString("action") in OperationStockSources.operations || command?.optString("operation") in OperationStockSources.operations)}==true
    fun legacyEdit(kind:String)=kind=="cmd_stock" || kind in OperationStockSources.operations.map {"cmd_op_$it"}
    fun genericAllowed(row:JSONObject,bundled:Boolean)=!marked(row) && !stock(row) && !legacy(row)
    fun envelope(owner:String,input:JSONObject,submission:String,receiptOnly:Boolean):JSONObject {require(OperationStockSources.owner(owner) && OperationStockSources.uuid(submission) && if(receiptOnly)original(input) else runCatching {canonicalInput(input,submission);true}.getOrDefault(false));return JSONObject().put("owner",owner).put("kind",if(receiptOnly)"operation-stock-receipt" else "operation-stock").put("input",copy(input)).put("submissionId",submission)}
    fun target(row:JSONObject):OperationStockSources.Selection {val input=row.getJSONObject("input");originalTarget(input);val marker=row.getJSONObject("operationStock");val id=OperationStockSources.locator(scope(input),marker.getString("sourceId"));require(id.operation==input.getString("operation") && id.mode==marker.getString("mode") && id.recordId==marker.getString("recordId"));return OperationStockSources.selected(id,input.getJSONObject("target"))}
    fun same(a:OperationStockSources.Selection,b:OperationStockSources.Selection)=a.identity==b.identity
    data class Evidence(val pending:Boolean=false,val acknowledged:Boolean=false)
    fun evidence(queue:JSONObject,target:OperationStockSources.Selection,exclude:String?=null,input:JSONObject?=null,independent:(JSONObject)->Boolean={false}):Evidence {
        var pending=false;var acknowledged=false
        for(row in rows(queue.optJSONArray("rows"))) {if(row.optString("key")==exclude || !(marked(row)||stock(row)||legacy(row)))continue
            if(legacy(row))continue // The resource/legacy interlock verifies its original scope separately.
            if(!marked(row)||!independent(row)) {pending=true;continue}
            val other=target(row);if(same(other,target)) {if(row.optString("state")=="done")acknowledged=true else pending=true}
        }
        return Evidence(pending,acknowledged)
    }
    fun legacyEdits(owner:String,all:JSONObject):JSONObject {val result=JSONObject();for(key in all.keys().asSequence()) {val body=all.optJSONObject(key)?.optJSONObject("body");if(key.startsWith("$owner:cmd_stock:") || OperationStockSources.operations.any {key.startsWith("$owner:cmd_op_$it:")} || body?.optString("scope")==owner && legacyEdit(body.optString("kind")))result.put(key,all.get(key))};return result}
    fun merge(prior:JSONArray,incoming:JSONArray,allows:(JSONObject)->Boolean,bundled:Boolean):JSONArray {
        val old=rows(prior).associateBy {it.getString("key")};fun protected(row:JSONObject)=marked(row)||stock(row)||legacy(row)
        for(row in rows(incoming)) {val previous=old[row.getString("key")];if(protected(row)||previous?.let(::protected)==true)require(previous!=null && exact(previous,row)) {"Stock commands use their retained original controls."}}
        val result=OperationInspectionCommands.merge(prior,incoming,allows,bundled);val ids=rows(result).map {it.getString("key")}.toSet();for(row in old.values)if(protected(row) && (row.optString("state")!="done" || legacy(row)) && row.getString("key") !in ids)result.put(row);require(result.length()<=250);return result
    }
    private fun witness(value:JSONObject):JSONObject {
        require(OperationStockSources.fields(value)==setOf("nonce","inputsText") && OperationStockSources.generation(value.optString("nonce")))
        val text=OperationStockRecords.text(value.opt("inputsText"),OperationStockSources.MAX_RETAINED_BYTES.toInt());require(text.toByteArray(Charsets.UTF_8).size<=OperationStockSources.MAX_RETAINED_BYTES)
        val parser=JSONTokener(text);val inputs=parser.nextValue();require(inputs is JSONObject && parser.nextClean()==0.toChar());return OperationStockRecords.documentInputs(inputs)
    }
    fun receiptEnvelope(owner:String,input:JSONObject,submission:String,value:JSONObject):Boolean=runCatching {
        require(OperationStockSources.owner(owner) && OperationStockSources.uuid(submission));originalTarget(input)
        require(OperationStockSources.fields(value)==setOf("ok","operation","projectId","target","values","submissionId","result") && value.opt("ok")==true && value.optString("submissionId")==submission && listOf("operation","projectId","target","values").all {exact(input.get(it),value.get(it))})
        val result=value.getJSONObject("result");require(OperationStockSources.fields(result)==setOf("entity","id","kind","record","movements","effects","documentCommitment","documentWitness") && result.optString("entity")=="inventory_transactions" && OperationStockSources.uuid(result.optString("id")))
        val record=OperationStockRecords.record(result.getJSONObject("record"));val movements=OperationStockRecords.movements(result.getJSONArray("movements"))
        require(record.getString("id")==result.getString("id") && record.getString("kind")==result.getString("kind") && record.getString("kind")==input.getString("operation").removePrefix("stock_") && exact(record.get("project_id"),input.get("projectId")) && record.getString("idempotency_key")==submission && record.getLong("version")==1L && record.getString("created_at")==record.getString("updated_at") && record.getString("organization_id")==owner.substringAfter(':') && record.optString("created_by")==owner.substringBefore(':') && OperationStockRecords.movementOwner(record,movements))
        for(movement in rows(movements))require(movement.getLong("version")==1L && listOf("created_by","created_at","updated_at").all {exact(movement.get(it),record.get(it))})
        val effects=result.getJSONObject("effects");require(OperationStockSources.fields(effects)==setOf("lotCreated","privateCostCreated","countRecorded","requestRefreshed") && OperationStockSources.fields(effects).all {effects.get(it) is Boolean})
        if(input.getString("operation")==OperationStockSources.REVERSAL)require(result.isNull("documentCommitment") && result.isNull("documentWitness")) else {OperationStockSources.commitment(result.getJSONObject("documentCommitment"));witness(result.getJSONObject("documentWitness"))}
        require(OperationPlanSnapshots.compactBytes(value)<=OperationStockSources.MAX_RETAINED_BYTES);true
    }.getOrDefault(false)
    private fun effects(purchase:Boolean=false,count:Boolean=false,request:Boolean=false)=JSONObject().put("lotCreated",purchase).put("privateCostCreated",purchase).put("countRecorded",count).put("requestRefreshed",request)
    private fun movement(lot:String,location:String,quantity:BigDecimal)=JSONObject().put("lotId",lot).put("locationId",location).put("quantity",OperationStockRecords.normalized(quantity))
    private fun movementEffects(actual:JSONArray,expected:List<JSONObject>):Boolean {
        fun sorted(values:List<JSONObject>)=JSONArray(values.sortedBy {it.getString("lotId")+":"+it.getString("locationId")})
        return exact(sorted(rows(actual).map {JSONObject().put("lotId",it.getString("lot_id")).put("locationId",it.getString("location_id")).put("quantity",it.getString("quantity"))}),sorted(expected))
    }
    fun receipt(owner:String,input:JSONObject,submission:String,value:JSONObject,source:JSONObject):Boolean=runCatching {
        require(receiptEnvelope(owner,input,submission,value));val s=OperationStockSources.source(source);val operation=input.getString("operation");val raw=input.getJSONObject("values");val identity=OperationStockSources.Identity(operation,scope(input).projectId,OperationStockSources.CREATION,ADMISSION);val target=OperationStockSources.selected(identity,input.getJSONObject("target"));validateSubmission(target,raw,s)
        require(s.getString("organizationId")==owner.substringAfter(':') && s.getString("actorId")==owner.substringBefore(':'))
        val canonical=canonicalInput(input,submission);val result=value.getJSONObject("result");val record=result.getJSONObject("record");val reason=raw.getString("reason").trim(' ');val selected=input.getJSONObject("target").getJSONObject("selection");val fragments=s.getJSONObject("fragments")
        require(record.getString("reason")==reason && record.getString("number").isNotEmpty() && record.getString("id")!=submission)
        if(operation==OperationStockSources.REVERSAL) {
            val prior=fragments.getJSONObject("original").getJSONObject("body");val original=prior.getJSONObject("record")
            require(record.getString("original_transaction_id")==selected.getJSONObject("original").getString("id") && listOf("request_item_id","area_id","task_id","work_package_id","estimate_line_id").all(record::isNull) && record.getString("received_by").isEmpty())
            require(exact(record.get("source_location_id"),original.get("destination_location_id")) && exact(record.get("destination_location_id"),original.get("source_location_id")))
            val document=copy(original.getJSONObject("document_snapshot")).put("number",record.getString("number")).put("kind","reversal").put("reason",reason).put("date",record.getString("movement_date"))
            require(exact(document,record.getJSONObject("document_snapshot")) && movementEffects(result.getJSONArray("movements"),rows(prior.getJSONArray("movements")).map {movement(it.getString("lot_id"),it.getString("location_id"),OperationStockRecords.number(it.getString("quantity")).negate())}) && exact(result.getJSONObject("effects"),effects(request=!original.isNull("request_item_id"))))
            return@runCatching true
        }
        val sourceId=selected.optJSONObject("source")?.getString("id");val destinationId=selected.optJSONObject("destination")?.getString("id")
        for((field,role) in listOf("source_location_id" to "source","destination_location_id" to "destination","request_item_id" to "requestItem","original_transaction_id" to "originalIssue","area_id" to "area","task_id" to "task","work_package_id" to "package","estimate_line_id" to "estimateLine"))require(exact(record.get(field),selected.optJSONObject(role)?.getString("id")?:JSONObject.NULL))
        require(record.getString("received_by")==canonical.optString("received_by","") && (raw.getString("movement_date").isEmpty() || record.getString("movement_date")==raw.getString("movement_date")))
        require(exact(result.getJSONObject("effects"),effects(operation==OperationStockSources.PURCHASE,operation==OperationStockSources.COUNT,operation==OperationStockSources.ISSUE)))
        val commitment=result.getJSONObject("documentCommitment");val witness=result.getJSONObject("documentWitness");require(exact(commitment,s.getJSONObject("base").getJSONObject("documentCommitment")) && LocalWork.digest("operation-stock-document-v1\n"+witness.getString("nonce")+"\n"+witness.getString("inputsText"))==commitment.getString("sha256"))
        val inputs=witness(witness);val lot=fragments.optJSONObject("lot")?.getJSONObject("body")?.getJSONObject("record");val receipt=fragments.optJSONObject("receipt")?.getJSONObject("body");val quantity=sourceQuantity(s,raw)
        val document=copy(inputs.getJSONObject("header")).put("number",record.getString("number")).put("kind",record.getString("kind")).put("date",record.getString("movement_date")).put("material",lot?.getString("label")?:receipt!!.getString("label")).put("quantity",OperationStockRecords.normalized(quantity.abs())).put("unit",lot?.getString("unit")?:receipt!!.getString("unit")).put("source",fragments.optJSONObject("source")?.getJSONObject("body")?.getJSONObject("record")?.getString("name")?:JSONObject.NULL).put("destination",fragments.optJSONObject("destination")?.getJSONObject("body")?.getJSONObject("record")?.getString("name")?:JSONObject.NULL).put("reason",reason).put("issued_by",inputs.get("issuedBy")).put("received_by",record.getString("received_by"))
        require(exact(document,record.getJSONObject("document_snapshot")))
        val lotId=selected.optJSONObject("lot")?.getString("id")?:result.getJSONArray("movements").optJSONObject(0)?.getString("lot_id");require(lotId!=null)
        val movements=mutableListOf<JSONObject>();if(quantity.signum()!=0) {if(sourceId!=null)movements.add(movement(lotId,sourceId,if(operation in setOf(OperationStockSources.ADJUSTMENT,OperationStockSources.COUNT))quantity else quantity.negate()));if(destinationId!=null)movements.add(movement(lotId,destinationId,quantity))}
        require(movementEffects(result.getJSONArray("movements"),movements));true
    }.getOrDefault(false)
}
