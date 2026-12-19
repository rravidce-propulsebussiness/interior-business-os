package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONObject

/** Never replay a web request. Accept changed text fields only for an exact
 * record/version already authorized by the signed-in mobile workspace API. */
internal object PhoneForms {
    private data class Form(val section:String,val route:String,val keys:Set<String>)
    private val forms=mapOf(
        "leads" to Form("Leads","/dashboard/crm/leads",setOf("name","phone","location","notes")),
        "projects" to Form("Projects","/dashboard/projects",setOf("name","site_address","city","region","notes"))
    )

    // Runs on LocalWork.io. A web page cannot supply an organization, an
    // operation to execute, a target URL, or a replacement for a pending edit.
    fun enqueue(c:Context,scope:String,page:Uri,raw:String):JSONObject {
        val reply=JSONObject().put("queued",false)
        return runCatching {
            require(raw.length<=32000)
            val request=JSONObject(raw)
            reply.put("id",request.getString("id").take(48))
            require(scope.length==73 && scope==ChatFiles.scope(c))
            val snapshot=LocalWork.read(c,"snapshot")
            require(snapshot.getString("scope")==scope)
            val kind=request.getString("kind")
            val form=requireNotNull(forms[kind])
            val id=request.getString("record")
            require(id.matches(Regex("[a-fA-F0-9-]{36}")))
            require(page.encodedPath?.trimEnd('/')==form.route+"/"+id)
            val rows=snapshot.getJSONObject("records").getJSONArray(form.section)
            val edit=(0 until rows.length()).mapNotNull { rows.getJSONObject(it).optJSONObject("edit") }
                .first { it.optString("kind")==kind && it.optString("id")==id && it.optString("section")==form.section }
            if(edit.getInt("version")!=request.getInt("version"))
                return reply.put("reason","stale")
            val patch=request.getJSONObject("patch")
            val fields=edit.getJSONObject("fields")
            require(patch.length()>0)
            for(key in patch.keys()){
                require(key in form.keys && fields.has(key))
                val value=patch.get(key)
                require(value is String && value.length<=10000)
                fields.put(key,value)
            }
            require(scope==ChatFiles.scope(c))
            if(Edits.read(c).has(scope+":"+Edits.key(edit)))
                return reply.put("reason","pending")
            Edits.change(c,scope,edit)
            reply.put("queued",true)
        }.getOrElse { reply }
    }
}
