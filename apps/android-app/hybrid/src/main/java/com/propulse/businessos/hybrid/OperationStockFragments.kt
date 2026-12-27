package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject

/** Server-selected references and sparse balance seals. A missing known pair
 * proves zero only through its complete per-lot inventory fragment. */
internal object OperationStockFragments {
    val categories=listOf("receipts","lots","locations","requestItems","issues","reversals","areas","tasks","packages","estimateLines","balances","balanceInventories")
    val kinds=listOf("receipt","lot","location","request_item","original_issue","reversal","area","task","package","estimate_line","balance","balance_inventory")
    val roles=listOf("receipt","lot","source","destination","requestItem","originalIssue","original","area","task","package","estimateLine","sourceBalance")
    val roleKinds=mapOf("receipt" to "receipt","lot" to "lot","source" to "location","destination" to "location","requestItem" to "request_item","originalIssue" to "original_issue","original" to "reversal","area" to "area","task" to "task","package" to "package","estimateLine" to "estimate_line")
    val rawReferences=mapOf("receipt" to "receipt_item_id","lot" to "lot_id","source" to "source_location_id","destination" to "destination_location_id","requestItem" to "request_item_id","originalIssue" to "original_transaction_id","original" to "original_transaction_id","area" to "area_id","task" to "task_id","package" to "work_package_id","estimateLine" to "estimate_line_id")
    val optional=setOf("area","task","package","estimateLine")
    private fun fields(v:JSONObject)=OperationStockSources.fields(v)
    private fun copy(v:JSONObject)=OperationStockSources.copy(v)
    private fun exact(a:Any?,b:Any?)=OperationStockSources.exact(a,b)
    private fun uuid(v:Any?)=OperationStockRecords.uuid(v)
    private fun token(v:Any?)=OperationStockSources.token(v)
    private fun text(v:Any?)=OperationStockRecords.text(v)
    fun rows(a:JSONArray)=(0 until a.length()).map(a::getJSONObject)
    fun proof(kind:String,v:JSONObject):JSONObject {
        require(kind in kinds && fields(v)==setOf("kind","id","version","context")+if(kind=="balance")setOf("lotId","locationId") else emptySet())
        require(v.optString("kind")==kind);uuid(v.opt("id"));token(v.opt("context"))
        if(kind in setOf("receipt","estimate_line","balance","balance_inventory"))require(v.isNull("version")) else OperationStockRecords.version(v.opt("version"))
        if(kind=="balance") {uuid(v.opt("lotId"));uuid(v.opt("locationId"))};return copy(v)
    }
    fun balanceSelection(v:JSONObject):JSONObject {
        when(v.optString("kind")) {
            "known"->{require(fields(v)==setOf("kind","proof"));proof("balance",v.getJSONObject("proof"))}
            "absent"->{require(fields(v)==setOf("kind","lotId","locationId","inventory"));uuid(v.opt("lotId"));uuid(v.opt("locationId"));val inventory=proof("balance_inventory",v.getJSONObject("inventory"));require(inventory.getString("id")==v.getString("lotId"))}
            else->error("Unknown stock balance selection")
        }
        return copy(v)
    }
    fun balanceLot(v:JSONObject)=if(v.getString("kind")=="known")v.getJSONObject("proof").getString("lotId") else v.getString("lotId")
    fun balanceLocation(v:JSONObject)=if(v.getString("kind")=="known")v.getJSONObject("proof").getString("locationId") else v.getString("locationId")
    fun selectedRoles(operation:String):Set<String> {
        require(operation in OperationStockSources.operations)
        if(operation==OperationStockSources.REVERSAL)return setOf("original")
        if(operation==OperationStockSources.PURCHASE)return optional+setOf("receipt","destination")
        return optional+setOf("lot","source","sourceBalance")+(if(operation in setOf(OperationStockSources.TRANSFER,OperationStockSources.ISSUE,OperationStockSources.RETURN))setOf("destination") else emptySet())+
            when(operation) {OperationStockSources.ISSUE->setOf("requestItem");OperationStockSources.RETURN->setOf("originalIssue");else->emptySet()}
    }
    fun selection(operation:String,v:JSONObject):JSONObject {
        val names=selectedRoles(operation);require(fields(v)==names+"operation" && v.optString("operation")==operation)
        for(name in names)if(v.isNull(name))require(name in optional) else if(name=="sourceBalance")balanceSelection(v.getJSONObject(name)) else proof(roleKinds.getValue(name),v.getJSONObject(name))
        if("sourceBalance" in names)require(balanceLot(v.getJSONObject("sourceBalance"))==v.getJSONObject("lot").getString("id") && balanceLocation(v.getJSONObject("sourceBalance"))==v.getJSONObject("source").getString("id"))
        return copy(v)
    }
    fun fragment(kind:String,v:JSONObject):JSONObject {
        require(fields(v)==setOf("baseContext","proof","eligible","body") && v.opt("eligible")==true);token(v.opt("baseContext"));val proof=proof(kind,v.getJSONObject("proof"));val body=v.getJSONObject("body")
        when(kind) {
            "receipt"->{
                require(fields(body)==setOf("receiptId","receiptNumber","projectId","poId","poItemId","variantId","unit","label","acceptedQuantity","unposted") && body.opt("unposted")==true)
                for(field in listOf("receiptId","projectId","poId","poItemId","variantId"))uuid(body.opt(field))
                for(field in listOf("receiptNumber","unit","label"))text(body.opt(field));OperationStockRecords.decimal(body.opt("acceptedQuantity"),financeRange=true,positive=true)
            }
            "lot","location"->{
                require(fields(body)==setOf("record"));val record=if(kind=="lot")OperationStockRecords.lot(body.getJSONObject("record")) else OperationStockRecords.location(body.getJSONObject("record"))
                require(record.getString("id")==proof.getString("id") && record.getLong("version")==proof.getLong("version"));if(kind=="location")require(record.getBoolean("active"))
            }
            "request_item"->{
                require(fields(body)==setOf("requestId","requestNumber","requestVersion","status","projectId","sourceLocationId","destinationLocationId","variantId","unit","quantity","approvedQuantity","issuedQuantity","remainingQuantity"))
                for(field in listOf("requestId","projectId","sourceLocationId","destinationLocationId","variantId"))uuid(body.opt(field))
                OperationStockRecords.version(body.opt("requestVersion"));text(body.opt("requestNumber"));text(body.opt("unit"));require(body.optString("status") in setOf("approved","partially_issued"))
                OperationStockRecords.decimal(body.opt("quantity"),financeRange=true,positive=true);OperationStockRecords.decimal(body.opt("approvedQuantity"),nonnegative=true)
                for(field in listOf("issuedQuantity","remainingQuantity"))OperationStockRecords.decimal(body.opt(field),nonnegative=true,canonical=true)
                fun n(field:String)=OperationStockRecords.number(body.getString(field))
                require(n("approvedQuantity")<=n("quantity") && n("remainingQuantity").compareTo(n("approvedQuantity")-n("issuedQuantity"))==0)
            }
            "original_issue"->{
                require(fields(body)==setOf("record","movements","unreversed","returns") && body.opt("unreversed")==true)
                val record=OperationStockRecords.record(body.getJSONObject("record"));val movements=OperationStockRecords.movements(body.getJSONArray("movements"))
                require(record.getString("kind")=="issue_to_site" && record.getString("id")==proof.getString("id") && record.getLong("version")==proof.getLong("version") && OperationStockRecords.movementOwner(record,movements))
                val returns=body.getJSONArray("returns");require(returns.length()<=OperationStockSources.MAX_MOVEMENTS);val seen=mutableSetOf<String>()
                for(row in rows(returns)) {require(fields(row)==setOf("lotId","quantity"));require(seen.add(uuid(row.opt("lotId"))));OperationStockRecords.decimal(row.opt("quantity"),nonnegative=true,canonical=true)}
            }
            "balance"->{
                require(fields(body)==setOf("lotId","locationId","quantity"));uuid(body.opt("lotId"));uuid(body.opt("locationId"));OperationStockRecords.decimal(body.opt("quantity"),nonnegative=true,canonical=true)
                require(proof.getString("lotId")==body.getString("lotId") && proof.getString("locationId")==body.getString("locationId"))
            }
            "balance_inventory"->{
                require(fields(body)==setOf("lotId","complete","knownLocationIds") && body.opt("complete")==true);uuid(body.opt("lotId"));require(proof.getString("id")==body.getString("lotId"))
                val locations=body.getJSONArray("knownLocationIds");require(locations.length()<=OperationStockSources.MAX_CHOICES);val ids=(0 until locations.length()).map {uuid(locations.get(it))}
                require(ids==ids.distinct().sorted())
            }
            "reversal"->{
                require(fields(body)==setOf("record","movements","unreversed","noUnreversedReturns","locations","withdrawals") && body.opt("unreversed")==true && body.opt("noUnreversedReturns")==true)
                val record=OperationStockRecords.record(body.getJSONObject("record"));val movements=OperationStockRecords.movements(body.getJSONArray("movements"))
                require(record.getString("kind")!="reversal" && record.getString("id")==proof.getString("id") && record.getLong("version")==proof.getLong("version") && OperationStockRecords.movementOwner(record,movements))
                val locations=rows(body.getJSONArray("locations")).map {fragment("location",it)};val withdrawals=rows(body.getJSONArray("withdrawals")).map {fragment("balance",it)}
                require(locations.size<=OperationStockSources.MAX_MOVEMENTS && withdrawals.size<=OperationStockSources.MAX_MOVEMENTS)
                val ids=locations.map {it.getJSONObject("proof").getString("id")};require(ids.distinct().size==ids.size && ids.sorted()==rows(movements).map {it.getString("location_id")}.distinct().sorted())
                for(location in locations) {val row=location.getJSONObject("body").getJSONObject("record");require(location.getString("baseContext")==v.getString("baseContext") && row.getString("organization_id")==record.getString("organization_id") && (row.isNull("site_project_id") || exact(row.get("site_project_id"),record.get("project_id"))))}
                val pairs=withdrawals.map {it.getJSONObject("proof").let {p->p.getString("lotId")+":"+p.getString("locationId")}};require(pairs.distinct().size==pairs.size)
                val positive=rows(movements).filter {OperationStockRecords.number(it.getString("quantity")).signum()>0};require(positive.size==withdrawals.size)
                for(movement in positive)require(withdrawals.any {candidate->val p=candidate.getJSONObject("proof");candidate.getString("baseContext")==v.getString("baseContext") && p.getString("lotId")==movement.getString("lot_id") && p.getString("locationId")==movement.getString("location_id") && OperationStockRecords.number(candidate.getJSONObject("body").getString("quantity"))>=OperationStockRecords.number(movement.getString("quantity"))})
            }
            "area","package"->{require(fields(body)==setOf("name"));text(body.opt("name"))}
            "task"->{require(fields(body)==setOf("title"));text(body.opt("title"))}
            "estimate_line"->{require(fields(body)==setOf("description","projectId","variantId","purchaseUnit"));text(body.opt("description"));uuid(body.opt("projectId"));OperationStockRecords.nullable(body,"variantId",::uuid);text(body.opt("purchaseUnit"))}
            else->error("Unknown stock fragment")
        }
        require(OperationPlanSnapshots.compactBytes(v)<=OperationStockSources.MAX_CONTEXT_BYTES);return copy(v)
    }
    fun balanceEvidence(v:JSONObject):JSONObject {
        when(v.optString("kind")) {
            "known"->{require(fields(v)==setOf("kind","fragment"));fragment("balance",v.getJSONObject("fragment"))}
            "absent"->{
                require(fields(v)==setOf("kind","lotId","locationId","inventory"));uuid(v.opt("lotId"));uuid(v.opt("locationId"));val inventory=fragment("balance_inventory",v.getJSONObject("inventory"))
                require(inventory.getJSONObject("proof").getString("id")==v.getString("lotId"));val known=inventory.getJSONObject("body").getJSONArray("knownLocationIds");require((0 until known.length()).none {known.getString(it)==v.getString("locationId")})
            }
            else->error("Unknown stock balance evidence")
        }
        return copy(v)
    }
    fun evidenceFragment(value:JSONObject)=if(value.getString("kind")=="known")value.getJSONObject("fragment") else value.getJSONObject("inventory")
    fun evidenceSelection(value:JSONObject):JSONObject=if(value.getString("kind")=="known")JSONObject().put("kind","known").put("proof",value.getJSONObject("fragment").getJSONObject("proof")) else JSONObject().put("kind","absent").put("lotId",value.getString("lotId")).put("locationId",value.getString("locationId")).put("inventory",value.getJSONObject("inventory").getJSONObject("proof"))
    fun empty()=JSONObject().also {value->for(role in roles)value.put(role,JSONObject.NULL)}
    fun fragments(value:JSONObject):JSONObject {
        require(fields(value)==roles.toSet())
        for(role in roles)if(!value.isNull(role)) {if(role=="sourceBalance")balanceEvidence(value.getJSONObject(role)) else fragment(roleKinds.getValue(role),value.getJSONObject(role))}
        return copy(value)
    }
}
