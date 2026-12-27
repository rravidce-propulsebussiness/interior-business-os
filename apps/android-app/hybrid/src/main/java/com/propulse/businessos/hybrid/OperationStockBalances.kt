package com.propulse.businessos.hybrid

import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

/** Paged balances are current inventory reads only. The all-project read scope
 * is never converted to the explicit company authoring scope. */
internal object OperationStockBalances {
    const val PREFIX="operation-stock-balances:"
    const val PATH="/dashboard/operations/stock"
    data class Page(val projectId:String?,val page:Int) {
        init {require(projectId==null || OperationStockSources.uuid(projectId));require(page in 1..10000)}
        val module get()=PREFIX+(projectId?:"all")+":"+page
    }
    private fun page(value:String):Int {require(value.matches(Regex("[1-9][0-9]{0,4}")));return value.toInt().also {require(it in 1..10000)}}
    fun id(name:String):Page?=runCatching {
        require(name.startsWith(PREFIX));val parts=name.removePrefix(PREFIX).split(':');require(parts.size==2)
        Page(if(parts[0]=="all")null else parts[0].also {require(OperationStockSources.uuid(it))},page(parts[1]))
    }.getOrNull()
    fun route(uri:Uri):Page?=runCatching {
        require(uri.encodedPath==PATH && uri.encodedFragment==null)
        val values=linkedMapOf<String,String>()
        if(uri.encodedQuery!=null)for(part in uri.encodedQuery!!.split('&')) {
            val pair=part.split('=');require(pair.size==2 && pair[0] in setOf("project","page") && pair[0] !in values)
            if(pair[0]=="project")require(OperationStockSources.uuid(pair[1])) else page(pair[1]);values[pair[0]]=pair[1]
        }
        Page(values["project"],values["page"]?.let(::page)?:1)
    }.getOrNull()
    fun rows(value:JSONArray):JSONArray {
        require(value.length()<=25);val seen=mutableSetOf<String>()
        for(i in 0 until value.length()) {
            val row=value.getJSONObject(i);require(OperationStockSources.fields(row)==setOf("location_id","lot_id","variant_id","location","material","unit","available"))
            for(field in listOf("location_id","lot_id","variant_id"))require(OperationStockSources.uuid(row.optString(field)))
            for(field in listOf("location","material","unit","available"))require(row.opt(field) is String)
            require(row.getString("available").length<=128 && row.getString("available").matches(Regex("-?[0-9]+(?:\\.[0-9]{1,6})?")))
            require(seen.add(row.getString("location_id")+":"+row.getString("lot_id")))
        }
        return JSONArray(value.toString())
    }
    fun context(props:JSONObject,owner:String,expected:Page):JSONObject {
        require(OperationStockSources.owner(owner) && OperationStockSources.fields(props)==setOf("organizationId","actorId","projectId","access","result","canConsume"))
        require(props.optString("organizationId")==owner.substringAfter(':') && props.optString("actorId")==owner.substringBefore(':') && OperationStockSources.exact(props.get("projectId"),expected.projectId?:JSONObject.NULL) && OperationStockWorkspaces.directoryAccess(props.getJSONObject("access")))
        require(props.opt("canConsume") is Boolean && (expected.projectId!=null || !props.getBoolean("canConsume")))
        val result=props.getJSONObject("result");require(OperationStockSources.fields(result)==setOf("rows","total","page") && (result.opt("page") is Int || result.opt("page") is Long) && result.getInt("page")==expected.page)
        require((result.opt("total") is Int || result.opt("total") is Long) && result.getLong("total") in 0..9007199254740991L)
        val rows=rows(result.getJSONArray("rows"));require(result.getLong("total")>=rows.length())
        require(OperationPlanSnapshots.compactBytes(props)<=OperationStockSources.MAX_CONTEXT_BYTES);return JSONObject(props.toString())
    }
    fun readable(header:JSONObject,owner:String,expected:Page,now:Long):Boolean=runCatching {
        require(OperationStockSources.owner(owner) && header.optString("module")==expected.module && header.optString("mobileScope")==owner && OperationStockSources.generation(header.optString("version")))
        require(header.optString("stockBalanceOrganizationId")==owner.substringAfter(':') && header.optString("stockBalanceActorId")==owner.substringBefore(':') && OperationStockSources.exact(header.get("stockBalanceProjectId"),expected.projectId?:JSONObject.NULL))
        require(OperationStockWorkspaces.directoryAccess(header.getJSONObject("stockBalanceAccess")) && header.optInt("stockBalancePage")==expected.page)
        val duration=header.optLong("leaseMs",OfflineGrant.DAY)
        require(duration<=OfflineGrant.DAY && OfflineGrant.valid(header.optLong("verified"),duration,now));true
    }.getOrDefault(false)
    fun renderedVersion(pageVersion:String,sourceVersion:String?):String {
        require(OperationStockSources.generation(pageVersion) && (sourceVersion==null || OperationStockSources.generation(sourceVersion)))
        return LocalWork.digest(JsonUtf8.bytes(JSONObject().put("balance",pageVersion).put("stockWorkspace",sourceVersion?:JSONObject.NULL)))
    }

}
