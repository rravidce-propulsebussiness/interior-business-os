package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject

/** A bounded reply may omit current authoring, never captured original evidence.
 * Every mutation proves that its original and one-item history remain readable. */
internal object OperationInspectionBudget {
    const val MESSAGE="This inspection is too large to review here. Your exact saved fields and original evidence remain available; use the full workspace to review the current source."
    fun fits(value:Any?)=OperationPlanSnapshots.compactBytes(value)<=OperationInspectionSources.MAX_RETAINED_BYTES
    fun requireFits(value:Any?) {require(fits(value)) {MESSAGE}}
    fun view(value:JSONObject):JSONObject {
        val originalOnly=JSONObject(value.toString())
            .put("currentReview",JSONObject.NULL).put("currentSource",JSONObject.NULL).put("currentTarget",JSONObject.NULL)
            .put("currentChoices",OperationInspectionSources.emptyChoices()).put("canReview",false).put("canSubmit",false)
            .put("canStartCurrent",false).put("canStartFresh",false).put("conflict",true).put("message",MESSAGE)
        if(value.getString("mode")==OperationInspectionSources.RECORD)originalOnly.put("currentValues",JSONObject.NULL)
        requireFits(originalOnly)
        return if(fits(value))value else originalOnly
    }
    fun original(data:JSONObject,queue:JSONObject) {
        val id=OperationInspectionDrafts.identity(data)
        val body=OperationInspectionDrafts.inspectOriginal(data,queue)
            .put("supported",true).put("ref",ProtectedOriginals.Inspection(data.getString("menu"),id).json())
            .put("token","0".repeat(64)).put("attachments",JSONObject.NULL).put("readOnly",true)
            .put("canSave",false).put("canSubmit",false).put("canCancel",false)
            .put("message","m".repeat(2000))
        requireFits(body)
    }
    fun history(data:JSONObject,id:String,meta:JSONObject,archive:JSONObject) {
        require(JsonUtf8.bytes(archive).size<=OperationInspectionSources.MAX_RETAINED_BYTES) {MESSAGE}
        val identity=OperationInspectionDrafts.identity(data)
        val item=OperationInspectionDrafts.historyItem(data,id,meta,archive)
        val history=JSONObject().put("items",JSONArray().put(item)).put("nextCursor","9999")
        requireFits(identity.json().put("supported",true).put("history",history))
        val protectedItem=JSONObject(item.toString()).put("attachments",JSONObject.NULL)
        requireFits(JSONObject().put("supported",true).put("ref",ProtectedOriginals.Inspection(data.getString("menu"),identity).json())
            .put("history",JSONObject().put("items",JSONArray().put(protectedItem)).put("nextCursor","0".repeat(64)+":9999")))
    }
    fun originalView(data:JSONObject,queue:JSONObject) {
        val identity=OperationInspectionDrafts.identity(data)
        val grant=OperationInspectionSources.Grant(identity,false,false,null,OperationInspectionSources.emptyChoices().toString(),
            if(identity.mode==OperationInspectionSources.CREATION)OperationInspectionSources.seed(identity,null)?.toString() else null)
        OperationInspectionDrafts.view(OperationInspectionDrafts.key(data.getString("owner"),data.getString("menu"),identity),data,grant,OperationInspectionCommands.Evidence())
        original(data,queue)
    }
    /** Candidate is not consumed when the current page is full. */
    fun append(items:JSONArray,item:JSONObject,envelope:(JSONArray)->JSONObject):Boolean {
        val candidate=JSONArray(items.toString()).put(item)
        if(!fits(envelope(candidate))) {require(items.length()>0) {MESSAGE};return false}
        items.put(item);return true
    }
}
