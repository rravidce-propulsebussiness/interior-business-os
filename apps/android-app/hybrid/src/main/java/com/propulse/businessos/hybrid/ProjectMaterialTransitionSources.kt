package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import java.math.BigInteger
import java.time.LocalDate
import org.json.JSONArray
import org.json.JSONObject

/** Material state and explicit action grants. Date policy authorizes a new
 * delivery change; it never changes the identity of an original receipt. */
internal object ProjectMaterialTransitionSources {
    const val MAX_WRITE_VERSION=2147483600L
    const val MAX_SOURCES=250
    val actions=listOf("approve","reject","place_outside_order","update_eta","confirm_received","order_amount")
    val statuses=setOf("requested","approved","ordered","received","rejected")
    val sources=setOf("undecided","marketplace","outside")
    val windows=setOf("morning","afternoon","evening","anytime")
    private val stateFields=setOf("status","source","reference","deliveryDate","deliveryWindow","orderAmount","receivedQuantity","decisionNote","marketplaceOrderId","marketplaceStatus")
    private val targetFields=stateFields+setOf("materialId","item","quantity","unit","context","version")
    private fun fields(value:JSONObject)=value.keys().asSequence().toSet()
    fun uuid(value:String)=ProjectStageQcSources.uuid(value)
    fun context(value:String)=ProjectStageLifecycleSources.context(value)
    fun version(value:Any?)=(value is Int || value is Long) && (value as Number).toLong() in 0..2147483647L
    fun date(value:String)=ProjectScheduleSources.date(value)
    private fun text(value:Any?,min:Int,max:Int)=value is String && value.length<=max*2 && ProjectStageQcSources.unicode(value) && value.codePointCount(0,value.length) in min..max
    private fun decimal(value:Any?,places:Int,max:String,zero:Boolean=false):Boolean=runCatching {
        require(value is String && value.length<=30 && Regex("(0|[1-9][0-9]*)\\.[0-9]{$places}").matches(value))
        val number=BigInteger(value.replace(".",""));(if(zero)number.signum()>=0 else number.signum()>0) && number<=BigInteger(max)
    }.getOrDefault(false)
    data class State(val status:String,val source:String,val reference:String,val deliveryDate:String?,val deliveryWindow:String?,val orderAmount:String?,val receivedQuantity:String?,
                     val decisionNote:String?,val marketplaceOrderId:String?,val marketplaceStatus:String?) {
        fun json()=JSONObject().put("status",status).put("source",source).put("reference",reference).put("deliveryDate",deliveryDate?:JSONObject.NULL)
            .put("deliveryWindow",deliveryWindow?:JSONObject.NULL).put("orderAmount",orderAmount?:JSONObject.NULL).put("receivedQuantity",receivedQuantity?:JSONObject.NULL)
            .put("decisionNote",decisionNote?:JSONObject.NULL).put("marketplaceOrderId",marketplaceOrderId?:JSONObject.NULL).put("marketplaceStatus",marketplaceStatus?:JSONObject.NULL)
    }
    fun state(value:JSONObject):State {
        require(fields(value)==stateFields && value.optString("status") in statuses && value.optString("source") in sources && text(value.opt("reference"),0,500))
        fun nullable(key:String,valid:(String)->Boolean):String? {
            if(value.isNull(key))return null
            require(value.opt(key) is String && valid(value.getString(key)));return value.getString(key)
        }
        return State(value.getString("status"),value.getString("source"),value.getString("reference"),nullable("deliveryDate",::date),nullable("deliveryWindow"){it in windows},
            nullable("orderAmount"){decimal(it,2,"10000000000",true)},nullable("receivedQuantity"){decimal(it,3,"99999999999999")},
            nullable("decisionNote"){text(it,3,1000)},nullable("marketplaceOrderId",::uuid),nullable("marketplaceStatus"){it in setOf("requested","accepted","rejected")})
    }
    data class Target(val projectId:String,val materialId:String,val item:String,val quantity:String,val unit:String,val context:String,val version:Long,val state:State) {
        val id get()=materialId
        val status get()=state.status
        fun publicJson()=state.json().put("materialId",materialId).put("item",item).put("quantity",quantity).put("unit",unit).put("context",context).put("version",version)
        fun json()=publicJson().put("projectId",projectId)
    }
    fun target(value:JSONObject):Target {
        require(fields(value)==targetFields+"projectId" && uuid(value.optString("projectId")) && version(value.opt("version")))
        val raw=JSONObject(value.toString());raw.remove("projectId");return selected(value.getString("projectId"),raw)
    }
    fun selected(project:String,value:JSONObject):Target {
        require(uuid(project) && fields(value)==targetFields && uuid(value.optString("materialId")) && value.opt("item") is String)
        val item=value.getString("item");val trimmed=item.trim(' ')
        require(item.length<=2000 && ProjectStageQcSources.unicode(item) && trimmed.codePointCount(0,trimmed.length) in 2..200 &&
            decimal(value.opt("quantity"),3,"100000000000") && value.optString("unit") in ProjectMarketplaceRequestSources.units &&
            context(value.optString("context")) && version(value.opt("version")))
        val stateValue=JSONObject();stateFields.forEach {stateValue.put(it,value.get(it))}
        return Target(project,value.getString("materialId"),item,value.getString("quantity"),value.getString("unit"),value.getString("context"),value.getLong("version"),state(stateValue))
    }
    fun seed(target:Target?=null)=JSONObject().put("action","").put("decision_note",target?.state?.decisionNote?:"").put("reference",target?.state?.reference?:"")
        .put("delivery_date",target?.state?.deliveryDate?:"").put("delivery_window",if(target==null)"" else target.state.deliveryWindow?:"evening")
        .put("order_amount",target?.state?.orderAmount?:"").put("received_quantity","")
    fun metadata(value:JSONObject):JSONObject {
        require(fields(value)==targetFields+setOf("actions","currentValues") || fields(value)==targetFields+setOf("actions","blockers","currentValues"))
        val raw=JSONObject();targetFields.forEach {raw.put(it,value.get(it))};val target=selected("00000000-0000-4000-8000-000000000000",raw)
        val allowed=value.getJSONArray("actions");require(allowed.length()<=actions.size);val entries=(0 until allowed.length()).map {allowed.getString(it)}
        require(entries.distinct().size==entries.size && entries.all {it in actions} && (target.version<=MAX_WRITE_VERSION || entries.isEmpty()))
        if(value.has("blockers")) {
            val blockers=value.getJSONArray("blockers");require(blockers.length()<=100 && (0 until blockers.length()).all {blockers.opt(it) is String && blockers.getString(it).length<=1000})
        }
        val values=value.getJSONObject("currentValues");ProjectMaterialTransitionCommands.validateValues(values);require(values.getString("action").isEmpty())
        return raw.put("actions",JSONArray(actions.filter {it in entries})).put("currentValues",JSONObject(values.toString()))
    }
    fun inventory(rows:JSONArray):JSONArray {
        require(rows.length()<=MAX_SOURCES);val out=JSONArray();val seen=mutableSetOf<String>()
        for(i in 0 until rows.length()) {val row=metadata(rows.getJSONObject(i));require(seen.add(row.getString("materialId")));out.put(row)}
        return out
    }
    data class Policy(val today:String,val minDate:String,val maxDate:String) {
        fun json()=JSONObject().put("today",today).put("minDate",minDate).put("maxDate",maxDate)
        fun accepts(value:String)=date(value) && value>=minDate && value<=maxDate
    }
    fun policy(value:JSONObject):Policy {
        require(fields(value)==setOf("today","minDate","maxDate") && fields(value).all {value.opt(it) is String && date(value.getString(it))})
        val today=value.getString("today");require(value.getString("minDate")==today && value.getString("maxDate")==LocalDate.parse(today).plusDays(365).toString())
        return Policy(today,value.getString("minDate"),value.getString("maxDate"))
    }
    data class Grant(val target:Target?,val policy:Policy?,val submit:Boolean,val actions:Set<String>,val rawSeed:String=seed().toString()) {
        val writable get()=submit && target!=null && target.version<=MAX_WRITE_VERSION && policy!=null && actions.isNotEmpty()
        fun seed()=JSONObject(rawSeed)
        fun accepts(values:JSONObject)=writable && values.optString("action") in actions &&
            (values.optString("action") !in setOf("place_outside_order","update_eta") || policy?.accepts(values.optString("delivery_date"))==true)
    }
    fun grant(header:JSONObject,owner:String,project:String,material:String,now:Long,member:Boolean):Grant?=runCatching {
        require(uuid(material) && ProjectScheduleSources.readable(header,owner,project,now,member))
        val access=header.getJSONObject("projectAccess");val capability=access.getJSONObject("materialTransition")
        require(access.optString("projectId")==project && access.optString("organizationId")==owner.substringAfter(':') &&
            fields(capability)==setOf("schemaVersion","complete","submit") && capability.opt("schemaVersion")==1 && capability.opt("complete")==true && capability.opt("submit") is Boolean)
        val entries=inventory(header.getJSONArray("materialTransitionMembers"));val source=(0 until entries.length()).map {entries.getJSONObject(it)}.singleOrNull {it.getString("materialId")==material}
        val target=source?.let {val raw=JSONObject(it.toString());raw.remove("actions");raw.remove("currentValues");selected(project,raw)}
        val policy=if(header.isNull("materialTransitionPolicy"))null else policy(header.getJSONObject("materialTransitionPolicy"))
        val actions=source?.getJSONArray("actions")?.let {list->(0 until list.length()).map {list.getString(it)}.toSet()}?:emptySet()
        require(!capability.getBoolean("submit") || policy!=null)
        Grant(target,policy,capability.getBoolean("submit"),actions,source?.getJSONObject("currentValues")?.toString()?:seed().toString())
    }.getOrNull()
    data class Snapshot(val grant:Grant,val expected:Map<String,String>)
    fun read(c:Context,owner:String,menu:String,project:String,material:String):Snapshot {
        require(uuid(material));val read=ProjectScheduleSources.readProject(c,owner,menu,project)
        return Snapshot(grant(read.header,owner,project,material,System.currentTimeMillis(),true)?:Grant(null,null,false,emptySet()),read.expected)
    }
    fun route(page:Uri,project:String,action:String):Boolean {
        if(!uuid(project) || action !in setOf("read","save","submit","start","startFresh","history","checkReceipt"))return false
        if(action in setOf("read","save","history","checkReceipt"))return page.encodedPath=="/dashboard" || page.encodedPath?.startsWith("/dashboard/")==true
        return ProjectWorkspaces.module(page)==ProjectWorkspaces.PREFIX+project
    }
}
