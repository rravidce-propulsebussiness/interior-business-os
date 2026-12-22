package com.propulse.businessos.hybrid

import org.json.JSONObject
import java.math.BigDecimal

/** Narrow projection of retained raw milestone text, never an arbitrary RPC. */
internal object OperationCommands {
    private val decimal=Regex("^(0|[1-9]\\d{0,2})(\\.\\d{1,6})?$")
    fun percentage(value:String):Boolean=value.length<=26 && decimal.matches(value) && runCatching {
        val amount=BigDecimal(value);amount>=BigDecimal.ZERO && amount<=BigDecimal(100)
    }.getOrDefault(false)
    fun validateValues(values:JSONObject) {
        require(values.keys().asSequence().toSet()==setOf("form"))
        val form=values.getJSONObject("form")
        require(form.keys().asSequence().toSet()==setOf("status","completion_percentage","reason") &&
            form.opt("status") is String && form.getString("status") in OperationWorkspaces.statuses+"" &&
            form.opt("completion_percentage") is String && form.getString("completion_percentage").length<=26 &&
            form.opt("reason") is String && form.getString("reason").length<=10000 && values.toString().toByteArray().size<=64*1024)
    }
    fun derive(id:String,version:Long,values:JSONObject):JSONObject {
        validateValues(values)
        require(NativeCallUiPolicy.validConnection(id) && version in 1..OperationWorkspaces.MAX_VERSION)
        val form=values.getJSONObject("form")
        val status=form.getString("status");val progress=form.getString("completion_percentage");val reason=form.getString("reason")
        require(status in OperationWorkspaces.statuses && percentage(progress) && (status!="blocked" || reason.trim().length>=3)) {
            "Choose a milestone status, progress from 0 to 100, and a reason of at least three characters when blocked."
        }
        val input=JSONObject().put("id",id).put("version",version).put("status",status).put("completion_percentage",progress)
        if(reason.isNotEmpty())input.put("reason",reason)
        return JSONObject().put("action",OperationWorkspaces.ACTION).put("input",input)
    }
    fun valid(value:JSONObject):Boolean=runCatching {
        require(value.keys().asSequence().toSet()==setOf("action","input") && value.getString("action")==OperationWorkspaces.ACTION)
        val input=value.getJSONObject("input")
        require(input.keys().asSequence().toSet() in setOf(setOf("id","version","status","completion_percentage"),setOf("id","version","status","completion_percentage","reason")) &&
            OperationWorkspaces.version(input.opt("version")) && input.opt("status") is String && input.opt("completion_percentage") is String &&
            (!input.has("reason") || input.opt("reason") is String))
        val values=JSONObject().put("form",JSONObject().put("status",input.getString("status"))
            .put("completion_percentage",input.getString("completion_percentage")).put("reason",input.optString("reason")))
        require(EditorRecovery.fingerprint(derive(input.getString("id"),input.getLong("version"),values))==EditorRecovery.fingerprint(value))
        true
    }.getOrDefault(false)
    fun target(row:JSONObject):String?=when {
        row.optString("kind")=="operation" -> row.optJSONObject("input")?.takeIf {it.optString("action")==OperationWorkspaces.ACTION}?.optJSONObject("input")?.optString("id")
        row.optString("kind")=="record" && row.optJSONObject("input")?.optString("section")=="operations" -> {
            val values=row.getJSONObject("input").optJSONObject("values")
            if(values?.optString("action") in setOf(OperationWorkspaces.ACTION,"save_project_milestones"))values?.optJSONObject("input")?.optString("id") else null
        }
        else -> null
    }?.takeIf(NativeCallUiPolicy::validConnection)
    fun legacy(rows:JSONObject,owner:String,id:String):Boolean=rows.keys().asSequence().any {
        val row=rows.optJSONObject(it)?.optJSONObject("body")?:return@any false
        if(row.optString("scope")!=owner || row.optString("kind") !in setOf("cmd_op_milestone_progress","cmd_op_save_project_milestones"))return@any false
        // An owned older command with unreadable target evidence cannot prove
        // that a new submission is independent. Keep it held for review.
        runCatching {JSONObject(row.getJSONObject("fields").getString("payload")).getJSONObject("input").getString("id")==id}.getOrDefault(true)
    }
}
