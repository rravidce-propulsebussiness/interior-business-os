package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import java.math.BigDecimal
import org.json.JSONArray
import org.json.JSONObject

/** Complete request sources and choices remain separate from register projections. */
internal object OperationRequestSources {
    const val CREATE="request_create"
    const val SUBMIT="request_submit"
    const val APPROVE="request_approve"
    const val REJECT="request_reject"
    const val CANCEL="request_cancel"
    const val MAX_VERSION=2147483646L
    val operations=listOf(CREATE,SUBMIT,APPROVE,REJECT,CANCEL)
    val statuses=setOf("draft","submitted","approved","partially_issued","fully_issued","rejected","cancelled")
    private val identifier=Regex("[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}")
    private val contextPattern=Regex(identifier.pattern+":"+"[a-f0-9]{32}")
    private val hash=Regex("[a-f0-9]{64}")
    private val number=Regex("-?(0|[1-9][0-9]{0,17})(\\.[0-9]{1,6})?")
    fun uuid(value:String)=identifier.matches(value)
    fun rawUuid(value:String)=uuid(value.lowercase())
    fun version(value:Any?)=(value is Int || value is Long) && (value as Number).toLong() in 0..2147483647L
    fun decimal(value:String):BigDecimal?=if(number.matches(value))runCatching {BigDecimal(value)}.getOrNull() else null
    fun fields(value:JSONObject)=value.keys().asSequence().toSet()
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    fun sourceId(operation:String,record:String):String {require(operation in operations && uuid(record));return "$operation:$record"}
    fun locator(source:String):Pair<String,String> {val parts=source.split(':');require(parts.size==2 && sourceId(parts[0],parts[1])==source);return parts[0] to parts[1]}
    fun validLocator(project:String,source:String)=runCatching {require(uuid(project));locator(source);true}.getOrDefault(false)
    data class Target(val operation:String,val projectId:String,val recordId:String,val requestId:String?,val version:Long,val context:String) {
        val id get()=sourceId(operation,recordId)
        val item get()=if(requestId==null)"New material request" else "Material request $requestId"
        fun publicJson()=JSONObject().put("requestId",requestId?:JSONObject.NULL).put("version",version).put("context",context)
        fun json()=JSONObject().put("operation",operation).put("projectId",projectId).put("recordId",recordId).put("target",publicJson())
    }
    fun publicTarget(value:JSONObject):JSONObject {
        require(fields(value)==setOf("requestId","version","context") && (value.isNull("requestId") || uuid(value.optString("requestId"))) && version(value.opt("version")) && contextPattern.matches(value.optString("context")))
        require(if(value.isNull("requestId"))value.getLong("version")==0L else value.getLong("version")>0L);return copy(value)
    }
    fun selected(operation:String,project:String,record:String,value:JSONObject):Target {
        require(operation in operations && uuid(project) && uuid(record));publicTarget(value)
        val request=if(value.isNull("requestId"))null else value.getString("requestId")
        require((operation==CREATE)==(request==null) && (request==null || request==record))
        return Target(operation,project,record,request,value.getLong("version"),value.getString("context"))
    }
    fun target(value:JSONObject):Target {
        require(fields(value)==setOf("operation","projectId","recordId","target"))
        return selected(value.getString("operation"),value.getString("projectId"),value.getString("recordId"),value.getJSONObject("target"))
    }
    private fun text(value:Any?,limit:Int,empty:Boolean=true):String {
        require(value is String && value.length<=limit && (empty || value.isNotEmpty()) && ProjectStageQcSources.unicode(value));return value
    }
    private fun rows(value:JSONArray,limit:Int=250):List<JSONObject> {require(value.length()<=limit);return (0 until value.length()).map {value.getJSONObject(it)}}
    private fun actions(value:JSONArray):List<String> {
        require(value.length()<=operations.size);val all=(0 until value.length()).map {value.getString(it)}
        require(all.distinct().size==all.size && all.all {it in operations});return operations.filter {it in all}
    }
    fun source(value:JSONObject):JSONObject {
        require(fields(value)==setOf("target","requestNumber","status","sourceLocationId","destinationLocationId","reason","items","actions","blockers"))
        val target=publicTarget(value.getJSONObject("target"));val status=value.getString("status");require(status=="new" || status in statuses)
        for(field in listOf("sourceLocationId","destinationLocationId"))require(value.isNull(field) || uuid(value.optString(field)))
        if(!value.isNull("requestNumber"))text(value.opt("requestNumber"),200,false)
        text(value.opt("reason"),16000);val allowed=actions(value.getJSONArray("actions"));val blockers=value.getJSONArray("blockers")
        require(blockers.length()<=10);for(i in 0 until blockers.length())text(blockers.get(i),1000,false)
        val items=rows(value.getJSONArray("items"),100).map {item->
            require(fields(item)==setOf("id","variantId","unit","quantity","approvedQuantity") && uuid(item.optString("id")) && uuid(item.optString("variantId")))
            text(item.opt("unit"),128,false);val quantity=decimal(text(item.opt("quantity"),40,false));require(quantity!=null && quantity>BigDecimal.ZERO)
            if(!item.isNull("approvedQuantity")) {
                val approved=decimal(text(item.opt("approvedQuantity"),40,false));require(approved!=null && approved>=BigDecimal.ZERO && approved<=quantity)
            }
            copy(item)
        }
        require(items.map {it.getString("id")}.distinct().size==items.size && items.map {it.getString("variantId")+":"+it.getString("unit")}.distinct().size==items.size)
        if(status=="new")require(target.isNull("requestId") && value.isNull("requestNumber") && value.isNull("sourceLocationId") && value.isNull("destinationLocationId") && value.getString("reason").isEmpty() && items.isEmpty() && allowed.all {it==CREATE})
        else {
            require(!target.isNull("requestId") && !value.isNull("requestNumber") && !value.isNull("sourceLocationId") && !value.isNull("destinationLocationId") && items.isNotEmpty() && CREATE !in allowed)
            require(allowed.all {when(it) {SUBMIT->status=="draft";APPROVE->status in setOf("submitted","approved","partially_issued");else->status in setOf("draft","submitted","approved")}})
        }
        require(target.getLong("version")<=MAX_VERSION || allowed.isEmpty())
        return copy(value).put("items",JSONArray(items.sortedBy {it.getString("id")})).put("actions",JSONArray(allowed))
    }
    fun metadata(value:JSONObject,indexed:Boolean=false):JSONObject {
        if(!indexed) {
            val source=source(value)
            return JSONObject().put("target",source.getJSONObject("target")).put("status",source.getString("status")).put("actions",source.getJSONArray("actions")).put("sourceHash",EditorRecovery.fingerprint(source))
        }
        require(fields(value)==setOf("target","status","actions","sourceHash") && hash.matches(value.optString("sourceHash")) && value.optString("status") in statuses)
        require(!publicTarget(value.getJSONObject("target")).isNull("requestId"));actions(value.getJSONArray("actions"));return copy(value)
    }
    fun inventory(value:JSONArray,indexed:Boolean=false):JSONArray {
        val all=rows(value).map {metadata(it,indexed)};require(all.all {!it.getJSONObject("target").isNull("requestId")})
        require(all.map {it.getJSONObject("target").getString("requestId")}.distinct().size==all.size);return JSONArray(all)
    }
    fun location(value:JSONObject):JSONObject {
        require(fields(value)==setOf("id","label","version","kind","projectId") && uuid(value.optString("id")) && version(value.opt("version")) && value.getLong("version")>0)
        text(value.opt("label"),400,false);require(value.optString("kind") in setOf("central_store","warehouse","workshop","project_site","other"))
        require(value.isNull("projectId") || uuid(value.optString("projectId")));require((value.getString("kind")=="project_site")==!value.isNull("projectId"));return copy(value)
    }
    fun material(value:JSONObject):JSONObject {
        require(fields(value)==setOf("id","label","version","conversionId","unit") && uuid(value.optString("id")) && uuid(value.optString("conversionId")) && version(value.opt("version")) && value.getLong("version")>0)
        text(value.opt("label"),600,false);text(value.opt("unit"),128,false);return copy(value)
    }
    fun choiceInventory(kind:String,value:JSONArray):JSONArray=JSONArray(rows(value).map {if(kind=="materials")material(it) else location(it)})
    fun emptyChoices()=JSONObject().put("stores",JSONArray()).put("sites",JSONArray()).put("materials",JSONArray())
    fun choices(value:JSONObject,project:String):JSONObject {
        require(uuid(project) && fields(value)==setOf("stores","sites","materials"))
        val stores=rows(value.getJSONArray("stores")).map(::location);val sites=rows(value.getJSONArray("sites")).map(::location);val materials=rows(value.getJSONArray("materials")).map(::material)
        require((stores+sites).map {it.getString("id")}.distinct().size==stores.size+sites.size && materials.map {it.getString("id")}.distinct().size==materials.size && materials.map {it.getString("conversionId")}.distinct().size==materials.size)
        require(stores.all {it.getString("kind")!="project_site" && it.isNull("projectId")} && sites.all {it.getString("kind")=="project_site" && it.getString("projectId")==project})
        return JSONObject().put("stores",JSONArray(stores.sortedBy {it.getString("id")})).put("sites",JSONArray(sites.sortedBy {it.getString("id")})).put("materials",JSONArray(materials.sortedBy {it.getString("id")+":"+it.getString("unit")}))
    }
    fun seed(operation:String,source:JSONObject?):JSONObject=when(operation) {
        CREATE -> JSONObject().put("source_location_id","").put("destination_location_id","").put("reason","").put("items",JSONArray())
        APPROVE -> JSONObject().put("items",JSONArray(source?.getJSONArray("items")?.let {rows(it,100).map {item->JSONObject().put("id",item.getString("id")).put("approved_quantity",if(item.isNull("approvedQuantity"))item.getString("quantity") else item.getString("approvedQuantity"))}}?:emptyList<JSONObject>()))
        SUBMIT -> JSONObject()
        REJECT,CANCEL -> JSONObject().put("reason","")
        else -> error("Unknown request action")
    }
    data class Grant(val operation:String,val target:Target?,val submit:Boolean,val sourceRaw:String?,val choicesRaw:String) {
        fun source()=sourceRaw?.let(::JSONObject)
        fun choices()=JSONObject(choicesRaw)
        val writable get()=submit && target!=null && target.version<=MAX_VERSION && source()?.getJSONArray("actions")?.let {a->(0 until a.length()).any {a.getString(it)==operation}}==true
        fun seed()=seed(operation,source())
        fun accepts(values:JSONObject)=runCatching {require(writable);OperationRequestCommands.validateSubmission(requireNotNull(target),values,requireNotNull(source()),choices());true}.getOrDefault(false)
    }
    fun access(value:JSONObject):Boolean=runCatching {
        require(fields(value)==setOf("schemaVersion","complete","view","submit") && value.opt("schemaVersion")==1 && listOf("complete","view","submit").all {value.opt(it) is Boolean})
        require(!value.getBoolean("submit") || value.getBoolean("complete") && value.getBoolean("view"));true
    }.getOrDefault(false)
    fun readable(header:JSONObject,owner:String,project:String,now:Long):Boolean=runCatching {
        require(uuid(project) && owner.length==73 && uuid(owner.substringBefore(':')) && uuid(owner.substringAfter(':')))
        val grant=header.getJSONObject("operationRequestAccess");val duration=header.optLong("leaseMs",OfflineGrant.DAY)
        access(grant) && grant.getBoolean("view") && header.optString("module")==OperationRequestWorkspaces.PREFIX+project && header.optString("mobileScope")==owner &&
            header.optString("operationRequestOrganizationId")==owner.substringAfter(':') && header.optString("operationRequestProjectId")==project && hash.matches(header.optString("version")) && duration<=OfflineGrant.DAY && OfflineGrant.valid(header.optLong("verified"),duration,now)
    }.getOrDefault(false)
    fun grant(header:JSONObject,owner:String,project:String,sourceId:String,now:Long):Grant?=runCatching {
        require(readable(header,owner,project,now));val (operation,record)=locator(sourceId);val access=header.getJSONObject("operationRequestAccess")
        val currentChoices=choices(header.getJSONObject("operationRequestChoices"),project);val members=inventory(header.getJSONArray("operationRequestMembers"),true)
        val creation=if(header.isNull("operationRequestCreation"))null else source(header.getJSONObject("operationRequestCreation"))
        if(!access.getBoolean("complete"))require(!access.getBoolean("submit") && creation==null && members.length()==0 && listOf("stores","sites","materials").all {currentChoices.getJSONArray(it).length()==0})
        else require(creation!=null && creation.getString("status")=="new" && access.getBoolean("submit")==
            (creation.getJSONArray("actions").length()>0 || (0 until members.length()).any {members.getJSONObject(it).getJSONArray("actions").length()>0}))
        val chosen=if(operation==CREATE)creation else header.optJSONObject("operationRequestSource")?.let(::source)
        if(chosen!=null && operation!=CREATE) {
            require(chosen.getJSONObject("target").getString("requestId")==record)
            val index=(0 until members.length()).map {members.getJSONObject(it)}.single {it.getJSONObject("target").getString("requestId")==record}
            require(EditorRecovery.fingerprint(metadata(chosen))==EditorRecovery.fingerprint(index))
        }
        if(creation?.getJSONArray("actions")?.let {a->(0 until a.length()).any {a.getString(it)==CREATE}}==true)require(listOf("stores","sites","materials").all {currentChoices.getJSONArray(it).length()>0})
        Grant(operation,chosen?.let {selected(operation,project,record,it.getJSONObject("target"))},access.getBoolean("complete") && access.getBoolean("submit"),chosen?.toString(),if(chosen==null)emptyChoices().toString() else currentChoices.toString())
    }.getOrNull()
    fun authorityKeys(owner:String,menu:String,project:String):Set<String> {
        require(owner.length==73 && uuid(owner.substringBefore(':')) && uuid(owner.substringAfter(':')) && hash.matches(menu) && uuid(project))
        return setOf("editor:$owner:$menu:quotation-options:module:${OperationRequestWorkspaces.PREFIX}$project")
    }
    data class ReadSnapshot(val expected:Map<String,String>,val header:JSONObject,val session:String)
    fun readProject(c:Context,owner:String,menu:String,project:String):ReadSnapshot {
        require(ModuleRuntime.enabled(c) && EditorRecovery.current(c,owner,menu));val session=LocalWork.session(c)
        val key=authorityKeys(owner,menu,project).single();val source=LocalWork.moduleSnapshot(c,key)
        // The canonical request context independently proves project and request
        // read authority. Navigation directories never elevate or retire it.
        require(readable(source.value,owner,project,System.currentTimeMillis()) && EditorRecovery.current(c,owner,menu) && LocalWork.session(c)==session)
        return ReadSnapshot(mapOf(key to source.stamp),source.value,session)
    }
    data class Snapshot(val grant:Grant,val expected:Map<String,String>,val session:String)
    fun read(c:Context,owner:String,menu:String,project:String,sourceId:String):Snapshot {
        val access=readProject(c,owner,menu,project);val (operation,record)=locator(sourceId);val key="editor:$owner:$menu:quotation-options:module:${OperationRequestWorkspaces.PREFIX}$project"
        val source=LocalWork.operationRequest(c,key,if(operation==CREATE)null else record,true)
        require(source.stamp==access.expected.getValue(key) && EditorRecovery.current(c,owner,menu) && LocalWork.session(c)==access.session)
        val grant=requireNotNull(grant(source.value,owner,project,sourceId,System.currentTimeMillis())) {"Review the complete request source and current project choices. Earlier raw inputs remain saved."}
        return Snapshot(grant,access.expected,access.session)
    }
    fun route(page:Uri,project:String,action:String,operation:String?=null,record:String?=null):Boolean {
        if(!uuid(project))return false
        if(action in setOf("read","history","checkReceipt"))return page.encodedPath=="/dashboard" || page.encodedPath?.startsWith("/dashboard/")==true
        OperationRequestWorkspaces.route(page)?.let {return it.projectId==project && (operation==null || it.operation==operation) && (it.requestId==null || record==null || it.requestId==record)}
        if(page.encodedFragment!=null || ModuleRuntime.module(page,true)!="material_issue_requests")return false
        val selected=page.pathSegments.getOrNull(3)
        if(selected!=null)return operation!=CREATE && selected==record
        return page.getQueryParameter("project").let {it==null || it==project}
    }
}
