package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

/** A current handover context proves scoped read authority. Original checklist
 * labels, requirements and dates belong to their retained source. */
internal object OperationHandoverSources {
    const val CREATE="handover_create"
    const val SAVE="handover_save"
    const val APPROVE="handover_approve"
    const val MAX_VERSION=2147483646L
    const val ROW_BYTES=8*1024*1024
    val operations=listOf(CREATE,SAVE,APPROVE)
    val statuses=setOf("new","draft","approved")
    val planStatuses=setOf("not_started","planning","in_progress","on_hold","punch_list","ready_for_handover","handed_over","completed","cancelled")
    val results=setOf("not_checked","pass","fail","na")
    val notes=listOf("customer_notes","internal_notes","acknowledgement","commercial_review","materials_review")
    val dates=listOf("handover_date","warranty_start","warranty_end")
    val readinessFields=setOf("tasks_complete","snags_resolved","final_passed","inspections_passed","critical_resolved","ready")
    private val hash=Regex("[a-f0-9]{64}")
    fun uuid(value:String)=OperationRequestSources.uuid(value)
    fun rawUuid(value:String)=uuid(value.lowercase())
    fun version(value:Any?)=OperationRequestSources.version(value)
    fun fields(value:JSONObject)=value.keys().asSequence().toSet()
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    fun sourceId(operation:String,record:String):String {require(operation in operations && uuid(record));return "$operation:$record"}
    fun locator(source:String):Pair<String,String> {val parts=source.split(':');require(parts.size==2 && sourceId(parts[0],parts[1])==source);return parts[0] to parts[1]}
    fun validLocator(project:String,source:String)=runCatching {require(uuid(project));locator(source);true}.getOrDefault(false)
    data class Target(val operation:String,val projectId:String,val recordId:String,val handoverId:String?,val planId:String,val planVersion:Long,val version:Long,val context:String) {
        val id get()=sourceId(operation,recordId)
        val item get()=if(handoverId==null)"Handover for plan $planId" else "Handover $handoverId"
        fun publicJson()=JSONObject().put("handoverId",handoverId?:JSONObject.NULL).put("planId",planId).put("planVersion",planVersion).put("version",version).put("context",context)
        fun json()=JSONObject().put("operation",operation).put("projectId",projectId).put("recordId",recordId).put("target",publicJson())
    }
    fun publicTarget(value:JSONObject):JSONObject {
        require(fields(value)==setOf("handoverId","planId","planVersion","version","context") && (value.isNull("handoverId") || uuid(value.optString("handoverId"))) &&
            uuid(value.optString("planId")) && version(value.opt("version")) && version(value.opt("planVersion")) && value.getLong("planVersion")>0)
        val context=value.optString("context").split(':');require(context.size==2 && uuid(context[0]) && Regex("[a-f0-9]{32}").matches(context[1]))
        require(if(value.isNull("handoverId"))value.getLong("version")==0L else value.getLong("version")>0L);return copy(value)
    }
    fun selected(operation:String,project:String,record:String,value:JSONObject):Target {
        require(operation in operations && uuid(project) && uuid(record));publicTarget(value)
        val handover=if(value.isNull("handoverId"))null else value.getString("handoverId")
        require((operation==CREATE)==(handover==null) && record==if(handover==null)value.getString("planId") else handover)
        return Target(operation,project,record,handover,value.getString("planId"),value.getLong("planVersion"),value.getLong("version"),value.getString("context"))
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
        require(value.length()<=3);val all=(0 until value.length()).map {value.getString(it)};require(all.distinct().size==all.size && all.all {it in operations})
        return operations.filter {it in all}
    }
    fun readiness(value:JSONObject):JSONObject {
        require(fields(value)==readinessFields && readinessFields.all {value.opt(it) is Boolean})
        require(value.getBoolean("ready")==readinessFields.filter {it!="ready"}.all {value.getBoolean(it)});return copy(value)
    }
    fun datePolicy(value:JSONObject):JSONObject {
        require(fields(value)==setOf("blankDateBehavior","canClearDates") && value.optString("blankDateBehavior")=="keep_existing" && value.opt("canClearDates")==false);return copy(value)
    }
    private fun check(value:JSONObject,source:Boolean):JSONObject {
        require(fields(value)==setOf("key","label","required")+if(source)setOf("result","note") else emptySet())
        text(value.opt("key"),200,false);text(value.opt("label"),10000,false);require(value.opt("required") is Boolean)
        if(source) {require(value.optString("result") in results);text(value.opt("note"),6000)}
        return copy(value)
    }
    fun template(value:JSONObject):JSONObject {
        require(fields(value)==setOf("id","label","version","checklist") && uuid(value.optString("id")) && version(value.opt("version")) && value.getLong("version")>0)
        text(value.opt("label"),400,false);val items=rows(value.getJSONArray("checklist"),100).map {check(it,false)}
        require(items.isNotEmpty() && items.map {it.getString("key")}.distinct().size==items.size && value.toString().toByteArray().size<=ROW_BYTES)
        return copy(value)
    }
    fun templates(value:JSONArray):JSONArray {
        val all=rows(value).map(::template);require(all.map {it.getString("id")}.distinct().size==all.size);return JSONArray(all.sortedBy {it.getString("id")})
    }
    fun templateMetadata(value:JSONObject,indexed:Boolean=false):JSONObject {
        if(!indexed) {val t=template(value);return JSONObject().put("id",t.getString("id")).put("version",t.getLong("version")).put("templateHash",EditorRecovery.fingerprint(t))}
        require(fields(value)==setOf("id","version","templateHash") && uuid(value.optString("id")) && version(value.opt("version")) && value.getLong("version")>0 && hash.matches(value.optString("templateHash")));return copy(value)
    }
    fun templateInventory(value:JSONArray,indexed:Boolean=false):JSONArray {
        val all=rows(value).map {templateMetadata(it,indexed)};require(all.map {it.getString("id")}.distinct().size==all.size);return JSONArray(all)
    }
    fun source(value:JSONObject):JSONObject {
        require(fields(value)==setOf("target","number","planNumber","planStatus","templateId","status","checklist","values","readiness","datePolicy","actions","blockers"))
        val target=publicTarget(value.getJSONObject("target"));val status=value.getString("status");require(status in statuses && value.optString("planStatus") in planStatuses)
        text(value.opt("planNumber"),200,false);if(!value.isNull("number"))text(value.opt("number"),200,false)
        require(value.isNull("templateId") || uuid(value.optString("templateId")));readiness(value.getJSONObject("readiness"));datePolicy(value.getJSONObject("datePolicy"))
        val allowed=actions(value.getJSONArray("actions"));val blockers=value.getJSONArray("blockers");require(blockers.length()<=10);for(i in 0 until blockers.length())text(blockers.get(i),1000,false)
        val items=rows(value.getJSONArray("checklist"),100).map {check(it,true)};require(items.map {it.getString("key")}.distinct().size==items.size)
        val values=value.getJSONObject("values");OperationHandoverCommands.validateValues(SAVE,values)
        for(field in dates)require(values.getString(field).let {it.isEmpty() || OperationHandoverCommands.date(it)})
        require(values.getString("warranty_start").isEmpty() || values.getString("warranty_end").isEmpty() || values.getString("warranty_start")<=values.getString("warranty_end"))
        val answers=rows(values.getJSONArray("results"),100)
        if(status=="new")require(target.isNull("handoverId") && value.isNull("number") && value.isNull("templateId") && items.isEmpty() && answers.isEmpty() && (notes+dates).all {values.getString(it).isEmpty()} && allowed.all {it==CREATE})
        else {
            require(!target.isNull("handoverId") && !value.isNull("number") && !value.isNull("templateId") && items.isNotEmpty() && values.getString("handover_date").isNotEmpty() && CREATE !in allowed && items.size==answers.size)
            for(i in items.indices)require(listOf("key","result","note").all {items[i].getString(it)==answers[i].getString(it)})
            if(status=="approved" || target.getLong("version")>MAX_VERSION)require(allowed.isEmpty())
            else if(APPROVE in allowed)require(value.getJSONObject("readiness").getBoolean("ready") && value.getString("planStatus") in setOf("punch_list","ready_for_handover") && target.getLong("planVersion")<=MAX_VERSION)
        }
        require(value.toString().toByteArray().size<=ROW_BYTES)
        return copy(value).put("actions",JSONArray(allowed))
    }
    fun metadata(value:JSONObject,indexed:Boolean=false):JSONObject {
        if(!indexed) {val s=source(value);return JSONObject().put("target",s.getJSONObject("target")).put("status",s.getString("status")).put("actions",s.getJSONArray("actions")).put("readiness",s.getJSONObject("readiness")).put("sourceHash",EditorRecovery.fingerprint(s))}
        require(fields(value)==setOf("target","status","actions","readiness","sourceHash") && value.optString("status") in statuses && hash.matches(value.optString("sourceHash")))
        val t=publicTarget(value.getJSONObject("target"));require((value.getString("status")=="new")==t.isNull("handoverId"));actions(value.getJSONArray("actions"));readiness(value.getJSONObject("readiness"));return copy(value)
    }
    fun inventory(value:JSONArray,creation:Boolean,indexed:Boolean=false):JSONArray {
        val all=rows(value).map {metadata(it,indexed)};require(all.all {it.getJSONObject("target").isNull("handoverId")==creation})
        require(all.map {it.getJSONObject("target").getString("planId")}.distinct().size==all.size)
        if(!creation)require(all.map {it.getJSONObject("target").getString("handoverId")}.distinct().size==all.size)
        return JSONArray(all)
    }
    fun seed(operation:String,source:JSONObject?):JSONObject {
        require(operation in operations)
        if(operation==CREATE)return JSONObject().put("plan_id",source?.getJSONObject("target")?.getString("planId")?:"").put("template_id","")
        if(source!=null)return copy(source.getJSONObject("values"))
        val blank=JSONObject().put("results",JSONArray());for(field in notes+dates)blank.put(field,"");return blank
    }
    data class Grant(val operation:String,val target:Target?,val submit:Boolean,val sourceRaw:String?,val templatesRaw:String) {
        fun source()=sourceRaw?.let(::JSONObject)
        fun templates()=JSONArray(templatesRaw)
        val writable get()=submit && target!=null && target.version<=MAX_VERSION && source()?.getJSONArray("actions")?.let {a->(0 until a.length()).any {a.getString(it)==operation}}==true
        fun seed()=seed(operation,source())
        fun accepts(values:JSONObject)=runCatching {require(writable);OperationHandoverCommands.validateSubmission(requireNotNull(target),values,requireNotNull(source()),templates());true}.getOrDefault(false)
    }
    fun access(value:JSONObject)=OperationRequestSources.access(value)
    fun readable(header:JSONObject,owner:String,project:String,now:Long):Boolean=runCatching {
        require(uuid(project) && owner.length==73 && uuid(owner.substringBefore(':')) && uuid(owner.substringAfter(':')))
        val grant=header.getJSONObject("operationHandoverAccess");val duration=header.optLong("leaseMs",OfflineGrant.DAY)
        access(grant) && grant.getBoolean("view") && header.optString("module")==OperationHandoverWorkspaces.PREFIX+project && header.optString("mobileScope")==owner &&
            header.optString("operationHandoverOrganizationId")==owner.substringAfter(':') && header.optString("operationHandoverProjectId")==project && hash.matches(header.optString("version")) && duration<=OfflineGrant.DAY && OfflineGrant.valid(header.optLong("verified"),duration,now)
    }.getOrDefault(false)
    fun grant(header:JSONObject,owner:String,project:String,sourceId:String,now:Long):Grant?=runCatching {
        require(readable(header,owner,project,now));val (operation,record)=locator(sourceId);val access=header.getJSONObject("operationHandoverAccess")
        val creations=inventory(header.getJSONArray("operationHandoverCreations"),true,true);val sources=inventory(header.getJSONArray("operationHandoverMembers"),false,true)
        val all=rows(creations)+rows(sources);val templateIndex=templateInventory(header.getJSONArray("operationHandoverTemplates"),true)
        require(all.map {it.getJSONObject("target").getString("planId")}.distinct().size==all.size)
        if(!access.getBoolean("complete"))require(!access.getBoolean("submit") && all.isEmpty() && templateIndex.length()==0 && header.isNull("operationHandoverReadiness"))
        else {
            val ready=readiness(header.getJSONObject("operationHandoverReadiness"))
            require(access.getBoolean("submit")==all.any {it.getJSONArray("actions").length()>0} && all.all {EditorRecovery.fingerprint(it.getJSONObject("readiness"))==EditorRecovery.fingerprint(ready)})
            if(rows(creations).any {it.getJSONArray("actions").length()>0})require(templateIndex.length()>0)
        }
        val chosen=header.optJSONObject("operationHandoverSource")?.let(::source)
        var templates=JSONArray()
        if(chosen!=null) {
            val identity=if(operation==CREATE)"planId" else "handoverId"
            require(chosen.getJSONObject("target").getString(identity)==record)
            val index=rows(if(operation==CREATE)creations else sources).single {it.getJSONObject("target").getString(identity)==record}
            require(EditorRecovery.fingerprint(metadata(chosen))==EditorRecovery.fingerprint(index))
            if(operation==CREATE) {
                templates=OperationHandoverSources.templates(header.getJSONArray("operationHandoverTemplateBodies"))
                val normalized=JSONArray(rows(templateIndex).sortedBy {it.getString("id")})
                require(EditorRecovery.fingerprint(templateInventory(templates))==EditorRecovery.fingerprint(normalized))
            }
        }
        Grant(operation,chosen?.let {selected(operation,project,record,it.getJSONObject("target"))},access.getBoolean("complete") && access.getBoolean("submit"),chosen?.toString(),templates.toString())
    }.getOrNull()
    fun authorityKeys(owner:String,menu:String,project:String):Set<String> {
        require(owner.length==73 && uuid(owner.substringBefore(':')) && uuid(owner.substringAfter(':')) && hash.matches(menu) && uuid(project))
        return setOf("editor:$owner:$menu:quotation-options:module:${OperationHandoverWorkspaces.PREFIX}$project")
    }
    data class ReadSnapshot(val expected:Map<String,String>,val header:JSONObject,val session:String)
    fun readProject(c:Context,owner:String,menu:String,project:String):ReadSnapshot {
        require(ModuleRuntime.enabled(c) && EditorRecovery.current(c,owner,menu));val session=LocalWork.session(c)
        val key=authorityKeys(owner,menu,project).single();val source=LocalWork.moduleSnapshot(c,key)
        require(readable(source.value,owner,project,System.currentTimeMillis()) && EditorRecovery.current(c,owner,menu) && LocalWork.session(c)==session)
        return ReadSnapshot(mapOf(key to source.stamp),source.value,session)
    }
    data class Snapshot(val grant:Grant,val expected:Map<String,String>,val session:String)
    fun read(c:Context,owner:String,menu:String,project:String,sourceId:String):Snapshot {
        val access=readProject(c,owner,menu,project);val key=authorityKeys(owner,menu,project).single()
        val source=LocalWork.operationHandover(c,key,sourceId,true)
        require(source.stamp==access.expected.getValue(key) && EditorRecovery.current(c,owner,menu) && LocalWork.session(c)==access.session)
        val grant=requireNotNull(grant(source.value,owner,project,sourceId,System.currentTimeMillis())) {"Review the complete frozen handover source. Earlier raw inputs remain saved."}
        return Snapshot(grant,access.expected,access.session)
    }
    fun route(page:Uri,project:String,action:String,operation:String?=null,record:String?=null):Boolean {
        if(!uuid(project))return false
        if(action in setOf("read","history","checkReceipt"))return page.encodedPath=="/dashboard" || page.encodedPath?.startsWith("/dashboard/")==true
        OperationHandoverWorkspaces.route(page)?.let {return it.projectId==project && it.recordId!=null && (operation==null || it.operation==operation) && it.recordId==record}
        if(page.encodedFragment!=null || ModuleRuntime.module(page,true)!="handover_records")return false
        val selected=page.pathSegments.getOrNull(3)
        if(selected!=null)return operation!=CREATE && selected==record
        return page.getQueryParameter("project").let {it==null || it==project}
    }
}
