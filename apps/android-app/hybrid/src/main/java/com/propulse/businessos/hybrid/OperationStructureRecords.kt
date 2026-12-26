package com.propulse.businessos.hybrid

import org.json.JSONObject

/** Physical rows only. No joined plan, commercial or member directory fields. */
internal object OperationStructureRecords {
    private val common=setOf("id","organization_id","project_id","version","created_by","created_at","updated_at")
    private val dates=setOf("planned_start","planned_end","actual_start","actual_end")
    private fun fields(value:JSONObject)=OperationStructureSources.fields(value)
    private fun nullable(value:JSONObject,key:String,validate:(Any?)->Any) {require(value.has(key));if(!value.isNull(key))validate(value.get(key))}
    private fun base(value:JSONObject) {
        for(key in listOf("id","organization_id","project_id"))OperationPlanSnapshots.uuid(value.opt(key))
        OperationPlanSnapshots.integer(value.opt("version"));nullable(value,"created_by",OperationPlanSnapshots::uuid)
        for(key in listOf("created_at","updated_at"))OperationPlanSnapshots.timestamp(value.opt(key))
    }
    private fun text(value:Any?,limit:Int=20000,empty:Boolean=true)=OperationPlanSnapshots.text(value,limit,empty)
    private fun name(value:Any?) {
        // The table limits space-trimmed code points. Canonical writers retain
        // the original padding, so 200 code points is not a raw 400-unit cap.
        val raw=text(value,OperationStructureSources.MAX_CONTEXT_BYTES.toInt(),false).trim(' ');require(raw.codePointCount(0,raw.length) in 1..200)
    }
    private fun amount(value:Any?,progress:Boolean) {
        val raw=text(value,64,false);require(Regex("[0-9]+(?:\\.[0-9]{1,6})?").matches(raw));val number=raw.toBigDecimal()
        require(if(progress)number<=100.toBigDecimal() else number>0.toBigDecimal())
    }
    private fun dateFields(value:JSONObject) {
        for(key in dates)nullable(value,key) {require(it is String && OperationStructureCommands.date(it));it}
        for(prefix in listOf("planned","actual"))if(!value.isNull(prefix+"_start") && !value.isNull(prefix+"_end"))require(value.getString(prefix+"_start")<=value.getString(prefix+"_end"))
    }
    fun record(entity:String,value:JSONObject):JSONObject {
        require(entity in OperationStructureSources.entities)
        val extra=when(entity) {
            "work_packages"->setOf("plan_id","area_id","scope_id","name","source_type","source_id","scope_state","weight","notes")
            "project_milestones"->dates+setOf("plan_id","name","description","sequence","owner_id","status","completion_percentage","notes")
            else->dates+setOf("plan_id","area_id","work_package_id","milestone_id","title","description","assigned_to","priority","status","completion_percentage","weight","block_reason","blocked_at","blocked_by","notes")
        }
        require(fields(value)==common+extra);base(value);OperationPlanSnapshots.uuid(value.opt("plan_id"));text(value.opt("notes"))
        if(entity=="work_packages") {
            for(key in listOf("area_id","scope_id","source_id"))nullable(value,key,OperationPlanSnapshots::uuid)
            name(value.opt("name"));require(value.optString("source_type") in OperationStructureCommands.sourceTypes && value.optString("scope_state") in OperationStructureCommands.scopeStates);amount(value.opt("weight"),false)
        } else {
            dateFields(value);text(value.opt("description"),OperationStructureSources.MAX_CONTEXT_BYTES.toInt());amount(value.opt("completion_percentage"),true)
            if(entity=="project_milestones") {
                name(value.opt("name"));require((value.opt("sequence") is Int || value.opt("sequence") is Long) && value.getLong("sequence") in Int.MIN_VALUE.toLong()..Int.MAX_VALUE.toLong())
                nullable(value,"owner_id",OperationPlanSnapshots::uuid);require(value.optString("status") in setOf("not_started","in_progress","blocked","completed","cancelled"))
            } else {
                for(key in listOf("area_id","work_package_id","milestone_id","assigned_to","blocked_by"))nullable(value,key,OperationPlanSnapshots::uuid)
                name(value.opt("title"));text(value.opt("block_reason"),OperationStructureSources.MAX_CONTEXT_BYTES.toInt());nullable(value,"blocked_at",OperationPlanSnapshots::timestamp);amount(value.opt("weight"),false)
                require(value.optString("priority") in OperationStructureCommands.priorities && value.optString("status") in setOf("todo","in_progress","blocked","done","cancelled"))
                require((value.getString("status")=="done")== (value.getString("completion_percentage").toBigDecimal().compareTo(100.toBigDecimal())==0))
                if(value.getString("status")=="blocked")require(value.getString("block_reason").trim(' ').let {it.codePointCount(0,it.length)}>=3)
            }
        }
        require(OperationPlanSnapshots.compactBytes(value)<=OperationStructureSources.MAX_CONTEXT_BYTES);return JSONObject(value.toString())
    }
    fun dependency(value:JSONObject):JSONObject {
        require(fields(value)==common+setOf("task_id","predecessor_id"));base(value)
        for(key in listOf("task_id","predecessor_id"))OperationPlanSnapshots.uuid(value.opt(key))
        require(value.getString("task_id")!=value.getString("predecessor_id"));return JSONObject(value.toString())
    }
}
