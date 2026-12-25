package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONObject

/** The current detailed lead, not an old recent-list descriptor, controls
 * the four supported offline fields and their optimistic record version. */
internal object LeadEdit {
    fun descriptor(owner:String,id:String,version:Int,saved:JSONObject,now:Long):JSONObject?=runCatching {
        require(owner.length==73 && NativeCallUiPolicy.validConnection(owner.substringBefore(':')) &&
            NativeCallUiPolicy.validConnection(owner.substringAfter(':')) && NativeCallUiPolicy.validConnection(id) && version>0)
        val duration=saved.optLong("leaseMs",OfflineGrant.DAY)
        require(saved.optString("mobileScope")==owner && saved.optString("version").matches(Regex("[0-9a-f]{64}")) &&
            duration<=OfflineGrant.DAY && OfflineGrant.valid(saved.optLong("verified"),duration,now))
        val options=saved.getJSONObject("options")
        require(options.getString("module")==LeadWorkspaces.PREFIX+id)
        val props=options.getJSONObject("props")
        val access=props.getJSONObject("access")
        val rows=props.getJSONArray("details")
        require(rows.length()==1)
        val row=rows.getJSONObject(0)
        val view=row.getJSONObject("data")
        val raw=view.getJSONObject("lead")
        val revision=raw.opt("version")
        require(row.getString("id")==id && raw.getString("id")==id && raw.getString("organization_id")==owner.substringAfter(':') &&
            access.getString("leadId")==id && access.getString("organizationId")==owner.substringAfter(':') &&
            access.getJSONObject("permissions").opt("manage")==true && view.getJSONObject("permissions").opt("manage")==true &&
            access.getJSONObject("permissions").opt("view")==true && view.getJSONObject("permissions").opt("view")==true &&
            (revision is Int || revision is Long) && (revision as Number).toLong()==version.toLong() &&
            raw.optString("lifecycle") in setOf("open","lost","won"))
        val fields=JSONObject()
        for(key in listOf("name","phone","location","notes"))fields.put(key,raw.opt(key) as? String ?: "")
        JSONObject().put("kind","leads").put("id",id).put("version",version).put("section","Leads").put("fields",fields)
    }.getOrNull()

    fun read(c:Context,owner:String,menu:String,id:String,version:Int):JSONObject?=runCatching {
        if(!NativeCallUiPolicy.validConnection(id))return null
        val base="editor:$owner:$menu:quotation-options"
        if(owner!=ChatFiles.scope(c) || base!=QuotationRuntime.key(c) || !LeadWorkspaces.member(c,base,owner,id))return null
        val name=LeadWorkspaces.PREFIX+id
        val uri=Uri.parse("/dashboard/crm/leads/$id")
        val saved=LocalWork.directory(c,"$base:module:$name",DirectoryQuery(name,uri))
        descriptor(owner,id,version,saved,System.currentTimeMillis())?.takeIf {
            owner==ChatFiles.scope(c) && base==QuotationRuntime.key(c) && LeadWorkspaces.member(c,base,owner,id)
        }
    }.getOrNull()
}
