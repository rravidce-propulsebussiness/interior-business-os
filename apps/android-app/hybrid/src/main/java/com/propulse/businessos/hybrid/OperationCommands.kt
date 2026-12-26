package com.propulse.businessos.hybrid

import org.json.JSONObject
import java.math.BigDecimal

/** Fixed projections of retained raw text, never an arbitrary RPC. */
internal object OperationCommands {
    private val decimal=Regex("^(0|[1-9]\\d{0,2})(\\.\\d{1,6})?$")
    private val taskDecimal=Regex("^\\d+(\\.\\d{1,6})?$")
    fun percentage(value:String):Boolean=value.length<=26 && decimal.matches(value) && runCatching {
        val amount=BigDecimal(value);amount>=BigDecimal.ZERO && amount<=BigDecimal(100)
    }.getOrDefault(false)
    fun taskPercentage(value:String):Boolean=value.length<=25 && taskDecimal.matches(value) && runCatching {
        val amount=BigDecimal(value);amount>=BigDecimal.ZERO && amount<=BigDecimal(100)
    }.getOrDefault(false)
    fun completesTask(input:JSONObject):Boolean=input.optString("status")!="cancelled" &&
        (input.optString("status")=="done" || runCatching {BigDecimal(input.getString("completion_percentage")).compareTo(BigDecimal(100))==0}.getOrDefault(false))
    fun permitted(value:JSONObject,complete:Boolean):Boolean=value.optString("action")!=OperationWorkspaces.TASK_PROGRESS ||
        !completesTask(value.getJSONObject("input")) || complete
    fun validateValues(values:JSONObject,action:String=OperationWorkspaces.ACTION) {
        OperationWorkspaces.definition(action)
        require(values.keys().asSequence().toSet()==setOf("form"))
        val form=values.getJSONObject("form")
        require(values.toString().toByteArray(Charsets.UTF_8).size<=64*1024)
        when(action) {
            OperationWorkspaces.ACTION -> require(form.keys().asSequence().toSet()==setOf("status","completion_percentage","reason") &&
                form.opt("status") is String && form.getString("status") in OperationWorkspaces.statuses+"" &&
                form.opt("completion_percentage") is String && form.getString("completion_percentage").length<=26 &&
                form.opt("reason") is String && form.getString("reason").length<=10000)
            OperationWorkspaces.NOTE -> require(form.keys().asSequence().toSet()==setOf("note") && form.opt("note") is String && form.getString("note").length<=10000)
            OperationWorkspaces.TASK_PROGRESS -> require(form.keys().asSequence().toSet()==setOf("status","completion_percentage","reason") &&
                form.opt("status") is String && form.getString("status") in OperationWorkspaces.definition(action).statuses+"" &&
                form.opt("completion_percentage") is String && form.getString("completion_percentage").length<=25 &&
                form.opt("reason") is String && form.getString("reason").length<=3000)
        }
    }
    fun derive(id:String,version:Long,values:JSONObject,action:String=OperationWorkspaces.ACTION):JSONObject {
        validateValues(values,action)
        require(NativeCallUiPolicy.validConnection(id) && version in 1..OperationWorkspaces.MAX_VERSION)
        val form=values.getJSONObject("form")
        if(action==OperationWorkspaces.NOTE) {
            val note=form.getString("note")
            require(note.trim().isNotEmpty()) {"Write a site note before submitting. Unfinished text remains saved."}
            val input=JSONObject().put("id",id).put("version",version).put("note",note)
            // PostgreSQL's jsonb text adds separators to compact JSON. Keep a
            // conservative fixed allowance for this three-field input.
            require(input.toString().toByteArray(Charsets.UTF_8).size+16<=15000) {"This note is too large to submit. Its full text remains saved on this phone."}
            return JSONObject().put("action",action).put("input",input)
        }
        val status=form.getString("status");val progress=form.getString("completion_percentage");val reason=form.getString("reason")
        if(action==OperationWorkspaces.TASK_PROGRESS) {
            require(status in OperationWorkspaces.definition(action).statuses && taskPercentage(progress)) {"Choose a task status and progress from 0 to 100. Unfinished inputs remain saved."}
            val input=JSONObject().put("id",id).put("version",version).put("status",status).put("completion_percentage",progress).put("reason",reason)
            require(status!="cancelled" || BigDecimal(progress).compareTo(BigDecimal(100))!=0) {"A cancelled task cannot have 100 percent progress. Original inputs remain saved."}
            require(completesTask(input) || status!="blocked" || reason.trim().length>=3) {"A blocked task below 100 percent needs a reason of at least three characters."}
            require(input.toString().toByteArray(Charsets.UTF_8).size+32<=15000) {"These task inputs are too large to submit. Their full text remains saved."}
            return JSONObject().put("action",action).put("input",input)
        }
        require(status in OperationWorkspaces.statuses && percentage(progress) && (status!="blocked" || reason.trim().length>=3)) {
            "Choose a milestone status, progress from 0 to 100, and a reason of at least three characters when blocked."
        }
        val input=JSONObject().put("id",id).put("version",version).put("status",status).put("completion_percentage",progress)
        if(reason.isNotEmpty())input.put("reason",reason)
        return JSONObject().put("action",action).put("input",input)
    }
    fun valid(value:JSONObject):Boolean=runCatching {
        require(value.keys().asSequence().toSet()==setOf("action","input"))
        val action=value.getString("action");OperationWorkspaces.definition(action)
        val input=value.getJSONObject("input")
        require(OperationWorkspaces.version(input.opt("version")))
        val form=if(action==OperationWorkspaces.NOTE) {
            require(input.keys().asSequence().toSet()==setOf("id","version","note") && input.opt("note") is String)
            JSONObject().put("note",input.getString("note"))
        } else if(action==OperationWorkspaces.TASK_PROGRESS) {
            require(input.keys().asSequence().toSet()==setOf("id","version","status","completion_percentage","reason") &&
                input.opt("status") is String && input.opt("completion_percentage") is String && input.opt("reason") is String)
            JSONObject().put("status",input.getString("status")).put("completion_percentage",input.getString("completion_percentage")).put("reason",input.getString("reason"))
        } else {
            require(input.keys().asSequence().toSet() in setOf(setOf("id","version","status","completion_percentage"),setOf("id","version","status","completion_percentage","reason")) &&
                input.opt("status") is String && input.opt("completion_percentage") is String && (!input.has("reason") || input.opt("reason") is String))
            JSONObject().put("status",input.getString("status")).put("completion_percentage",input.getString("completion_percentage")).put("reason",input.optString("reason"))
        }
        require(EditorRecovery.fingerprint(derive(input.getString("id"),input.getLong("version"),JSONObject().put("form",form),action))==EditorRecovery.fingerprint(value))
        true
    }.getOrDefault(false)
    data class Target(val entity:String,val id:String)
    private val taskActions=setOf(OperationWorkspaces.NOTE,OperationWorkspaces.TASK_PROGRESS,"save_project_tasks","dependency_add","dependency_remove")
    private val milestoneActions=setOf(OperationWorkspaces.ACTION,"save_project_milestones")
    private fun target(action:String,input:JSONObject?):Target? {
        val entity=when(action) {
            in milestoneActions -> OperationWorkspaces.ENTITY
            in taskActions -> OperationWorkspaces.TASKS
            else -> return null
        }
        return input?.optString("id")?.takeIf(NativeCallUiPolicy::validConnection)?.let {Target(entity,it)}
    }
    fun target(row:JSONObject):Target?=when {
        row.optString("kind")=="operation" -> row.optJSONObject("input")?.let {target(it.optString("action"),it.optJSONObject("input"))}
        row.optString("kind")=="record" && row.optJSONObject("input")?.optString("section")=="operations" -> {
            val values=row.getJSONObject("input").optJSONObject("values")
            values?.let {target(it.optString("action"),it.optJSONObject("input"))}
        }
        else -> null
    }
    fun legacy(rows:JSONObject,owner:String,id:String,action:String=OperationWorkspaces.ACTION):Boolean {
        val type=OperationWorkspaces.definition(action)
        val kinds=if(type.entity==OperationWorkspaces.TASKS)taskActions.map {"cmd_op_$it"}.toSet()+"cmd_task" else milestoneActions.map {"cmd_op_$it"}.toSet()
        return rows.keys().asSequence().any {
        val row=rows.optJSONObject(it)?.optJSONObject("body")?:return@any false
        if(row.optString("scope")!=owner || row.optString("kind") !in kinds)return@any false
        // An owned older command with unreadable target evidence cannot prove
        // that a new submission is independent. Keep it held for review.
        runCatching {
            val payload=JSONObject(row.getJSONObject("fields").getString("payload"))
            val input=if(row.getString("kind")=="cmd_task")payload else payload.getJSONObject("input")
            // A new-record save has no existing target and is independent.
            if(type.entity==OperationWorkspaces.TASKS && row.getString("kind")=="cmd_op_save_${type.entity}" && !input.has("id"))false else input.getString("id")==id
        }.getOrDefault(true)
        }
    }
}
