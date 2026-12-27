package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import java.math.BigDecimal
import org.json.JSONArray
import org.json.JSONObject

/** Exact physical work-order sources are independent of register projections. */
internal object OperationWorkOrderSources {
    const val CREATE="work_order_create"
    const val MAX_VERSION=2147483646L
    val operations=listOf(CREATE,"work_order_issue","work_order_cancel","work_order_progress","work_order_measure","measurement_verify","measurement_reject","measurement_certify")
    val statuses=setOf("draft","issued","in_progress","partially_completed","completed","cancelled","measured","verified","rejected","certified")
    private val identifier=Regex("[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}")
    private val contextPattern=Regex(identifier.pattern+":"+"[a-f0-9]{32}")
    private val hash=Regex("[a-f0-9]{64}")
    fun uuid(value:String)=identifier.matches(value)
    fun rawUuid(value:String)=uuid(value.lowercase())
    fun version(value:Any?)=(value is Int || value is Long)&&(value as Number).toLong() in 0..2147483647L
    fun decimal(value:String):BigDecimal?=if(value.length<=26&&Regex("-?[0-9]+(\\.[0-9]{1,6})?").matches(value))runCatching {BigDecimal(value)}.getOrNull() else null
    fun fields(value:JSONObject)=value.keys().asSequence().toSet()
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    private fun text(value:Any?,limit:Int=1048576,empty:Boolean=true):String{require(value is String&&value.length<=limit&&(empty||value.isNotEmpty())&&ProjectStageQcSources.unicode(value));return value}
    private fun rows(value:JSONArray,limit:Int=500):List<JSONObject>{require(value.length()<=limit);return (0 until value.length()).map {value.getJSONObject(it)}}
    fun sourceId(operation:String,record:String):String{require(operation in operations&&uuid(record));return "$operation:$record"}
    fun locator(source:String):Pair<String,String>{val p=source.split(':');require(p.size==2&&sourceId(p[0],p[1])==source);return p[0] to p[1]}
    fun validLocator(project:String,source:String)=runCatching {require(uuid(project));locator(source);true}.getOrDefault(false)
    data class Target(val operation:String,val projectId:String,val recordId:String,val targetId:String?,val version:Long,val context:String){
        val id get()=sourceId(operation,recordId)
        val item get()=if(targetId==null)"New work order" else "Work order / measurement $targetId"
        fun publicJson()=JSONObject().put("targetId",targetId?:JSONObject.NULL).put("version",version).put("context",context)
        fun json()=JSONObject().put("operation",operation).put("projectId",projectId).put("recordId",recordId).put("target",publicJson())
    }
    fun publicTarget(value:JSONObject):JSONObject{require(fields(value)==setOf("targetId","version","context")&&(value.isNull("targetId")||uuid(value.optString("targetId")))&&version(value.opt("version"))&&contextPattern.matches(value.optString("context")));require((value.isNull("targetId"))==(value.getLong("version")==0L));return copy(value)}
    fun selected(operation:String,project:String,record:String,value:JSONObject):Target{require(operation in operations&&uuid(project)&&uuid(record));publicTarget(value);val id=if(value.isNull("targetId"))null else value.getString("targetId");require((operation==CREATE)==(id==null)&&(id==null||id==record));return Target(operation,project,record,id,value.getLong("version"),value.getString("context"))}
    fun target(value:JSONObject):Target{require(fields(value)==setOf("operation","projectId","recordId","target"));return selected(value.getString("operation"),value.getString("projectId"),value.getString("recordId"),value.getJSONObject("target"))}
    fun record(value:JSONObject,entity:String):JSONObject{
        val common=setOf("id","organization_id","project_id","area_id","quantity","unit","status","version","created_by","created_at","updated_at")
        val work=setOf("plan_id","vendor_id","number","title","scope","completed_percentage","accepted_percentage","planned_start","planned_end","actual_start","actual_end","notes","document_snapshot")
        val measure=setOf("work_order_id","measurement_date","note","decision_reason","certified_by","certified_at")
        require(entity in setOf("subcontractor_work_orders","work_measurements")&&fields(value)==common+(if(entity=="subcontractor_work_orders")work else measure))
        for(key in listOf("id","organization_id","project_id"))require(uuid(value.optString(key)))
        for(key in listOf("area_id","created_by"))require(value.isNull(key)||uuid(value.optString(key)))
        require(version(value.opt("version"))&&value.getLong("version")>0&&decimal(value.getString("quantity"))?.let {it>BigDecimal.ZERO}==true);text(value.opt("unit"));for(key in listOf("created_at","updated_at"))OperationPlanSnapshots.timestamp(value.opt(key))
        if(entity=="subcontractor_work_orders"){
            require(value.optString("status") in setOf("draft","issued","in_progress","partially_completed","completed","cancelled"));for(key in listOf("plan_id","vendor_id"))require(uuid(value.optString(key)));for(key in listOf("number","title","scope","notes"))text(value.opt(key));for(key in listOf("planned_start","planned_end","actual_start","actual_end"))require(value.isNull(key)||OperationPlanCommands.date(value.getString(key)));require(value.isNull("document_snapshot")||value.optJSONObject("document_snapshot")!=null)
            val done=requireNotNull(decimal(value.getString("completed_percentage")));val accepted=requireNotNull(decimal(value.getString("accepted_percentage")));require(done>=BigDecimal.ZERO&&done<=BigDecimal(100)&&accepted>=BigDecimal.ZERO&&accepted<=done)
        }else{require(value.optString("status") in setOf("measured","verified","rejected","certified")&&uuid(value.optString("work_order_id"))&&OperationPlanCommands.date(value.getString("measurement_date")));for(key in listOf("note","decision_reason"))text(value.opt(key));require(value.isNull("certified_by")||uuid(value.optString("certified_by")));if(!value.isNull("certified_at"))OperationPlanSnapshots.timestamp(value.opt("certified_at"))}
        require(value.toString().toByteArray(Charsets.UTF_8).size<=1048576);return copy(value)
    }
    private fun actions(value:JSONArray):List<String>{require(value.length()<=operations.size);val all=(0 until value.length()).map {value.getString(it)};require(all.distinct().size==all.size&&all.all {it in operations});return all}
    private fun allowedAction(status:String,operation:String,parent:String)=when(operation){"work_order_issue"->status=="draft";"work_order_cancel"->status in setOf("draft","issued","in_progress","partially_completed");"work_order_progress"->status in setOf("issued","in_progress","partially_completed");"work_order_measure"->status in setOf("issued","in_progress","partially_completed","completed");"measurement_verify"->status=="measured"&&parent!="cancelled";"measurement_reject"->status in setOf("measured","verified")&&parent!="cancelled";"measurement_certify"->status=="verified"&&parent!="cancelled";else->status=="new"}
    fun source(value:JSONObject):JSONObject{
        require(fields(value)==setOf("target","entity","label","status","record","workOrder","cost","actions","blockers"));val target=publicTarget(value.getJSONObject("target"));val status=value.getString("status");require(status=="new"||status in statuses);text(value.opt("label"));val allowed=actions(value.getJSONArray("actions"));val blockers=value.getJSONArray("blockers");require(blockers.length()<=10);for(i in 0 until blockers.length())text(blockers.get(i),1000,false)
        require(value.optString("entity") in setOf("subcontractor_work_orders","work_measurements")&&(value.isNull("cost")||value.optJSONObject("cost")!=null))
        if(status=="new")require(target.isNull("targetId")&&value.isNull("record")&&value.isNull("workOrder")&&value.isNull("cost")&&value.optString("entity")=="subcontractor_work_orders"&&allowed.all {it==CREATE})
        else{val body=record(value.getJSONObject("record"),value.getString("entity"));val order=record(value.getJSONObject("workOrder"),"subcontractor_work_orders");require(body.getString("id")==target.getString("targetId")&&body.getLong("version")==target.getLong("version")&&body.getString("status")==status&&listOf("organization_id","project_id").all {body.getString(it)==order.getString(it)});if(value.getString("entity")=="work_measurements")require(body.getString("work_order_id")==order.getString("id")&&allowed.all {it.startsWith("measurement_")})else require(EditorRecovery.fingerprint(body)==EditorRecovery.fingerprint(order)&&allowed.all {it.startsWith("work_order_")&&it!=CREATE});require(allowed.all {allowedAction(status,it,order.getString("status"))});require(target.getLong("version")<=MAX_VERSION&&order.getLong("version")<=MAX_VERSION||allowed.isEmpty())}
        return copy(value)
    }
    fun metadata(value:JSONObject,indexed:Boolean=false):JSONObject{
        if(!indexed){val source=source(value);return JSONObject().put("target",source.getJSONObject("target")).put("status",source.getString("status")).put("actions",source.getJSONArray("actions")).put("sourceHash",EditorRecovery.fingerprint(source))}
        require(fields(value)==setOf("target","status","actions","sourceHash")&&hash.matches(value.optString("sourceHash"))&&value.optString("status") in statuses);require(!publicTarget(value.getJSONObject("target")).isNull("targetId"));actions(value.getJSONArray("actions"));return copy(value)
    }
    fun inventory(value:JSONArray,indexed:Boolean=false):JSONArray{val all=rows(value).map {metadata(it,indexed)};require(all.all {!it.getJSONObject("target").isNull("targetId")});require(all.map {it.getJSONObject("target").getString("targetId")}.distinct().size==all.size);return JSONArray(all)}
    fun choice(value:JSONObject,plan:Boolean):JSONObject{require(fields(value)==setOf("id","label","version")+(if(plan)setOf("currency","precision")else emptySet())&&uuid(value.optString("id"))&&version(value.opt("version"))&&value.getLong("version")>0);text(value.opt("label"));if(plan)require(Regex("[A-Z]{3}").matches(value.optString("currency"))&&value.opt("precision") is Int&&value.getInt("precision") in 0..6);return copy(value)}
    fun choiceInventory(kind:String,value:JSONArray)=JSONArray(rows(value).map {choice(it,kind=="plans")})
    fun emptyChoices()=JSONObject().put("plans",JSONArray()).put("vendors",JSONArray()).put("areas",JSONArray())
    fun choices(value:JSONObject,project:String):JSONObject{require(uuid(project)&&fields(value)==setOf("plans","vendors","areas"));val output=JSONObject();for(kind in listOf("plans","vendors","areas")){val all=rows(value.getJSONArray(kind)).map {choice(it,kind=="plans")};require(all.map {it.getString("id")}.distinct().size==all.size);output.put(kind,JSONArray(all))};return output}
    fun seed(operation:String,source:JSONObject?):JSONObject=JSONObject().also {out->for(key in OperationWorkOrderCommands.formFields(operation))out.put(key,if(operation=="work_order_progress")source?.optJSONObject("workOrder")?.optString(key)?:"" else "")}
    data class Grant(val operation:String,val target:Target?,val submit:Boolean,val sourceRaw:String?,val choicesRaw:String) {
        fun source()=sourceRaw?.let(::JSONObject)
        fun choices()=JSONObject(choicesRaw)
        val writable get()=submit && target!=null && target.version<=MAX_VERSION && source()?.getJSONArray("actions")?.let {a->(0 until a.length()).any {a.getString(it)==operation}}==true
        fun seed()=seed(operation,source())
        fun accepts(values:JSONObject)=runCatching {require(writable);OperationWorkOrderCommands.validateSubmission(requireNotNull(target),values,requireNotNull(source()),choices());true}.getOrDefault(false)
    }
    fun access(value:JSONObject):Boolean=runCatching {
        require(fields(value)==setOf("schemaVersion","complete","view","submit") && value.opt("schemaVersion")==1 && listOf("complete","view","submit").all {value.opt(it) is Boolean})
        require(!value.getBoolean("submit") || value.getBoolean("complete") && value.getBoolean("view"));true
    }.getOrDefault(false)
    fun readable(header:JSONObject,owner:String,project:String,now:Long):Boolean=runCatching {
        require(uuid(project) && owner.length==73 && uuid(owner.substringBefore(':')) && uuid(owner.substringAfter(':')))
        val grant=header.getJSONObject("operationWorkOrderAccess");val duration=header.optLong("leaseMs",OfflineGrant.DAY)
        access(grant) && grant.getBoolean("view") && header.optString("module")==OperationWorkOrderWorkspaces.PREFIX+project && header.optString("mobileScope")==owner &&
            header.optString("operationWorkOrderActorId")==owner.substringBefore(':') && header.optString("operationWorkOrderOrganizationId")==owner.substringAfter(':') && header.optString("operationWorkOrderProjectId")==project && hash.matches(header.optString("version")) && duration<=OfflineGrant.DAY && OfflineGrant.valid(header.optLong("verified"),duration,now)
    }.getOrDefault(false)
    fun grant(header:JSONObject,owner:String,project:String,sourceId:String,now:Long):Grant?=runCatching {
        require(readable(header,owner,project,now));val (operation,record)=locator(sourceId);val access=header.getJSONObject("operationWorkOrderAccess")
        val currentChoices=choices(header.getJSONObject("operationWorkOrderChoices"),project);val members=inventory(header.getJSONArray("operationWorkOrderMembers"),true)
        val creation=if(header.isNull("operationWorkOrderCreation"))null else source(header.getJSONObject("operationWorkOrderCreation"))
        if(!access.getBoolean("complete"))require(!access.getBoolean("submit") && creation==null && members.length()==0 && listOf("plans","vendors","areas").all {currentChoices.getJSONArray(it).length()==0})
        else require(creation!=null && creation.getString("status")=="new" && access.getBoolean("submit")==
            (creation.getJSONArray("actions").length()>0 || (0 until members.length()).any {members.getJSONObject(it).getJSONArray("actions").length()>0}))
        val chosen=if(operation==CREATE)creation else header.optJSONObject("operationWorkOrderSource")?.let(::source)
        if(chosen!=null && operation!=CREATE) {
            require(chosen.getJSONObject("target").getString("targetId")==record)
            val index=(0 until members.length()).map {members.getJSONObject(it)}.single {it.getJSONObject("target").getString("targetId")==record}
            require(EditorRecovery.fingerprint(metadata(chosen))==EditorRecovery.fingerprint(index))
        }
        if(creation?.getJSONArray("actions")?.let {a->(0 until a.length()).any {a.getString(it)==CREATE}}==true)require(listOf("plans","vendors").all {currentChoices.getJSONArray(it).length()>0})
        Grant(operation,chosen?.let {selected(operation,project,record,it.getJSONObject("target"))},access.getBoolean("complete") && access.getBoolean("submit"),chosen?.toString(),if(chosen==null)emptyChoices().toString() else currentChoices.toString())
    }.getOrNull()
    fun authorityKeys(owner:String,menu:String,project:String):Set<String> {
        require(owner.length==73 && uuid(owner.substringBefore(':')) && uuid(owner.substringAfter(':')) && hash.matches(menu) && uuid(project))
        return setOf("editor:$owner:$menu:quotation-options:module:${OperationWorkOrderWorkspaces.PREFIX}$project")
    }
    data class ReadSnapshot(val expected:Map<String,String>,val header:JSONObject,val session:String)
    fun readProject(c:Context,owner:String,menu:String,project:String):ReadSnapshot {
        require(ModuleRuntime.enabled(c) && EditorRecovery.current(c,owner,menu));val session=LocalWork.session(c)
        val key=authorityKeys(owner,menu,project).single();val source=LocalWork.moduleSnapshot(c,key)
        // The canonical work order context independently proves project and work order
        // read authority. Navigation directories never elevate or retire it.
        require(readable(source.value,owner,project,System.currentTimeMillis()) && EditorRecovery.current(c,owner,menu) && LocalWork.session(c)==session)
        return ReadSnapshot(mapOf(key to source.stamp),source.value,session)
    }
    data class Snapshot(val grant:Grant,val expected:Map<String,String>,val session:String)
    fun read(c:Context,owner:String,menu:String,project:String,sourceId:String):Snapshot {
        val access=readProject(c,owner,menu,project);val (operation,record)=locator(sourceId);val key="editor:$owner:$menu:quotation-options:module:${OperationWorkOrderWorkspaces.PREFIX}$project"
        val source=LocalWork.operationWorkOrder(c,key,if(operation==CREATE)null else record,true)
        require(source.stamp==access.expected.getValue(key) && EditorRecovery.current(c,owner,menu) && LocalWork.session(c)==access.session)
        val grant=requireNotNull(grant(source.value,owner,project,sourceId,System.currentTimeMillis())) {"Review the complete work order source and current project choices. Earlier raw inputs remain saved."}
        return Snapshot(grant,access.expected,access.session)
    }
    fun route(page:Uri,project:String,action:String,operation:String?=null,record:String?=null):Boolean {
        if(!uuid(project))return false
        if(action in setOf("read","history","checkReceipt"))return page.encodedPath=="/dashboard" || page.encodedPath?.startsWith("/dashboard/")==true
        OperationWorkOrderWorkspaces.route(page)?.let {return (it.projectId==null || it.projectId==project) && (operation==null || it.operation==operation) && (it.targetId==null || record==null || it.targetId==record)}
        if(page.encodedFragment!=null || ModuleRuntime.module(page,true)!=(if(operation?.startsWith("measurement_")==true)"work_measurements" else "subcontractor_work_orders"))return false
        val selected=page.pathSegments.getOrNull(3)
        if(selected!=null)return operation!=CREATE && selected==record
        return page.getQueryParameter("project").let {it==null || it==project}
    }
}
