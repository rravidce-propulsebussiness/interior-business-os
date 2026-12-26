package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONObject

/** Reuse the same five typed project fields as mobile-fields.ts. A complete
 * per-project grant can supply an edit descriptor outside the recent-30 list;
 * it never authorizes a server commit or increments the optimistic version. */
internal object ProjectEdit {
    private val hash=Regex("[0-9a-f]{64}")
    private fun text(value:Any?)=value as? String ?: ""

    fun descriptor(owner:String,id:String,version:Int,data:JSONObject,now:Long):JSONObject?=runCatching {
        require(owner.length==73 && NativeCallUiPolicy.validConnection(owner.substringBefore(':')) &&
            NativeCallUiPolicy.validConnection(owner.substringAfter(':')) && NativeCallUiPolicy.validConnection(id) && version>0)
        val module="project-workspaces:$id"
        val duration=data.optLong("leaseMs",OfflineGrant.DAY)
        require(data.optString("mobileScope")==owner && hash.matches(data.optString("version")) &&
            duration<=OfflineGrant.DAY && OfflineGrant.valid(data.optLong("verified"),duration,now))
        val options=data.getJSONObject("options")
        require(options.getString("module")==module)
        val rows=options.getJSONObject("props").getJSONArray("details")
        require(rows.length()==1)
        val entry=rows.getJSONObject(0)
        val view=entry.getJSONObject("data")
        val org=owner.substringAfter(':')
        require(entry.getString("id")==id && view.getJSONObject("project").getString("id")==id &&
            view.getString("org")==org && view.getJSONObject("permissions").opt("manage")==true)
        val raw=view.getJSONObject("projectRaw")
        val revision=raw.opt("version")
        require(raw.getString("id")==id && raw.getString("organization_id")==org &&
            (revision is Int || revision is Long) && (revision as Number).toLong()==version.toLong() &&
            !raw.optBoolean("is_sales_prospect") && !raw.optBoolean("removed_from_workspace"))
        val address=raw.optJSONObject("site_address")
        val line=address?.opt("line1")?.takeUnless {it==JSONObject.NULL} ?: raw.opt("site_address")
        val fields=JSONObject().put("name",text(raw.opt("name"))).put("site_address",text(line))
            .put("city",text(address?.opt("city"))).put("region",text(address?.opt("region")))
            .put("notes",text(raw.opt("notes")))
        JSONObject().put("kind","projects").put("id",id).put("version",version).put("section","Projects").put("fields",fields)
    }.getOrNull()

    fun read(c:Context,owner:String,menu:String,id:String,version:Int):JSONObject?=runCatching {
        if(!NativeCallUiPolicy.validConnection(id))return null
        val base="editor:$owner:$menu:quotation-options"
        if(owner!=ChatFiles.scope(c) || base!=QuotationRuntime.key(c) || !ProjectWorkspaces.member(c,base,owner,id))return null
        val module="project-workspaces:$id"
        val uri=Uri.parse(c.getString(R.string.business_os_origin)+"/dashboard/projects/$id")
        val saved=LocalWork.directory(c,"$base:module:$module",DirectoryQuery(module,uri))
        descriptor(owner,id,version,saved,System.currentTimeMillis())?.takeIf {
            owner==ChatFiles.scope(c) && base==QuotationRuntime.key(c) && ProjectWorkspaces.member(c,base,owner,id)
        }
    }.getOrNull()
}
