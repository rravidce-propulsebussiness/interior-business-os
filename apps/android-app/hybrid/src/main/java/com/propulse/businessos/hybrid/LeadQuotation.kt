package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONObject

/** One additional choice for a deep link or draft. Never extend a saved grant
 * or copy a short-lived detail into the durable quotation options. */
internal object LeadQuotation {
    data class Source(val id:String,val version:String,val issued:Long,val expires:Long)

    fun attach(c:Context,base:String,owner:String,options:JSONObject,id:String):Source? {
        if(!NativeCallUiPolicy.validConnection(id) || !ModuleRuntime.enabled(c))return null
        val leads=options.getJSONArray("leads")
        if((0 until leads.length()).any { leads.getJSONObject(it).getString("id")==id })return null
        val detail=ModuleRuntime.read(c,Uri.parse("/dashboard/crm/leads/$id"),base)?:return null
        val directory=LocalWork.header(c,"$base:module:leads")
        if(owner!=ChatFiles.scope(c) || base!=QuotationRuntime.key(c))return null
        return append(options,id,owner,directory,detail,System.currentTimeMillis())
    }

    fun append(options:JSONObject,id:String,owner:String,directory:JSONObject,detail:JSONObject,now:Long):Source? {
        if(directory.optString("mobileScope")!=owner || directory.optString("module")!="leads" ||
            directory.opt("directoryComplete")!=true || detail.optString("module")!=LeadWorkspaces.PREFIX+id)return null
        val verified=directory.getLong("verified")
        val duration=directory.optLong("leaseMs",OfflineGrant.DAY)
        val issued=detail.getLong("verified")
        val expires=detail.getLong("expires")
        if(!OfflineGrant.valid(verified,duration,now) || expires-issued !in 1L..OfflineGrant.DAY ||
            !OfflineGrant.valid(issued,expires-issued,now))return null
        val props=detail.getJSONObject("props")
        val permissions=props.getJSONObject("permissions")
        val lead=props.getJSONObject("lead")
        val source=props.optJSONObject("quoteDefaults")?:return null
        val industry=source.getString("industryKey")
        val industries=options.getJSONArray("industries")
        if(lead.optString("id")!=id || lead.optString("organization_id")!=owner.substringAfter(':') ||
            permissions.opt("view")!=true || permissions.opt("quote")!=true ||
            industry !in setOf("construction","interior") || props.optString("category")!=industry ||
            (0 until industries.length()).none { industries.getJSONObject(it).optString("key")==industry })return null
        val record=JSONObject().put("id",id).put("industryKey",industry)
        for(field in listOf("name","lead_number","phone","email","location","service_type","project_size"))
            record.put(field,if(lead.isNull(field))"" else lead.getString(field))
        val floors=source.optInt("floorCount",0)
        if(industry=="construction" && floors in 1..8)record.put("floorCount",floors)
        val result=Source(id,detail.getString("version"),maxOf(verified,issued),minOf(verified+duration,expires))
        options.getJSONArray("leads").put(record)
        return result
    }
}
