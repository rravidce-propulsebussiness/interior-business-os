package com.propulse.businessos.hybrid

import org.json.JSONObject

/** Physical snag rows retain their historical text. New form limits belong to
 * command conversion, not to the independently readable original. */
internal object OperationSnagRecords {
    val statuses=setOf("open","assigned","in_progress","ready_for_review","verified","reopened","closed")
    val priorities=setOf("low","medium","high","critical")
    fun text(value:Any?,empty:Boolean=true)=OperationPlanSnapshots.text(value,1048576,empty)
    fun version(value:Any?)=OperationPlanSnapshots.integer(value)
    fun allowed(status:String,operation:String):Boolean=when(operation) {
        "snag_assign"->status in statuses && status !in setOf("verified","closed")
        "snag_in_progress"->status in setOf("open","assigned","reopened")
        "snag_ready_for_review"->status=="in_progress"
        "snag_verified"->status=="ready_for_review"
        "snag_closed"->status=="verified"
        "snag_reopened"->status in setOf("ready_for_review","verified","closed")
        else->false
    }
    fun record(value:JSONObject):JSONObject {
        require(OperationInspectionSources.fields(value)==setOf("id","organization_id","project_id","area_id","task_id","inspection_id","number","title","description","priority","assigned_to","vendor_id","due_date","status","resolution","verification","post_handover","version","created_by","created_at","updated_at"))
        for(field in listOf("id","organization_id","project_id"))OperationPlanSnapshots.uuid(value.opt(field))
        for(field in listOf("area_id","task_id","inspection_id","assigned_to","vendor_id","created_by"))if(!value.isNull(field))OperationPlanSnapshots.uuid(value.opt(field))
        if(!value.isNull("due_date"))require(OperationPlanCommands.date(value.getString("due_date")))
        version(value.opt("version"));for(field in listOf("created_at","updated_at"))OperationPlanSnapshots.timestamp(value.opt(field))
        for(field in listOf("title","description","resolution","verification"))text(value.opt(field))
        text(value.opt("number"),false)
        require(value.optString("status") in statuses && value.optString("priority") in priorities && value.opt("post_handover") is Boolean)
        require(OperationPlanSnapshots.compactBytes(value)<=OperationSnagSources.MAX_RETAINED_BYTES)
        return OperationInspectionSources.copy(value)
    }
}
