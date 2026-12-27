package com.propulse.businessos.hybrid

import java.math.BigDecimal
import org.json.JSONArray
import org.json.JSONObject

/** Full public ledger rows and document snapshots. Private cost, count and
 * request rows are not part of the public immutable stock receipt. */
internal object OperationStockRecords {
    private val audit=setOf("version","created_by","created_at","updated_at")
    private val transaction=setOf("id","organization_id","project_id","number","kind","source_location_id","destination_location_id","request_item_id","original_transaction_id","area_id","task_id","work_package_id","estimate_line_id","movement_date","reason","received_by","idempotency_key","request_hash","document_snapshot")
    private val finance=Regex("-?(0|[1-9][0-9]{0,17})(\\.[0-9]{1,6})?")
    private val aggregate=Regex("-?(0|[1-9][0-9]{0,127})(\\.[0-9]{1,6})?")
    val kinds=OperationStockSources.operations.map {it.removePrefix("stock_")}.toSet()
    fun copy(value:JSONObject)=OperationStockSources.copy(value)
    fun fields(value:JSONObject)=OperationStockSources.fields(value)
    fun text(value:Any?,max:Int=1048576)=OperationInspectionRecords.text(value,max)
    fun uuid(value:Any?)=OperationInspectionRecords.uuid(value)
    fun version(value:Any?)=OperationInspectionRecords.version(value)
    fun timestamp(value:Any?)=OperationInspectionRecords.timestamp(value)
    fun date(value:Any?)=OperationInspectionRecords.date(value)
    fun nullable(value:JSONObject,key:String,check:(Any?)->Any) {require(value.has(key));if(!value.isNull(key))check(value.get(key))}
    fun decimal(value:Any?,financeRange:Boolean=false,nonnegative:Boolean=false,nonzero:Boolean=false,positive:Boolean=false,canonical:Boolean=false):String {
        require(value is String && value.length<=(if(financeRange)40 else 136) && (if(financeRange)finance else aggregate).matches(value))
        val number=value.toBigDecimal()
        require(!nonnegative || number.signum()>=0);require(!nonzero || number.signum()!=0);require(!positive || number.signum()>0)
        require(!canonical || normalized(number)==value);return value
    }
    fun number(value:String)=decimal(value).toBigDecimal()
    fun normalized(value:BigDecimal)=value.stripTrailingZeros().toPlainString()
    fun reason(value:Any?):String {val raw=text(value);require(raw==raw.trim(' ') && raw.codePointCount(0,raw.length) in 3..3000);return raw}
    private fun audit(value:JSONObject) {version(value.opt("version"));nullable(value,"created_by",::uuid);timestamp(value.opt("created_at"));timestamp(value.opt("updated_at"))}
    fun header(value:JSONObject):JSONObject {
        if(fields(value)==setOf("business")) {val business=value.getJSONObject("business");require(fields(business)==setOf("name"));text(business.opt("name"))}
        else OperationInspectionRecords.header(value)
        return copy(value)
    }
    fun documentInputs(value:JSONObject):JSONObject {
        require(fields(value)==setOf("header","issuedBy"));header(value.getJSONObject("header"));nullable(value,"issuedBy"){text(it)}
        require(OperationPlanSnapshots.compactBytes(value)<=OperationStockSources.MAX_RETAINED_BYTES);return copy(value)
    }
    fun document(value:JSONObject):JSONObject {
        val extra=setOf("number","kind","date","material","quantity","unit","source","destination","reason","issued_by","received_by")
        require(fields(value)==extra+setOf("business")+(if(value.has("project"))setOf("project") else emptySet()))
        val h=JSONObject().put("business",value.getJSONObject("business"));if(value.has("project"))h.put("project",value.getJSONObject("project"));header(h)
        require(value.optString("kind") in kinds);date(value.opt("date"));reason(value.opt("reason"));decimal(value.opt("quantity"),nonnegative=true)
        for(field in listOf("number","material","unit","received_by"))text(value.opt(field))
        for(field in listOf("source","destination","issued_by"))nullable(value,field){text(it)}
        return copy(value)
    }
    fun record(value:JSONObject):JSONObject {
        require(fields(value)==audit+transaction);audit(value)
        for(field in listOf("id","organization_id","idempotency_key"))uuid(value.opt(field))
        for(field in listOf("project_id","source_location_id","destination_location_id","request_item_id","original_transaction_id","area_id","task_id","work_package_id","estimate_line_id"))nullable(value,field,::uuid)
        require(value.optString("kind") in kinds && Regex("[0-9a-f]{32}").matches(value.optString("request_hash")))
        text(value.opt("number"));text(value.opt("received_by"));date(value.opt("movement_date"));reason(value.opt("reason"))
        val document=document(value.getJSONObject("document_snapshot"))
        for((left,right) in listOf("number" to "number","kind" to "kind","date" to "movement_date","reason" to "reason"))require(document.getString(left)==value.getString(right))
        require(document.has("project")!=value.isNull("project_id"))
        if(value.isNull("project_id"))require("stock_"+value.getString("kind") in OperationStockSources.companyOperations)
        return copy(value)
    }
    fun movement(value:JSONObject):JSONObject {
        require(fields(value)==audit+setOf("id","organization_id","project_id","transaction_id","lot_id","location_id","quantity"));audit(value)
        for(field in listOf("id","organization_id","transaction_id","lot_id","location_id"))uuid(value.opt(field))
        nullable(value,"project_id",::uuid);decimal(value.opt("quantity"),financeRange=true,nonzero=true);return copy(value)
    }
    fun movements(value:JSONArray):JSONArray {
        require(value.length()<=OperationStockSources.MAX_MOVEMENTS);val ids=mutableSetOf<String>();val pairs=mutableSetOf<String>()
        val result=JSONArray();for(i in 0 until value.length()) {val row=movement(value.getJSONObject(i));require(ids.add(row.getString("id")) && pairs.add(row.getString("lot_id")+":"+row.getString("location_id")));result.put(row)}
        return result
    }
    fun movementOwner(record:JSONObject,movements:JSONArray):Boolean=(0 until movements.length()).all {i->val row=movements.getJSONObject(i);row.getString("transaction_id")==record.getString("id") && row.getString("organization_id")==record.getString("organization_id") && OperationStockSources.exact(row.get("project_id"),record.get("project_id"))}
    fun lot(value:JSONObject):JSONObject {
        require(fields(value)==audit+setOf("id","organization_id","receipt_item_id","variant_id","unit","received_quantity","label"));audit(value)
        for(field in listOf("id","organization_id","receipt_item_id","variant_id"))uuid(value.opt(field))
        for(field in listOf("unit","label"))text(value.opt(field));decimal(value.opt("received_quantity"),financeRange=true,positive=true);return copy(value)
    }
    fun location(value:JSONObject):JSONObject {
        require(fields(value)==audit+setOf("id","organization_id","name","kind","site_project_id","active","notes"));audit(value)
        uuid(value.opt("id"));uuid(value.opt("organization_id"));nullable(value,"site_project_id",::uuid)
        OperationInspectionRecords.label(value.opt("name"),200);text(value.opt("notes"));require(value.opt("active") is Boolean)
        require(value.optString("kind") in setOf("central_store","warehouse","workshop","project_site","other") && (value.getString("kind")=="project_site")!=value.isNull("site_project_id"))
        return copy(value)
    }
}
