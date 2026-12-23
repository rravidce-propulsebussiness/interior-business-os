package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONObject

/** Classification uses the exact saved lead and current company service choices.
 * An offline request never changes the authoritative displayed category. */
internal object LeadCategoryCommand {
    const val KIND="cmd_lead_category"

    fun valid(owner:String,id:String,input:JSONObject,props:JSONObject):Boolean=runCatching {
        require(owner.length==73 && NativeCallUiPolicy.validConnection(owner.substringBefore(':')) &&
            NativeCallUiPolicy.validConnection(owner.substringAfter(':')) && NativeCallUiPolicy.validConnection(id))
        require(input.keys().asSequence().toSet()==setOf("leadId","version","category") && input.opt("leadId")==id)
        val version=input.opt("version")
        require(version is Int && version>0)
        val category=input.opt("category")
        require(category in setOf("construction","interior"))
        val lead=props.getJSONObject("lead")
        val rights=props.getJSONObject("permissions")
        require(lead.opt("id")==id && lead.opt("organization_id")==owner.substringAfter(':') &&
            lead.opt("version")==version && lead.optString("lifecycle") in setOf("open","won","lost") &&
            rights.opt("view")==true && rights.opt("manage")==true && !props.has("phoneCategoryState"))
        val choices=props.getJSONArray("serviceOptions")
        require((0 until choices.length()).any { choices.opt(it)==category } && props.opt("category")!=category)
        true
    }.getOrDefault(false)

    fun allowed(c:Context,owner:String,menu:String,page:Uri,id:String,input:JSONObject):Boolean=runCatching {
        val base="editor:$owner:$menu:quotation-options"
        require(ModuleRuntime.enabled(c) && owner==ChatFiles.scope(c) && base==QuotationRuntime.key(c) &&
            page.encodedPath=="/dashboard/crm/leads/$id")
        val options=ModuleRuntime.read(c,page,base)?:return false
        require(options.optString("module")==LeadWorkspaces.PREFIX+id && options.optLong("expires")>System.currentTimeMillis())
        valid(owner,id,input,options.getJSONObject("props")) &&
            owner==ChatFiles.scope(c) && base==QuotationRuntime.key(c)
    }.getOrDefault(false)

    fun state(owner:String,id:String,queue:JSONObject):String? {
        val entry=queue.optJSONObject("$owner:$KIND:$id")?:return null
        return if(entry.has("error"))"review" else "pending"
    }

    fun mark(props:JSONObject,owner:String,id:String,queue:JSONObject) {
        props.remove("phoneCategoryState")
        state(owner,id,queue)?.let {props.put("phoneCategoryState",it)}
    }
}
