package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject

/** One fixed append action. Raw text is preserved even when the server trims
 * the displayed description. No source version is invented for an append. */
internal object ProjectGateCommands {
    val kinds=setOf("labour","curing","material_delivery","security_round","visitor")
    fun sourceId(project:String)="gate_add:$project"
    fun marked(row:JSONObject)=row.has("projectGate")
    fun gate(row:JSONObject)=row.optString("kind")=="site" && row.optJSONObject("input")?.optString("operation")=="gate_add"
    fun seed()=JSONObject().put("form",JSONObject().put("kind","labour").put("description","").put("notes",""))
    fun validateValues(values:JSONObject) {
        require(values.keys().asSequence().toSet()==setOf("form"))
        val form=values.getJSONObject("form")
        require(form.keys().asSequence().toSet()==setOf("kind","description","notes") && form.opt("kind") is String &&
            (form.getString("kind").isEmpty() || form.getString("kind") in kinds) && form.opt("description") is String &&
            form.getString("description").length<=16000 && form.opt("notes") is String && form.getString("notes").length<=16000)
        require(Charsets.UTF_8.newEncoder().canEncode(form.getString("description")) && Charsets.UTF_8.newEncoder().canEncode(form.getString("notes"))) {
            "An incomplete Unicode character could not be saved. Keep this form open and correct that character."
        }
    }
    // Match jsonb text bytes without depending on JSONObject's optional slash
    // escapes. PostgreSQL rejects NUL and unpaired UTF-16 surrogates.
    private fun jsonStringBytes(value:String):Int {
        var total=2;var i=0
        while(i<value.length) {
            val code=value[i++].code
            total+=when {
                code==0 -> error("This entry contains text the server cannot store. Its original text remains saved.")
                code==34 || code==92 || code in setOf(8,9,10,12,13) -> 2
                code<32 -> 6
                code in 0xd800..0xdbff -> {require(i<value.length && value[i].code in 0xdc00..0xdfff);i++;4}
                code in 0xdc00..0xdfff -> error("This entry contains an incomplete Unicode character. Its original text remains saved.")
                code<128 -> 1
                code<2048 -> 2
                else -> 3
            }
        }
        return total
    }
    fun inputFits(form:JSONObject):Boolean=runCatching {
        val fields=listOf("kind","description","notes")
        require(form.keys().asSequence().toSet()==fields.toSet())
        // Braces, three colon-spaces, and two comma-spaces.
        12+fields.sumOf {jsonStringBytes(it)+jsonStringBytes(form.getString(it))}<=16000
    }.getOrDefault(false)
    fun derive(project:String,values:JSONObject):JSONObject {
        require(NativeCallUiPolicy.validConnection(project));validateValues(values)
        val form=values.getJSONObject("form")
        val description=form.getString("description").trim(' ')
        val notes=form.getString("notes")
        require(form.getString("kind") in kinds && description.codePointCount(0,description.length) in 3..1500 && notes.codePointCount(0,notes.length)<=3000) {
            "Choose an entry type and describe the site entry. Unfinished text remains saved."
        }
        require(inputFits(form)) {"This entry exceeds the server's text limit or contains unsupported text. Your original text remains saved."}
        return JSONObject().put("operation","gate_add").put("projectId",project).put("target",JSONObject()).put("values",JSONObject(form.toString()))
    }
    fun valid(input:JSONObject):Boolean=runCatching {
        require(input.keys().asSequence().toSet()==setOf("operation","projectId","target","values") && input.optString("operation")=="gate_add" && input.getJSONObject("target").length()==0)
        EditorRecovery.fingerprint(derive(input.getString("projectId"),JSONObject().put("form",input.getJSONObject("values"))))==EditorRecovery.fingerprint(input)
    }.getOrDefault(false)
    fun writable(header:JSONObject):Boolean=header.optJSONObject("projectAccess")?.optJSONObject("gate")?.let {
        it.opt("schemaVersion")==1 && it.opt("complete")==true && it.opt("submit")==true
    }==true
    fun receipt(input:JSONObject,submissionId:String,result:JSONObject):Boolean=valid(input) && NativeCallUiPolicy.validConnection(submissionId) &&
        result.keys().asSequence().toSet()==setOf("ok","operation","projectId","entryId","submissionId") && result.opt("ok")==true &&
        result.optString("operation")=="gate_add" && result.optString("projectId")==input.getString("projectId") &&
        result.optString("submissionId")==submissionId && NativeCallUiPolicy.validConnection(result.optString("entryId"))
    fun envelope(owner:String,input:JSONObject,submissionId:String,receiptOnly:Boolean):JSONObject {
        require(owner.length==73 && NativeCallUiPolicy.validConnection(owner.substringBefore(':')) && NativeCallUiPolicy.validConnection(owner.substringAfter(':')) &&
            valid(input) && NativeCallUiPolicy.validConnection(submissionId))
        return JSONObject().put("owner",owner).put("kind",if(receiptOnly)"project-gate-receipt" else "project-gate")
            .put("input",JSONObject(input.toString())).put("submissionId",submissionId)
    }
    fun held(queue:JSONObject,project:String,exclude:String?=null,knownPending:(JSONObject)->Boolean={false}):Boolean {
        require(!queue.has("rows") || queue.optJSONArray("rows")!=null)
        val rows=queue.optJSONArray("rows")?:JSONArray()
        require((0 until rows.length()).map {rows.getJSONObject(it).getString("key")}.distinct().size==rows.length())
        for(i in 0 until rows.length()) {
            val row=rows.getJSONObject(i);if(row.optString("key")==exclude)continue
            if(marked(row))require(gate(row) && valid(row.getJSONObject("input")))
            if(row.optString("kind")!="site" || row.optString("state")=="done")continue
            val input=row.optJSONObject("input")?:continue
            if(gate(row) && !NativeCallUiPolicy.validConnection(input.optString("projectId")))return true
            if(input.optString("projectId")!=project)continue
            if(row.optString("state") in setOf("sending","review"))return true
            if(gate(row) && !(marked(row) && row.optString("state")=="pending" && knownPending(row)))return true
        }
        return false
    }
    fun merge(prior:JSONArray,incoming:JSONArray,allows:(JSONObject)->Boolean,bundled:Boolean):JSONArray {
        val old=(0 until prior.length()).map {prior.getJSONObject(it)}.associateBy {it.getString("key")}
        for(i in 0 until incoming.length()) {
            val row=incoming.getJSONObject(i);val before=old[row.getString("key")]
            if(marked(row) || before?.let(::marked)==true)require(before!=null && EditorRecovery.fingerprint(before)==EditorRecovery.fingerprint(row)) {
                "Saved gate entries use their dedicated entry and receipt controls."
            }
            if(bundled && gate(row) && (before==null || !gate(before)))error("Open the project's gate entry form to save an entry on this phone.")
            if(bundled && before?.let(::gate)==true && !marked(before) && EditorRecovery.fingerprint(before)!=EditorRecovery.fingerprint(row)) {
                val from=before.optString("state");val to=row.optString("state")
                require(from in setOf("pending","sending") && (to==from || from=="pending" && to=="sending" || from=="sending" && to in setOf("pending","review","done"))) {
                    "An earlier gate entry cannot be rearmed. Its original text remains saved for review."
                }
                if(to!="done")require(gate(row) && EditorRecovery.fingerprint(before.getJSONObject("input"))==EditorRecovery.fingerprint(row.optJSONObject("input"))) {
                    "An earlier queued gate entry keeps its original project and text until confirmation."
                }
            }
        }
        val protectedCuring=ProjectCuringCommands.guard(prior,incoming,bundled)
        val protectedMaterials=ProjectMaterialRequestCommands.guard(prior,incoming,bundled)
        val merged=ProjectScheduleCommands.merge(prior,incoming,allows,bundled)
        val ids=(0 until merged.length()).map {merged.getJSONObject(it).getString("key")}.toSet()
        for(row in old.values) {
            val key=row.getString("key")
            if(key !in ids && (((marked(row) || gate(row)) && row.optString("state")!="done") || key in protectedCuring || key in protectedMaterials))merged.put(row)
        }
        require(merged.length()<=250);return merged
    }
}
