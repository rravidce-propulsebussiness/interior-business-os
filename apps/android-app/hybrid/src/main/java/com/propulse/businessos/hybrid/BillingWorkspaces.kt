package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONObject

/** The register and each GST document have independent, expiring read grants. */
internal object BillingWorkspaces {
    const val PREFIX="billing-workspaces:"
    private val signature=Regex("(sales_invoice:(draft|issued)|purchase_bill:(draft|recorded)):[1-9][0-9]*")
    fun id(name:String):String?=name.removePrefix(PREFIX).takeIf {
        name.startsWith(PREFIX) && NativeCallUiPolicy.validConnection(it) && it==it.lowercase()
    }
    fun module(uri:Uri):String? {
        val path=uri.encodedPath?:return null
        if(!path.startsWith("/dashboard/billing/") || uri.encodedQuery!=null || uri.encodedFragment!=null)return null
        val name=PREFIX+path.removePrefix("/dashboard/billing/")
        return name.takeIf { id(it)!=null }
    }
    fun members(header:JSONObject,owner:String,now:Long):JSONObject? {
        val lease=header.optLong("leaseMs",OfflineGrant.DAY)
        if(header.optString("mobileScope")!=owner || header.optString("module")!="finance" ||
            !header.optString("version").matches(Regex("[0-9a-f]{64}")) || lease>OfflineGrant.DAY ||
            !OfflineGrant.valid(header.optLong("verified"),lease,now))return null
        val index=header.optJSONObject("billingIndex")?:return null
        return index.takeIf { index.length()<=100 && index.keys().asSequence().all { key ->
            id(PREFIX+key)!=null && signature.matches(index.optString(key))
        } }
    }
    fun permits(props:JSONObject,target:String,owner:String,index:JSONObject):Boolean {
        val doc=props.optJSONObject("doc")?:return false
        val key=listOf("kind","status","version").joinToString(":"){doc.optString(it)}
        return props.optString("organizationId")==owner.substringAfter(':') &&
            doc.optString("id")==target && doc.optJSONArray("lines")!=null &&
            signature.matches(key) && index.optString(target)==key
    }
    fun pending(index:JSONObject,after:String,limit:Int=5):List<String>{
        val ids=index.keys().asSequence().toList()
        if(ids.isEmpty())return emptyList()
        val start=ids.indexOf(after)+1
        return (0 until minOf(ids.size,limit)).map { ids[(start+it)%ids.size] }
    }
    fun header(c:Context,base:String,owner:String):JSONObject? {
        val value=LocalWork.header(c,"$base:module:finance")
        return value.takeIf { owner==ChatFiles.scope(c) && base==QuotationRuntime.key(c) &&
            members(value,owner,System.currentTimeMillis())!=null }
    }
}
