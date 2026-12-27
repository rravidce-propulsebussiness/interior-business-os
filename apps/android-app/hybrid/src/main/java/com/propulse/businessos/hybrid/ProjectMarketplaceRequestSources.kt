package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import java.math.BigInteger
import java.util.Locale
import org.json.JSONArray
import org.json.JSONObject

/** A purchase choice binds the approved demand and the exact published offer.
 * Currency, quantities and prices are never inferred from UI labels. */
internal object ProjectMarketplaceRequestSources {
    const val MAX_VERSION=2147483646L
    const val MAX_SOURCES=250
    const val MAX_OFFERS=100
    val units=setOf("bags","kg","tonnes","litres","nos","sqft","sqm","cft","cum","yards","metres","feet")
    private fun fields(value:JSONObject)=value.keys().asSequence().toSet()
    fun uuid(value:String)=NativeCallUiPolicy.validConnection(value) && value==value.lowercase(Locale.ROOT)
    fun context(value:String)=ProjectStageLifecycleSources.context(value)
    fun version(value:Any?)=(value is Int || value is Long) && (value as Number).toLong() in 0..MAX_VERSION
    private fun text(value:Any?,min:Int,max:Int):Boolean=value is String && value.length<=max*2 &&
        '\u0000' !in value && Charsets.UTF_8.newEncoder().canEncode(value) && value.codePointCount(0,value.length) in min..max
    private fun decimal(value:Any?,places:Int,max:String):BigInteger?=runCatching {
        require(value is String && value.length<=30 && Regex("(0|[1-9][0-9]*)\\.[0-9]{$places}").matches(value))
        BigInteger(value.replace(".","")).also {require(it.signum()>0 && it<=BigInteger(max))}
    }.getOrNull()
    fun quantity(value:Any?)=decimal(value,3,"1000000000")
    fun price(value:Any?)=decimal(value,2,"10000000000000")
    fun minimum(value:Any?)=decimal(value,3,"99999999999999")
    fun totalValue(value:Any?)=decimal(value,2,"10000000000000000")
    fun total(quantity:String,price:String):String?=runCatching {
        val cents=(requireNotNull(quantity(quantity))*requireNotNull(price(price))+BigInteger.valueOf(500))/BigInteger.valueOf(1000)
        require(cents.signum()>0 && cents<=BigInteger("10000000000000000"))
        val parts=cents.divideAndRemainder(BigInteger.valueOf(100))
        parts[0].toString()+"."+parts[1].toString().padStart(2,'0')
    }.getOrNull()
    private val aliases=mapOf("ton" to "tonnes","mt" to "tonnes","tonne" to "tonnes","liter" to "litres","litre" to "litres",
        "piece" to "nos","pieces" to "nos","number" to "nos","unit" to "nos","units" to "nos","pcs" to "nos","bag" to "bags",
        "kilogram" to "kg","kilograms" to "kg","square feet" to "sqft","square foot" to "sqft","square meters" to "sqm","square metres" to "sqm",
        "cubic feet" to "cft","cubic foot" to "cft","cubic meters" to "cum","cubic metres" to "cum","meter" to "metres","meters" to "metres",
        "metre" to "metres","foot" to "feet","yard" to "yards")
    fun normalizeUnit(value:String):String=value.trim(' ').lowercase(Locale.ROOT).let {aliases[it]?:it}
    data class Target(val projectId:String,val materialId:String,val item:String,val quantity:String,val unit:String,val context:String,val version:Long) {
        val id get()=materialId
        fun publicJson()=JSONObject().put("materialId",materialId).put("item",item).put("quantity",quantity).put("unit",unit).put("context",context).put("version",version)
        fun json()=publicJson().put("projectId",projectId)
    }
    data class Offer(val productId:String,val name:String,val sku:String,val unit:String,val price:String,val minQuantity:String,val currency:String,
                     val sellerId:String,val sellerOrganizationId:String,val sellerName:String,val context:String,val version:Long) {
        fun json()=JSONObject().put("productId",productId).put("name",name).put("sku",sku).put("unit",unit).put("price",price)
            .put("minQuantity",minQuantity).put("currency",currency).put("sellerId",sellerId).put("sellerOrganizationId",sellerOrganizationId)
            .put("sellerName",sellerName).put("context",context).put("version",version)
    }
    fun target(value:JSONObject):Target {
        require(fields(value)==setOf("projectId","materialId","item","quantity","unit","context","version") && uuid(value.optString("projectId")))
        val raw=JSONObject(value.toString());raw.remove("projectId");metadata(raw)
        return Target(value.getString("projectId"),value.getString("materialId"),value.getString("item"),value.getString("quantity"),
            value.getString("unit"),value.getString("context"),value.getLong("version"))
    }
    fun selected(project:String,value:JSONObject):Target {
        metadata(value);return target(JSONObject(value.toString()).put("projectId",project))
    }
    fun metadata(value:JSONObject):JSONObject {
        require(fields(value)==setOf("materialId","item","quantity","unit","context","version") && uuid(value.optString("materialId")) &&
            text(value.opt("item"),2,200) && quantity(value.opt("quantity"))!=null && value.optString("unit") in units &&
            ProjectStageLifecycleSources.context(value.optString("context")) && version(value.opt("version")))
        return JSONObject(value.toString())
    }
    fun offer(value:JSONObject):Offer {
        require(fields(value)==setOf("productId","name","sku","unit","price","minQuantity","currency","sellerId","sellerOrganizationId","sellerName","context","version") &&
            uuid(value.optString("productId")) && uuid(value.optString("sellerId")) && uuid(value.optString("sellerOrganizationId")) &&
            text(value.opt("name"),2,160) && text(value.opt("sku"),1,64) && text(value.opt("unit"),1,30) && text(value.opt("sellerName"),2,150) &&
            price(value.opt("price"))!=null && minimum(value.opt("minQuantity"))!=null && value.optString("currency").matches(Regex("[A-Z]{3}")) &&
            ProjectStageLifecycleSources.context(value.optString("context")) && version(value.opt("version")))
        return Offer(value.getString("productId"),value.getString("name"),value.getString("sku"),value.getString("unit"),value.getString("price"),value.getString("minQuantity"),
            value.getString("currency"),value.getString("sellerId"),value.getString("sellerOrganizationId"),value.getString("sellerName"),value.getString("context"),value.getLong("version"))
    }
    fun inventory(rows:JSONArray):JSONArray {
        require(rows.length()<=MAX_SOURCES);val seen=mutableSetOf<String>();val out=JSONArray()
        for(i in 0 until rows.length()) {val row=metadata(rows.getJSONObject(i));require(seen.add(row.getString("materialId")));out.put(row)}
        return out
    }
    fun offers(rows:JSONArray):List<Offer> {
        require(rows.length()<=MAX_OFFERS);val values=(0 until rows.length()).map {offer(rows.getJSONObject(it))}
        require(values.map {it.productId}.distinct().size==values.size);return values
    }
    fun offerInventory(rows:JSONArray)=JSONArray(offers(rows).map {it.json()})
    fun compatible(target:Target,offer:Offer):Boolean=runCatching {
        target(target.json());offer(offer.json())
        target.unit==normalizeUnit(offer.unit) && requireNotNull(quantity(target.quantity))>=requireNotNull(minimum(offer.minQuantity)) && total(target.quantity,offer.price)!=null
    }.getOrDefault(false)
    data class Grant(val target:Target?,val submit:Boolean,val offers:List<Offer>) {
        val writable get()=target!=null && submit
        fun current(offer:Offer)=writable && offers.any {it==offer} && compatible(requireNotNull(target),offer)
        fun compatibleOffers()=target?.let {target->offers.filter {compatible(target,it)}}?:emptyList()
    }
    fun grant(header:JSONObject,owner:String,project:String,material:String,now:Long,member:Boolean):Grant?=runCatching {
        require(uuid(material) && ProjectScheduleSources.readable(header,owner,project,now,member))
        val access=header.getJSONObject("projectAccess");val capability=access.getJSONObject("marketplaceRequest")
        require(access.optString("organizationId")==owner.substringAfter(':') && access.optString("projectId")==project &&
            fields(capability)==setOf("schemaVersion","complete","submit") && capability.opt("schemaVersion")==1 &&
            capability.opt("complete")==true && capability.opt("submit") is Boolean)
        val source=inventory(header.getJSONArray("marketplaceRequestMembers"))
        val current=(0 until source.length()).map {source.getJSONObject(it)}.singleOrNull {it.getString("materialId")==material}
        val offers=offers(header.getJSONArray("marketplaceRequestOffers"))
        require(offers.none {it.sellerOrganizationId==owner.substringAfter(':')} && offers.map {it.currency}.distinct().size<=1)
        Grant(current?.let {selected(project,it)},capability.getBoolean("submit"),offers)
    }.getOrNull()
    fun seed()=JSONObject().put("offer",JSONObject.NULL)
    data class Snapshot(val grant:Grant,val expected:Map<String,String>)
    fun read(c:Context,owner:String,menu:String,project:String,material:String):Snapshot {
        require(uuid(material))
        val read=ProjectScheduleSources.readProject(c,owner,menu,project)
        return Snapshot(grant(read.header,owner,project,material,System.currentTimeMillis(),true)?:Grant(null,false,emptyList()),read.expected)
    }
    fun route(page:Uri,project:String,action:String):Boolean {
        if(!uuid(project) || action !in setOf("read","save","submit","start","startFresh","history","checkReceipt"))return false
        if(action in setOf("read","save","history","checkReceipt"))return page.encodedPath=="/dashboard" || page.encodedPath?.startsWith("/dashboard/")==true
        return ProjectWorkspaces.module(page)==ProjectWorkspaces.PREFIX+project
    }
}
