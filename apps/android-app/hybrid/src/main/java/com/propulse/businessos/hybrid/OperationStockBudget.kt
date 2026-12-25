package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject

/** A bounded reply may omit current authoring, never captured original evidence.
 * Every mutation proves that its original and one-item history remain readable. */
internal object OperationStockBudget {
    const val MESSAGE="This stock movement is too large to review here. Your exact saved fields and original evidence remain available; use the full workspace to review the current source."
    const val RECEIPT_MESSAGE="The exact stock receipt and its original evidence exceed this phone workspace capacity. The submitted original remains held and receipt lookup is still available. Open the full workspace to review the confirmed server outcome; no movement will be sent again."
    class CapacityException:IllegalArgumentException(MESSAGE)
    fun fits(value:Any?)=OperationPlanSnapshots.compactBytes(value)<=OperationStockSources.MAX_RETAINED_BYTES
    fun requireFits(value:Any?) {if(!fits(value))throw CapacityException()}
    fun view(value:JSONObject):JSONObject {
        val originalOnly=JSONObject(value.toString())
            .put("currentReview",JSONObject.NULL).put("currentSource",JSONObject.NULL).put("currentTarget",JSONObject.NULL)
            .put("currentChoices",OperationStockSources.emptyChoices()).put("canReview",false).put("canSubmit",false)
            .put("canStartCurrent",false).put("canStartFresh",false).put("conflict",true).put("message",if(value.optString("message")==RECEIPT_MESSAGE)RECEIPT_MESSAGE else MESSAGE)
        requireFits(originalOnly)
        return if(fits(value))value else originalOnly
    }
    fun original(data:JSONObject,queue:JSONObject) {
        requireFits(data)
        val id=OperationStockDrafts.identity(data)
        val body=OperationStockDrafts.inspectOriginal(data,queue)
            .put("supported",true).put("ref",ProtectedOriginals.Stock(data.getString("menu"),id).json())
            .put("token","0".repeat(64)).put("attachments",JSONObject.NULL).put("readOnly",true)
            .put("canSave",false).put("canSubmit",false).put("canCancel",false)
            .put("message","m".repeat(2000))
        requireFits(body)
    }
    fun history(data:JSONObject,id:String,meta:JSONObject,archive:JSONObject) {
        require(JsonUtf8.bytes(archive).size<=OperationStockSources.MAX_RETAINED_BYTES) {MESSAGE}
        val identity=OperationStockDrafts.identity(data)
        val item=OperationStockDrafts.historyItem(data,id,meta,archive)
        val history=JSONObject().put("items",JSONArray().put(item)).put("nextCursor","9999")
        requireFits(identity.json().put("supported",true).put("history",history))
        val protectedItem=JSONObject(item.toString()).put("attachments",JSONObject.NULL)
        requireFits(JSONObject().put("supported",true).put("ref",ProtectedOriginals.Stock(data.getString("menu"),identity).json())
            .put("history",JSONObject().put("items",JSONArray().put(protectedItem)).put("nextCursor","0".repeat(64)+":9999")))
    }
    fun originalView(data:JSONObject,queue:JSONObject) {
        val identity=OperationStockDrafts.identity(data)
        val grant=OperationStockSources.Grant(identity,false,false,null,OperationStockSources.emptyChoices().toString(),
            OperationStockSources.seed(identity).toString())
        OperationStockDrafts.view(OperationStockDrafts.key(data.getString("owner"),data.getString("menu"),identity),data,grant,OperationStockCommands.Evidence())
        original(data,queue)
    }
    /** Candidate is not consumed when the current page is full. */
    fun append(items:JSONArray,item:JSONObject,envelope:(JSONArray)->JSONObject):Boolean {
        val candidate=JSONArray(items.toString()).put(item)
        if(!fits(envelope(candidate))) {require(items.length()>0) {MESSAGE};return false}
        items.put(item);return true
    }
}
