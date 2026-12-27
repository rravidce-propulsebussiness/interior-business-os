package com.propulse.businessos.hybrid

import java.time.OffsetDateTime
import org.json.JSONArray
import org.json.JSONObject

/** Complete physical execution snapshots retain their original array order. */
internal object OperationPlanSnapshots {
    const val MAX_BYTES=2097152
    /** JSON.stringify's compact UTF-8 size; Android's JSON writer also escapes
     * forward slashes, which are not part of the shared protocol byte budget. */
    fun compactBytes(value:Any?):Long=when(value) {
        null,JSONObject.NULL->4L
        is JSONObject->2L+maxOf(0,value.length()-1)+value.keys().asSequence().sumOf {compactBytes(it)+1+compactBytes(value.get(it))}
        is JSONArray->2L+maxOf(0,value.length()-1)+(0 until value.length()).sumOf {compactBytes(value.get(it))}
        is String->{var bytes=2L;var i=0
            while(i<value.length) {
                val c=value[i];val cp=value.codePointAt(i)
                bytes+=when {c=='"' || c=='\\'->2;c in "\b\t\n\u000c\r"->2;cp<32 || cp in 0xd800..0xdfff->6;cp<128->1;cp<2048->2;cp<65536->3;else->4}
                i+=Character.charCount(cp)
            };bytes
        }
        is Number,is Boolean->value.toString().toByteArray(Charsets.UTF_8).size.toLong()
        else->error("Unknown JSON value")
    }
    private val common=setOf("id","organization_id","project_id","version","created_by","created_at","updated_at")
    private val dates=setOf("planned_start","planned_end","actual_start","actual_end")
    private val fraction=Regex("[0-9]+(?:\\.[0-9]{1,6})?")
    private fun fields(v:JSONObject)=OperationPlanSources.fields(v)
    fun text(v:Any?,max:Int=20000,empty:Boolean=true):String {require(v is String && v.length<=max && (empty || v.isNotEmpty()) && ProjectStageQcSources.unicode(v));return v}
    fun uuid(v:Any?):String {require(v is String && OperationPlanSources.uuid(v));return v}
    fun integer(v:Any?):Long {require(OperationPlanSources.version(v) && (v as Number).toLong()>0);return v.toLong()}
    fun timestamp(v:Any?):String {val s=text(v);require(Regex("[0-9]{4}-[0-9]{2}-[0-9]{2}T.*(?:Z|[+-][0-9]{2}:[0-9]{2})").matches(s) && runCatching {OffsetDateTime.parse(s)}.isSuccess);return s}
    private fun nullable(v:JSONObject,key:String,check:(Any?)->Any) {require(v.has(key));if(!v.isNull(key))check(v.get(key))}
    private fun base(v:JSONObject) {for(k in listOf("id","organization_id","project_id"))uuid(v.opt(k));integer(v.opt("version"));nullable(v,"created_by",::uuid);timestamp(v.opt("created_at"));timestamp(v.opt("updated_at"))}
    private fun dateFields(v:JSONObject) {for(k in dates)nullable(v,k) {require(it is String && OperationPlanCommands.date(it));it}}
    private fun amount(v:Any?,progress:Boolean) {val s=text(v,64,false);require(fraction.matches(s));val n=s.toBigDecimal();require(if(progress)n<=100.toBigDecimal() else n>0.toBigDecimal())}
    private fun physicalName(v:Any?) {
        // SQL constrains space-trimmed Unicode code points, while preserving
        // original padding. The enclosing snapshot still owns the byte budget.
        val name=text(v,MAX_BYTES,false).trim(' ');require(name.codePointCount(0,name.length) in 1..200)
    }
    fun plan(v:JSONObject):JSONObject {
        require(fields(v)==common+dates+setOf("contract_id","plan_number","status","manager_id","notes"));base(v);dateFields(v)
        uuid(v.opt("contract_id"));text(v.opt("plan_number"),400,false);require(v.optString("status") in OperationPlanSources.planStatuses);nullable(v,"manager_id",::uuid);text(v.opt("notes"));return JSONObject(v.toString())
    }
    private fun row(v:JSONObject,kind:String):JSONObject {
        val extra=when(kind) {
            "work_packages"->setOf("plan_id","area_id","scope_id","name","source_type","source_id","scope_state","weight","notes")
            "milestones"->dates+setOf("plan_id","name","description","sequence","owner_id","status","completion_percentage","notes")
            "tasks"->dates+setOf("plan_id","area_id","work_package_id","milestone_id","title","description","assigned_to","priority","status","completion_percentage","weight","block_reason","blocked_at","blocked_by","notes")
            "dependencies"->setOf("task_id","predecessor_id")
            else->error("Unknown physical plan collection")
        }
        require(fields(v)==common+extra);base(v)
        if(kind=="dependencies") {uuid(v.opt("task_id"));uuid(v.opt("predecessor_id"));return JSONObject(v.toString())}
        uuid(v.opt("plan_id"));text(v.opt("notes"))
        if(kind=="work_packages") {
            for(k in listOf("area_id","scope_id","source_id"))nullable(v,k,::uuid)
            physicalName(v.opt("name"));require(v.optString("source_type") in setOf("manual","quotation","change_order"))
            require(v.optString("scope_state") in setOf("not_estimated","estimated","procurement_required","procurement_ready","in_execution","completed","removed_pending_confirmation","no_longer_required"));amount(v.opt("weight"),false)
        } else {
            dateFields(v);text(v.opt("description"),MAX_BYTES);amount(v.opt("completion_percentage"),true)
            if(kind=="milestones") {
                physicalName(v.opt("name"));require(v.opt("sequence") is Int || v.opt("sequence") is Long);nullable(v,"owner_id",::uuid)
                require(v.optString("status") in setOf("not_started","in_progress","blocked","completed","cancelled"))
            } else {
                for(k in listOf("area_id","work_package_id","milestone_id","assigned_to","blocked_by"))nullable(v,k,::uuid)
                physicalName(v.opt("title"));text(v.opt("block_reason"),MAX_BYTES);nullable(v,"blocked_at",::timestamp);amount(v.opt("weight"),false)
                require(v.optString("priority") in setOf("low","normal","high","urgent") && v.optString("status") in setOf("todo","in_progress","blocked","done","cancelled"))
            }
        }
        return JSONObject(v.toString())
    }
    fun snapshot(v:JSONObject):JSONObject {
        val collections=listOf("work_packages","milestones","tasks","dependencies");require(fields(v)==setOf("plan")+collections && compactBytes(v)<=MAX_BYTES)
        val plan=plan(v.getJSONObject("plan"));val rows=collections.associateWith {name->val list=v.getJSONArray(name);require(list.length()<=500)
            (0 until list.length()).map {row(list.getJSONObject(it),name)}.also {require(it.map {r->r.getString("id")}.distinct().size==it.size)}
        }
        for((name,list) in rows)for(r in list) {
            require(r.getString("organization_id")==plan.getString("organization_id") && r.getString("project_id")==plan.getString("project_id"))
            if(name!="dependencies")require(r.getString("plan_id")==plan.getString("id"))
        }
        fun ids(name:String)=rows.getValue(name).map {it.getString("id")}.toSet()
        val tasks=ids("tasks");val work=ids("work_packages");val milestones=ids("milestones")
        for(t in rows.getValue("tasks"))require((t.isNull("work_package_id") || t.getString("work_package_id") in work) && (t.isNull("milestone_id") || t.getString("milestone_id") in milestones))
        val dependencies=rows.getValue("dependencies")
        for(d in dependencies)require(d.getString("task_id")!=d.getString("predecessor_id") && d.getString("task_id") in tasks && d.getString("predecessor_id") in tasks)
        require(dependencies.map {it.getString("task_id")+":"+it.getString("predecessor_id")}.distinct().size==dependencies.size)
        return JSONObject(v.toString())
    }
}
