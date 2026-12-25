package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

/** Keep readable stale values separate from permission to write a new edit. */
internal object QuotationEdits {
    private fun acknowledged(old:JSONObject,next:JSONObject):Boolean=runCatching {
        val input=old.getJSONObject("input")
        val saved=next.getJSONObject("input")
        val id=input.getString("id")
        require(old.optString("kind")=="sft" && next.optString("kind")=="sft" &&
            old.optString("state")=="sending" && next.optString("state")=="done" &&
            NativeCallUiPolicy.validConnection(id) && saved.optString("id")==id && next.optString("remote")==id &&
            input.opt("version").let {it is Int || it is Long} && saved.opt("version").let {it is Int || it is Long} &&
            input.getLong("version")>0 && input.getLong("version")<Long.MAX_VALUE && saved.getLong("version")==input.getLong("version")+1 &&
            saved.keys().asSequence().toSet()==setOf("id","version") && !old.has("file") && !next.has("file") &&
            !old.has("recovery") && !next.has("recovery"))
        fun identity(row:JSONObject)=JSONObject(row.toString()).apply {
            for(name in listOf("state","input","remote","claim","error"))remove(name)
        }
        EditorRecovery.fingerprint(identity(old))==EditorRecovery.fingerprint(identity(next))
    }.getOrDefault(false)

    fun allowed(header:JSONObject,owner:String,id:String,version:Long,now:Long,price:Boolean,exact:Boolean=true):Boolean {
        if(!NativeCallUiPolicy.validConnection(id) || version<=0 ||
            !QuotationWorkspaces.permits(header,Uri.parse("/dashboard/quotations/$id/studio"),owner))return false
        val duration=header.optLong("leaseMs",OfflineGrant.DAY)
        if(!header.optString("version").matches(Regex("[a-f0-9]{64}")) || duration>OfflineGrant.DAY ||
            !OfflineGrant.valid(header.optLong("verified"),duration,now))return false
        val access=header.getJSONObject("quotationAccess")
        val permissions=access.getJSONObject("permissions")
        return access.optString("revisionStatus")=="draft" && permissions.opt("edit")==true &&
            (!price || permissions.opt("price")==true) && (!exact || access.optLong("revisionVersion")==version)
    }

    fun allowed(c:Context,owner:String,menu:String,id:String,version:Long,price:Boolean,exact:Boolean=true):Boolean=runCatching {
        val base="editor:$owner:$menu:quotation-options"
        if(base!=QuotationRuntime.key(c) || owner!=ChatFiles.scope(c))return false
        val header=LocalWork.header(c,"$base:module:${QuotationWorkspaces.PREFIX}$id")
        allowed(header,owner,id,version,System.currentTimeMillis(),price,exact) &&
            QuotationWorkspaces.member(c,base,owner,id,header.getJSONObject("quotationAccess").getString("quotationId")) &&
            base==QuotationRuntime.key(c) && owner==ChatFiles.scope(c)
    }.getOrDefault(false)

    fun validateChanges(prior:JSONArray,rows:JSONArray,authorize:(String,Long)->Boolean) {
        val existing=(0 until prior.length()).map {prior.getJSONObject(it)}.associateBy {it.getString("key")}
        for(i in 0 until rows.length()) {
            val row=rows.getJSONObject(i)
            if(row.optString("kind")!="sft")continue
            val old=existing[row.getString("key")]
            if(old!=null && EditorRecovery.fingerprint(old)==EditorRecovery.fingerprint(row))continue
            if(old?.optString("state")=="sending" && row.optString("state")=="done") {
                require(acknowledged(old,row)) { "Quotation acknowledgement does not match the sending measurements." }
                continue
            }
            if(row.optString("state")=="sending" || old?.optString("state")=="sending")
                require(old!=null && EditorRecovery.fingerprint(old.optJSONObject("input"))==EditorRecovery.fingerprint(row.optJSONObject("input"))) {
                    "Sending measurements cannot be replaced. Keep the original phone copy for review."
                }
            val input=row.getJSONObject("input")
            require(input.opt("version") is Int || input.opt("version") is Long)
            require(authorize(input.getString("id"),input.getLong("version"))) {
                "This quotation changed or editing access expired. Reopen it before changing the saved measurements."
            }
        }
    }

    fun validateChanges(c:Context,owner:String,menu:String,prior:JSONArray,rows:JSONArray) {
        if(!ModuleRuntime.enabled(c))return
        validateChanges(prior,rows) {id,version->allowed(c,owner,menu,id,version,true)}
    }
}
