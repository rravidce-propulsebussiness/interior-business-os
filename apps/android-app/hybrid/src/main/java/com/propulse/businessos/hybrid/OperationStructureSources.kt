package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

/** Fixed structure identities. Current source/choice authority is a separate gate. */
internal object OperationStructureSources {
    const val WORK="save_work_packages"
    const val MILESTONE="save_project_milestones"
    const val TASK="save_project_tasks"
    const val ADD="dependency_add"
    const val REMOVE="dependency_remove"
    const val CREATION="creation"
    const val RECORD="record"
    const val MAX_VERSION=2147483646L
    const val MAX_ORIGINAL_BYTES=131072L
    const val MAX_CONTEXT_BYTES=1048576L
    const val PREFIX="operation-structure-workspaces:"
    val operations=listOf(WORK,MILESTONE,TASK,ADD,REMOVE)
    val saves=setOf(WORK,MILESTONE,TASK)
    val entities=setOf("work_packages","project_milestones","project_tasks")
    private val digest=Regex("[a-f0-9]{64}")
    // Structural source metadata omits its project; the enclosing authorized
    // module supplies it. This valid UUID is used only for shape validation.
    private const val STRUCTURAL_SCOPE="00000000-0000-4000-8000-000000000001"
    fun fields(value:JSONObject)=value.keys().asSequence().toSet()
    fun uuid(value:String)=OperationRequestSources.uuid(value)
    fun rawUuid(value:String)=uuid(value.lowercase())
    fun version(value:Any?)=OperationRequestSources.version(value)
    fun owner(value:String)=value.length==73 && uuid(value.substringBefore(':')) && uuid(value.substringAfter(':'))
    fun generation(value:String)=digest.matches(value)
    fun entity(operation:String)=when(operation) {
        WORK->"work_packages";MILESTONE->"project_milestones";TASK,ADD,REMOVE->"project_tasks"
        else->error("Unknown structure action")
    }
    data class Identity(val operation:String,val projectId:String,val planId:String,val mode:String,val recordId:String) {
        val sourceId get()="$operation:$planId:$mode:$recordId"
        val entity get()=entity(operation)
        fun json()=JSONObject().put("operation",operation).put("projectId",projectId).put("planId",planId).put("mode",mode).put("recordId",recordId)
    }
    fun identity(value:JSONObject):Identity {
        require(fields(value)==setOf("operation","projectId","planId","mode","recordId"))
        val result=Identity(value.getString("operation"),value.getString("projectId"),value.getString("planId"),value.getString("mode"),value.getString("recordId"))
        require(result.operation in operations && uuid(result.projectId) && uuid(result.planId) && uuid(result.recordId) && result.mode in setOf(CREATION,RECORD) && (result.mode!=CREATION || result.operation in saves))
        return result
    }
    fun locator(project:String,source:String):Identity {
        val parts=source.split(':');require(parts.size==4)
        return identity(JSONObject().put("operation",parts[0]).put("projectId",project).put("planId",parts[1]).put("mode",parts[2]).put("recordId",parts[3])).also {require(it.sourceId==source)}
    }
    data class Target(val operation:String,val projectId:String,val planId:String,val planVersion:Long,val revisionId:String?,val revisionVersion:Long,val recordId:String?,val recordVersion:Long,val context:String) {
        val entity get()=entity(operation)
        fun json()=JSONObject().put("planId",planId).put("planVersion",planVersion).put("revisionId",revisionId?:JSONObject.NULL).put("revisionVersion",revisionVersion)
            .put("recordId",recordId?:JSONObject.NULL).put("recordVersion",recordVersion).put("context",context)
    }
    fun target(operation:String,project:String,value:JSONObject):Target {
        require(operation in operations && uuid(project) && fields(value)==setOf("planId","planVersion","revisionId","revisionVersion","recordId","recordVersion","context"))
        require(uuid(value.optString("planId")) && version(value.opt("planVersion")) && value.getLong("planVersion")>0 && version(value.opt("revisionVersion")) && version(value.opt("recordVersion")))
        for((field,axis) in listOf("revisionId" to "revisionVersion","recordId" to "recordVersion"))require(if(value.isNull(field))value.getLong(axis)==0L else uuid(value.optString(field)) && value.getLong(axis)>0)
        val context=value.getString("context").split(':');require(context.size==2 && uuid(context[0]) && Regex("[a-f0-9]{32}").matches(context[1]))
        require(operation in saves || !value.isNull("recordId"))
        return Target(operation,project,value.getString("planId"),value.getLong("planVersion"),if(value.isNull("revisionId"))null else value.getString("revisionId"),value.getLong("revisionVersion"),if(value.isNull("recordId"))null else value.getString("recordId"),value.getLong("recordVersion"),value.getString("context"))
    }
    data class Selection(val identity:Identity,val target:Target) {
        val operation get()=identity.operation
        val projectId get()=identity.projectId
        val planId get()=identity.planId
        val recordId get()=identity.recordId
        val mode get()=identity.mode
        val id get()=identity.sourceId
        val entity get()=identity.entity
        val version get()=target.recordVersion
        val context get()=target.context
        val item get()=if(mode==CREATION)"New ${entity.replace('_',' ')} preparation" else "${entity.replace('_',' ')} $recordId"
        fun publicJson()=target.json()
        fun json()=identity.json().put("target",target.json())
    }
    fun selected(identity:Identity,value:JSONObject):Selection {
        identity(identity.json());val target=target(identity.operation,identity.projectId,value)
        require(identity.planId==target.planId && if(identity.mode==CREATION)target.recordId==null else target.recordId==identity.recordId)
        return Selection(identity,target)
    }
    fun selection(value:JSONObject):Selection {
        require(fields(value)==setOf("operation","projectId","planId","mode","recordId","target"))
        val id=JSONObject(value.toString()).also {it.remove("target")};return selected(identity(id),value.getJSONObject("target"))
    }
    fun module(entity:String,project:String):String {require(entity in entities && uuid(project));return PREFIX+entity+":"+project}
    fun moduleIdentity(value:String):Pair<String,String>?=runCatching {
        require(value.startsWith(PREFIX));val parts=value.removePrefix(PREFIX).split(':');require(parts.size==2 && module(parts[0],parts[1])==value);parts[0] to parts[1]
    }.getOrNull()
    fun fieldPolicy(value:JSONObject):JSONObject {
        require(fields(value)==setOf("blankOptionalBehavior","blankCreationOptionalBehavior","canClearReferences","canClearDates") && value.optString("blankOptionalBehavior")=="keep_existing" && value.optString("blankCreationOptionalBehavior")=="use_default" && value.opt("canClearReferences")==false && value.opt("canClearDates")==false)
        return JSONObject(value.toString())
    }
    fun plan(value:JSONObject):JSONObject {
        require(fields(value)==setOf("id","version","contractId","status") && uuid(value.optString("id")) && uuid(value.optString("contractId")) && value.optString("status") in OperationPlanSources.planStatuses)
        OperationPlanSnapshots.integer(value.opt("version"));return JSONObject(value.toString())
    }
    fun draftRevision(value:JSONObject):JSONObject {
        require(fields(value)==setOf("id","number","version","status") && uuid(value.optString("id")) && value.optString("status")=="draft")
        for(key in listOf("number","version"))OperationPlanSnapshots.integer(value.opt(key));return JSONObject(value.toString())
    }
    /** Structural parent equality alone does not grant authoring or dispatch. */
    fun parents(target:Target,plan:JSONObject,revision:JSONObject?) {
        plan(plan);require(plan.getString("id")==target.planId && plan.getLong("version")==target.planVersion)
        require((revision==null)==(target.revisionId==null))
        if(revision!=null) {draftRevision(revision);require(revision.getString("id")==target.revisionId && revision.getLong("version")==target.revisionVersion)}
    }
    fun target(value:JSONObject)=selection(value)
    fun validLocator(project:String,source:String)=runCatching {locator(project,source);true}.getOrDefault(false)
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    private fun rows(value:JSONArray):List<JSONObject> {require(value.length()<=500);return (0 until value.length()).map {value.getJSONObject(it)}}
    val categories=listOf("areas","scopes","commercialSources","members","workPackages","milestones","tasks","dependencies")
    fun emptyChoices()=JSONObject().also {v->categories.forEach {v.put(it,JSONObject.NULL)}}
    private fun label(value:Any?)=OperationPlanSnapshots.text(value,60000,false)
    fun choiceInventory(kind:String,value:JSONArray):JSONArray {
        require(kind in categories)
        val all=rows(value).map {row->
            val expected=when(kind) {
                "areas"->setOf("id","label","version")
                "scopes"->setOf("id","label","contractId","revisionId","sourceType","sourceId")
                "commercialSources"->setOf("contractId","sourceType","sourceId","label")
                "members"->setOf("id","label")
                "workPackages","milestones"->setOf("id","label","version","planId")
                "tasks"->setOf("id","label","version","planId","status")
                else->setOf("id","planId","taskId","predecessorId","version")
            }
            require(fields(row)==expected)
            for(field in expected-setOf("label","version","sourceType","status"))require(uuid(row.optString(field)))
            if("label" in expected)label(row.opt("label"))
            if("version" in expected)OperationPlanSnapshots.integer(row.opt("version"))
            if("sourceType" in expected)require(row.optString("sourceType") in setOf("quotation","change_order"))
            if(kind=="tasks")require(row.optString("status") in setOf("todo","in_progress","blocked","done","cancelled"))
            if(kind=="dependencies")require(row.getString("taskId")!=row.getString("predecessorId"))
            copy(row)
        }
        fun identity(row:JSONObject)=if(kind=="commercialSources")row.getString("contractId")+":"+row.getString("sourceType")+":"+row.getString("sourceId") else row.getString("id")
        require(all.map(::identity).distinct().size==all.size)
        if(kind=="dependencies")require(all.map {it.getString("taskId")+":"+it.getString("predecessorId")}.distinct().size==all.size)
        return JSONArray(all.sortedBy(::identity))
    }
    fun choices(value:JSONObject):JSONObject {
        require(fields(value)==categories.toSet())
        val result=JSONObject()
        for(kind in categories)result.put(kind,if(value.isNull(kind))JSONObject.NULL else choiceInventory(kind,value.getJSONArray(kind)))
        if(!result.isNull("dependencies")) {
            require(!result.isNull("tasks"));val tasks=rows(result.getJSONArray("tasks")).associateBy {it.getString("id")}
            for(edge in rows(result.getJSONArray("dependencies")))require(listOf("taskId","predecessorId").all {key->tasks[edge.getString(key)]?.optString("planId")==edge.getString("planId")})
        }
        require(OperationPlanSnapshots.compactBytes(result)<=MAX_CONTEXT_BYTES)
        return result
    }
    fun keptReferences(value:JSONArray,entity:String,record:JSONObject?):JSONArray {
        val allowed=when(entity) {"work_packages"->setOf("area_id","scope_id","source_id");"project_milestones"->setOf("owner_id");else->setOf("area_id","assigned_to","work_package_id","milestone_id")}
        val all=rows(value);require(all.size<=allowed.size && all.map {it.getString("field")}.distinct().size==all.size)
        for(proof in all) {
            val field=proof.getString("field");require(field in allowed && record!=null && uuid(proof.optString("id")) && proof.opt("eligible") is Boolean && record.optString(field)==proof.getString("id"))
            val extra=when(field) {"source_id"->setOf("sourceType");"scope_id"->setOf("sourceType","sourceId");else->emptySet()}
            require(fields(proof)==setOf("field","id","eligible")+extra)
            if(extra.isNotEmpty())require(proof.optString("sourceType") in setOf("quotation","change_order") && proof.getString("sourceType")==record.optString("source_type"))
            if(field=="scope_id")require(uuid(proof.optString("sourceId")) && proof.getString("sourceId")==record.optString("source_id"))
        }
        return JSONArray(all.sortedBy {it.getString("field")}.map(::copy))
    }
    fun source(value:JSONObject):JSONObject {
        require(fields(value)==setOf("entity","target","plan","draftRevision","record","fieldPolicy","keptReferences","actions","blockers"))
        val entity=value.getString("entity");require(entity in entities)
        val operation=when(entity) {"work_packages"->WORK;"project_milestones"->MILESTONE;else->TASK}
        // Public targets do not contain a project. The record, when present,
        // supplies the separately checked project; creation scope is checked by its module.
        val record=if(value.isNull("record"))null else OperationStructureRecords.record(entity,value.getJSONObject("record"))
        val parsed=target(operation,record?.getString("project_id")?:STRUCTURAL_SCOPE,value.getJSONObject("target"))
        parents(parsed,value.getJSONObject("plan"),value.optJSONObject("draftRevision").also {require(value.isNull("draftRevision") || it!=null)})
        require((record==null)==(parsed.recordId==null))
        if(record!=null)require(record.getString("id")==parsed.recordId && record.getLong("version")==parsed.recordVersion && record.getString("plan_id")==parsed.planId)
        fieldPolicy(value.getJSONObject("fieldPolicy"));val kept=keptReferences(value.getJSONArray("keptReferences"),entity,record)
        val actions=value.getJSONArray("actions");require(actions.length()<=3)
        val selected=(0 until actions.length()).map {actions.getString(it)}
        require(selected.distinct().size==selected.size && selected.all {it in operations && entity(it)==entity && (record!=null || it in saves)})
        if(selected.isNotEmpty())require(parsed.revisionId!=null && parsed.recordVersion<=MAX_VERSION)
        if(selected.any {it !in saves})require(value.getJSONObject("plan").getString("status") !in setOf("completed","cancelled","handed_over"))
        val blockers=value.getJSONArray("blockers");require(blockers.length()<=20);for(i in 0 until blockers.length())OperationPlanSnapshots.text(blockers.get(i),1000,false)
        require(OperationPlanSnapshots.compactBytes(value)<=MAX_CONTEXT_BYTES)
        return copy(value).put("actions",JSONArray(selected.sorted())).put("keptReferences",kept)
    }
    /** Captured context never crosses the bridge under an original read grant. */
    fun projection(value:JSONObject):JSONObject {
        val original=source(value)
        return JSONObject().put("entity",original.getString("entity")).put("record",original.get("record")).put("fieldPolicy",original.getJSONObject("fieldPolicy"))
    }
    fun metadata(value:JSONObject,indexed:Boolean=false):JSONObject {
        if(!indexed) {
            val original=source(value)
            return JSONObject().put("entity",original.getString("entity")).put("target",original.getJSONObject("target")).put("actions",original.getJSONArray("actions"))
                .put("sourceHash",EditorRecovery.fingerprint(original)).put("sourceBytes",OperationPlanSnapshots.compactBytes(original))
        }
        require(fields(value)==setOf("entity","target","actions","sourceHash","sourceBytes") && value.optString("entity") in entities && generation(value.optString("sourceHash")))
        val operation=when(value.getString("entity")) {"work_packages"->WORK;"project_milestones"->MILESTONE;else->TASK}
        val parsed=target(operation,STRUCTURAL_SCOPE,value.getJSONObject("target"))
        require((value.opt("sourceBytes") is Int || value.opt("sourceBytes") is Long) && value.getLong("sourceBytes") in 1..MAX_CONTEXT_BYTES)
        val actions=value.getJSONArray("actions");val all=(0 until actions.length()).map {actions.getString(it)}
        require(all.distinct().size==all.size && all.all {it in operations && entity(it)==value.getString("entity") && (parsed.recordId!=null || it in saves)})
        return copy(value).put("actions",JSONArray(all.sorted()))
    }
    fun sourceIdentity(value:JSONObject)=value.getJSONObject("target").let {it.getString("planId")+":"+if(it.isNull("recordId"))CREATION else it.getString("recordId")}
    fun inventory(value:JSONArray,creation:Boolean,indexed:Boolean=false):JSONArray {
        val all=rows(value).map {metadata(it,indexed)}
        require(all.all {it.getJSONObject("target").isNull("recordId")==creation} && all.map(::sourceIdentity).distinct().size==all.size)
        return JSONArray(all)
    }
    fun contextBytes(entity:String,access:JSONObject,creations:JSONArray,sources:JSONArray,choices:JSONObject,reason:Any?):Long {
        val scope="00000000-0000-0000-0000-000000000000"
        val head=JSONObject().put("organizationId",scope).put("projectId",scope).put("entity",entity).put("access",access).put("creations",JSONArray()).put("sources",JSONArray()).put("choices",choices).put("reason",reason?:JSONObject.NULL)
        var size=OperationPlanSnapshots.compactBytes(head)
        for(array in listOf(creations,sources)) {for(i in 0 until array.length())size+=array.getJSONObject(i).getLong("sourceBytes");size+=maxOf(0,array.length()-1)}
        return size
    }
    fun seed(operation:String,project:String,plan:String,source:JSONObject?):JSONObject? {
        if(source==null)return null
        val s=source(source);require(s.getString("entity")==entity(operation));val row=s.optJSONObject("record")
        val result=JSONObject();if(operation !in saves)return result.put("predecessor_id","")
        for(field in OperationStructureCommands.fields(operation))result.put(field,when(field) {
            "project_id"->project;"plan_id"->plan
            "source_type"->row?.optString(field)?:"manual";"scope_state"->row?.optString(field)?:"in_execution"
            "priority"->row?.optString(field)?:"normal";"weight"->row?.optString(field)?:"1"
            else->if(row==null || row.isNull(field))"" else row.get(field).toString()
        })
        return result
    }
    data class Grant(val identity:Identity,val target:Selection?,val submit:Boolean,val sourceRaw:String?,val choicesRaw:String) {
        val operation get()=identity.operation
        fun source()=sourceRaw?.let(::JSONObject)
        fun choices()=JSONObject(choicesRaw)
        val writable get()=submit && target!=null && source()?.getJSONArray("actions")?.let {a->(0 until a.length()).any {a.getString(it)==operation}}==true
        fun seed()=seed(operation,identity.projectId,identity.planId,source())
        fun accepts(values:JSONObject)=runCatching {require(writable);OperationStructureCommands.validateSubmission(requireNotNull(target),values,requireNotNull(source()),choices());true}.getOrDefault(false)
    }
    fun access(value:JSONObject):Boolean=runCatching {
        require(fields(value)==setOf("schemaVersion","complete","view","executionView","submit") && value.opt("schemaVersion")==1)
        require(listOf("complete","view","executionView","submit").all {value.opt(it) is Boolean})
        require(!value.getBoolean("submit") || value.getBoolean("complete") && value.getBoolean("view") && value.getBoolean("executionView"))
        require(!value.getBoolean("complete") || value.getBoolean("view"));true
    }.getOrDefault(false)
    fun reason(value:Any?)=value===JSONObject.NULL || value is String && value.length in 1..1000
    fun readable(header:JSONObject,owner:String,entity:String,project:String,now:Long):Boolean=runCatching {
        require(owner(owner) && entity in entities && uuid(project));val grant=header.getJSONObject("operationStructureAccess");val duration=header.optLong("leaseMs",OfflineGrant.DAY)
        access(grant) && grant.getBoolean("view") && header.optString("module")==module(entity,project) && header.optString("mobileScope")==owner && header.optString("operationStructureOrganizationId")==owner.substringAfter(':') && header.optString("operationStructureProjectId")==project && header.optString("operationStructureEntity")==entity && generation(header.optString("version")) && duration<=OfflineGrant.DAY && OfflineGrant.valid(header.optLong("verified"),duration,now)
    }.getOrDefault(false)
    fun grant(header:JSONObject,owner:String,project:String,sourceId:String,now:Long):Grant?=runCatching {
        val id=locator(project,sourceId);require(readable(header,owner,id.entity,project,now));val access=header.getJSONObject("operationStructureAccess")
        val creations=inventory(header.getJSONArray("operationStructureCreations"),true,true);val sources=inventory(header.getJSONArray("operationStructureMembers"),false,true)
        val all=rows(creations)+rows(sources);val choices=choices(header.getJSONObject("operationStructureChoices"))
        require(reason(header.opt("operationStructureReason")) && all.size<=500 && all.all {it.getString("entity")==id.entity} && contextBytes(id.entity,access,creations,sources,choices,header.opt("operationStructureReason"))<=MAX_CONTEXT_BYTES)
        for(group in all.groupBy {it.getJSONObject("target").getString("planId")}.values)require(group.map {entry->
            val target=entry.getJSONObject("target")
            listOf(target.getLong("planVersion"),target.get("revisionId"),target.getLong("revisionVersion"))
        }.distinct().size==1)
        if(!access.getBoolean("complete") || !access.getBoolean("executionView"))require(!access.getBoolean("submit") && all.isEmpty() && categories.all {choices.isNull(it)})
        else require(access.getBoolean("submit")==all.any {it.getJSONArray("actions").length()>0})
        val chosen=header.optJSONObject("operationStructureSource")?.let(::source)
        if(chosen!=null) {
            require(access.getBoolean("complete") && access.getBoolean("executionView"))
            val index=all.single {sourceIdentity(it)==sourceIdentity(chosen)}
            require(EditorRecovery.fingerprint(metadata(chosen))==EditorRecovery.fingerprint(index))
            selected(id,chosen.getJSONObject("target"));chosen.optJSONObject("record")?.let {require(it.getString("organization_id")==owner.substringAfter(':') && it.getString("project_id")==project)}
        }
        Grant(id,chosen?.let {selected(id,it.getJSONObject("target"))},access.getBoolean("complete") && access.getBoolean("submit"),chosen?.toString(),if(chosen!=null)choices.toString() else emptyChoices().toString())
    }.getOrNull()
    fun authorityKeys(owner:String,menu:String,entity:String,project:String):Set<String> {require(owner(owner) && generation(menu));return setOf("editor:$owner:$menu:quotation-options:module:${module(entity,project)}")}
    data class ReadSnapshot(val expected:Map<String,String>,val header:JSONObject,val session:String)
    fun readProject(c:Context,owner:String,menu:String,entity:String,project:String):ReadSnapshot {
        require(ModuleRuntime.enabled(c) && EditorRecovery.current(c,owner,menu));val session=LocalWork.session(c);val key=authorityKeys(owner,menu,entity,project).single();val snapshot=LocalWork.moduleSnapshot(c,key)
        require(readable(snapshot.value,owner,entity,project,System.currentTimeMillis()) && EditorRecovery.current(c,owner,menu) && LocalWork.session(c)==session)
        return ReadSnapshot(mapOf(key to snapshot.stamp),snapshot.value,session)
    }
    data class Snapshot(val grant:Grant,val expected:Map<String,String>,val session:String)
    fun read(c:Context,owner:String,menu:String,project:String,sourceId:String):Snapshot {
        val id=locator(project,sourceId);val access=readProject(c,owner,menu,id.entity,project);val key=authorityKeys(owner,menu,id.entity,project).single();val snapshot=LocalWork.operationStructure(c,key,sourceId,true)
        require(snapshot.stamp==access.expected.getValue(key) && EditorRecovery.current(c,owner,menu) && LocalWork.session(c)==access.session)
        return Snapshot(requireNotNull(grant(snapshot.value,owner,project,sourceId,System.currentTimeMillis())),access.expected,access.session)
    }
    fun route(page:Uri,id:Identity,action:String):Boolean {
        if(action in setOf("read","history","checkReceipt"))return page.encodedPath=="/dashboard" || page.encodedPath?.startsWith("/dashboard/")==true
        OperationStructureWorkspaces.route(page)?.let {return it.identity()==id}
        if(page.encodedFragment!=null || ModuleRuntime.module(page,true)!=id.entity)return false
        val selected=page.pathSegments.getOrNull(3)
        if(selected!=null)return id.mode==RECORD && selected==id.recordId
        return page.getQueryParameter("project").let {it==null || it==id.projectId}
    }
}
