package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

/** Independent project authority and complete current physical plan sources. */
internal object OperationPlanSources {
    const val CREATE="plan_create"
    const val REVISE="plan_revise"
    const val STATUS="plan_status"
    const val REFRESH="plan_refresh"
    const val APPROVE="plan_approve"
    const val MAX_VERSION=2147483646L
    const val ROW_BYTES=8*1024*1024
    const val MAX_CONTEXT_BYTES=1024*1024
    val operations=listOf(CREATE,REVISE,REFRESH,APPROVE,STATUS)
    val planStatuses=setOf("not_started","planning","in_progress","on_hold","punch_list","ready_for_handover","handed_over","completed","cancelled")
    val nextStatuses=setOf("planning","in_progress","on_hold","punch_list","ready_for_handover","completed","cancelled")
    val revisionStatuses=setOf("draft","approved","superseded","cancelled")
    private val hash=Regex("[a-f0-9]{64}")
    private val fingerprint=Regex("[a-f0-9]{32}")
    fun uuid(value:String)=OperationRequestSources.uuid(value)
    fun rawUuid(value:String)=uuid(value.lowercase())
    fun version(value:Any?)=OperationRequestSources.version(value)
    fun fields(value:JSONObject)=value.keys().asSequence().toSet()
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    fun sourceId(operation:String,record:String):String {require(operation in operations && uuid(record));return "$operation:$record"}
    fun locator(source:String):Pair<String,String> {val p=source.split(':');require(p.size==2 && sourceId(p[0],p[1])==source);return p[0] to p[1]}
    fun validLocator(project:String,source:String)=runCatching {require(uuid(project));locator(source);true}.getOrDefault(false)
    fun identity(operation:String)=when(operation) {CREATE->"contractId";REVISE,STATUS->"planId";REFRESH,APPROVE->"revisionId";else->error("Unknown plan action")}
    data class Target(val operation:String,val projectId:String,val recordId:String,val contractId:String,val planId:String?,val revisionId:String?,val planVersion:Long,val revisionVersion:Long,val context:String) {
        val id get()=sourceId(operation,recordId)
        val version get()=if(operation in setOf(REFRESH,APPROVE))revisionVersion else planVersion
        val item get()=if(planId==null)"Plan for contract $contractId" else if(revisionId!=null)"Plan revision $revisionId" else "Execution plan $planId"
        fun publicJson()=JSONObject().put("contractId",contractId).put("planId",planId?:JSONObject.NULL).put("revisionId",revisionId?:JSONObject.NULL).put("planVersion",planVersion).put("revisionVersion",revisionVersion).put("context",context)
        fun json()=JSONObject().put("operation",operation).put("projectId",projectId).put("recordId",recordId).put("target",publicJson())
    }
    fun publicTarget(v:JSONObject):JSONObject {
        require(fields(v)==setOf("contractId","planId","revisionId","planVersion","revisionVersion","context") && uuid(v.optString("contractId")) && (v.isNull("planId") || uuid(v.optString("planId"))) && (v.isNull("revisionId") || uuid(v.optString("revisionId"))) && version(v.opt("planVersion")) && version(v.opt("revisionVersion")))
        val context=v.optString("context").split(':');require(context.size==2 && uuid(context[0]) && fingerprint.matches(context[1]))
        require(if(v.isNull("planId"))v.getLong("planVersion")==0L && v.isNull("revisionId") && v.getLong("revisionVersion")==0L else v.getLong("planVersion")>0L && if(v.isNull("revisionId"))v.getLong("revisionVersion")==0L else v.getLong("revisionVersion")>0L)
        return copy(v)
    }
    fun selected(operation:String,project:String,record:String,v:JSONObject):Target {
        require(operation in operations && uuid(project) && uuid(record));publicTarget(v)
        require(record==v.getString(identity(operation)) && (operation==CREATE)==v.isNull("planId") && (operation in setOf(REFRESH,APPROVE))==!v.isNull("revisionId"))
        return Target(operation,project,record,v.getString("contractId"),if(v.isNull("planId"))null else v.getString("planId"),if(v.isNull("revisionId"))null else v.getString("revisionId"),v.getLong("planVersion"),v.getLong("revisionVersion"),v.getString("context"))
    }
    fun target(v:JSONObject):Target {require(fields(v)==setOf("operation","projectId","recordId","target"));return selected(v.getString("operation"),v.getString("projectId"),v.getString("recordId"),v.getJSONObject("target"))}
    private fun text(v:Any?,limit:Int,empty:Boolean=true)=OperationPlanSnapshots.text(v,limit,empty)
    private fun rows(v:JSONArray,limit:Int=250):List<JSONObject> {require(v.length()<=limit);return (0 until v.length()).map {v.getJSONObject(it)}}
    private fun strings(v:JSONArray,allowed:Set<String>):List<String> {require(v.length()<=allowed.size);val all=(0 until v.length()).map {v.getString(it)};require(all.distinct().size==all.size && all.all {it in allowed});return all.sorted()}
    fun readiness(v:JSONObject)=OperationHandoverSources.readiness(v)
    fun datePolicy(v:JSONObject):JSONObject {require(fields(v)==setOf("blankCreateDateBehavior","minimum","maximum") && v.optString("blankCreateDateBehavior")=="leave_unset" && v.optString("minimum")=="0001-01-01" && v.optString("maximum")=="9999-12-31");return copy(v)}
    fun managers(v:JSONArray):JSONArray {val all=rows(v).map {r->require(fields(r)==setOf("id","label") && uuid(r.optString("id")));text(r.opt("label"),400,false);copy(r)};require(all.map {it.getString("id")}.distinct().size==all.size);return JSONArray(all.sortedBy {it.getString("id")})}
    fun managerMetadata(v:JSONObject,indexed:Boolean=false):JSONObject {require(!indexed || fields(v)==setOf("id","label"));return managers(JSONArray().put(v)).getJSONObject(0)}
    fun managerInventory(v:JSONArray,indexed:Boolean=false)=managers(v)
    fun contract(v:JSONObject) {
        require(fields(v)==setOf("id","number","status","version","acceptedAt") && uuid(v.optString("id")) && v.optString("status") in setOf("pending","active","on_hold","completed","closed","cancelled"));text(v.opt("number"),400,false);OperationPlanSnapshots.integer(v.opt("version"));OperationPlanSnapshots.timestamp(v.opt("acceptedAt"))
    }
    fun estimate(v:JSONObject) {
        require(fields(v)==setOf("id","rootId","number","revisionNumber","version","status","scopeFingerprint","currentScopeFingerprint","matchesCurrentScope","approvedAt","approvedBy") && uuid(v.optString("id")) && uuid(v.optString("rootId")) && v.optString("status")=="approved")
        text(v.opt("number"),400,false);OperationPlanSnapshots.integer(v.opt("version"));OperationPlanSnapshots.integer(v.opt("revisionNumber"));require(fingerprint.matches(v.optString("scopeFingerprint")) && fingerprint.matches(v.optString("currentScopeFingerprint")) && v.opt("matchesCurrentScope") is Boolean && v.getBoolean("matchesCurrentScope")== (v.getString("scopeFingerprint")==v.getString("currentScopeFingerprint")))
        require(v.has("approvedAt") && v.has("approvedBy"));if(!v.isNull("approvedAt"))OperationPlanSnapshots.timestamp(v.opt("approvedAt"));if(!v.isNull("approvedBy"))require(uuid(v.optString("approvedBy")))
    }
    fun revision(v:JSONObject) {
        require(fields(v)==setOf("id","number","version","status","estimateRevisionId","scopeFingerprint","notes","approvedAt","approvedBy") && uuid(v.optString("id")) && uuid(v.optString("estimateRevisionId")) && v.optString("status") in revisionStatuses && fingerprint.matches(v.optString("scopeFingerprint")))
        OperationPlanSnapshots.integer(v.opt("number"));OperationPlanSnapshots.integer(v.opt("version"));text(v.opt("notes"),20000)
        if(v.getString("status") in setOf("approved","superseded")) {OperationPlanSnapshots.timestamp(v.opt("approvedAt"));require(uuid(v.optString("approvedBy")))} else require(v.isNull("approvedAt") && v.isNull("approvedBy"))
    }
    fun transitions(v:JSONObject):Set<String> {
        val p=v.optJSONObject("plan")?:return emptySet()
        val candidates=when(p.getString("status")) {"not_started"->setOf("planning","in_progress","cancelled");"planning"->setOf("in_progress","cancelled");"in_progress"->setOf("on_hold","punch_list","cancelled");"on_hold"->setOf("in_progress","cancelled");"punch_list"->setOf("in_progress","ready_for_handover");"ready_for_handover"->setOf("punch_list");"handed_over"->setOf("completed");else->emptySet()}
        return candidates.filter {s->(s!="in_progress" || !v.isNull("approvedRevision") && v.getBoolean("agreementAuthorized")) && (s !in setOf("ready_for_handover","completed") || v.getJSONObject("readiness").getBoolean("ready")) && (s!="completed" || v.getBoolean("hasApprovedHandover"))}.toSet()
    }
    fun source(v:JSONObject):JSONObject {
        require(fields(v)==setOf("kind","target","contract","plan","revision","estimate","review","savedSnapshot","draftRevision","approvedRevision","nextRevisionNumber","readiness","agreementAuthorized","hasApprovedHandover","datePolicy","allowedStatuses","actions","blockers"))
        val t=publicTarget(v.getJSONObject("target"));contract(v.getJSONObject("contract"));require(t.getString("contractId")==v.getJSONObject("contract").getString("id"))
        readiness(v.getJSONObject("readiness"));datePolicy(v.getJSONObject("datePolicy"));require(v.opt("agreementAuthorized") is Boolean && v.opt("hasApprovedHandover") is Boolean)
        val actions=strings(v.getJSONArray("actions"),operations.toSet());val statuses=strings(v.getJSONArray("allowedStatuses"),nextStatuses);val blockers=v.getJSONArray("blockers");require(blockers.length()<=10);for(i in 0 until blockers.length())text(blockers.get(i),1000,false)
        val plan=v.optJSONObject("plan");if(!v.isNull("plan"))OperationPlanSnapshots.plan(v.getJSONObject("plan"))
        for(k in listOf("revision","draftRevision","approvedRevision"))if(!v.isNull(k))revision(v.getJSONObject(k))
        if(!v.isNull("estimate"))estimate(v.getJSONObject("estimate"))
        for(k in listOf("review","savedSnapshot"))if(!v.isNull(k))OperationPlanSnapshots.snapshot(v.getJSONObject(k))
        if(!v.isNull("nextRevisionNumber"))OperationPlanSnapshots.integer(v.opt("nextRevisionNumber"))
        require(v.isNull("draftRevision") || v.getJSONObject("draftRevision").getString("status")=="draft");require(v.isNull("approvedRevision") || v.getJSONObject("approvedRevision").getString("status")=="approved")
        val matched=v.optJSONObject("estimate")?.opt("matchesCurrentScope")==true
        if(v.getString("kind")=="creation") {
            require(t.isNull("planId") && listOf("plan","revision","review","savedSnapshot","draftRevision","approvedRevision").all(v::isNull) && v.opt("nextRevisionNumber")==1 && statuses.isEmpty() && actions.all {it==CREATE})
            require(actions.isEmpty() || matched && v.getJSONObject("contract").getString("status") !in setOf("closed","cancelled"))
        } else {
            require(plan!=null && v.optJSONObject("review")!=null && t.getString("planId")==plan.getString("id") && t.getLong("planVersion")==plan.getLong("version") && plan.getString("contract_id")==t.getString("contractId") && EditorRecovery.fingerprint(v.getJSONObject("review").getJSONObject("plan"))==EditorRecovery.fingerprint(plan) && CREATE !in actions)
            if(!v.isNull("savedSnapshot")) {val old=v.getJSONObject("savedSnapshot").getJSONObject("plan");require(listOf("id","organization_id","project_id","contract_id").all {old.getString(it)==plan.getString(it)})}
            if(v.getString("kind")=="plan") {
                require(t.isNull("revisionId") && v.isNull("revision") && v.isNull("savedSnapshot") && actions.all {it in setOf(REVISE,STATUS)} && (STATUS in actions)==statuses.isNotEmpty() && statuses.all {it in transitions(v)})
                require(actions.isEmpty() || t.getLong("planVersion")<=MAX_VERSION)
                require(REVISE !in actions || v.isNull("draftRevision") && !v.isNull("nextRevisionNumber") && matched && plan.getString("status") !in setOf("completed","cancelled","handed_over"))
            } else {
                require(v.getString("kind")=="revision");val r=v.getJSONObject("revision")
                require(t.getString("revisionId")==r.getString("id") && t.getLong("revisionVersion")==r.getLong("version") && statuses.isEmpty() && actions.all {it in setOf(REFRESH,APPROVE)})
                if(r.getString("status") in setOf("approved","superseded"))require(!v.isNull("savedSnapshot"))
                if(r.getString("status")!="draft")require(actions.isEmpty()) else {
                    require(EditorRecovery.fingerprint(r)==EditorRecovery.fingerprint(v.getJSONObject("draftRevision")) && (actions.isEmpty() || r.getLong("version")<=MAX_VERSION))
                    require(REFRESH !in actions || matched && plan.getString("status") !in setOf("completed","cancelled","handed_over"))
                    require(APPROVE !in actions || matched && r.getString("estimateRevisionId")==v.getJSONObject("estimate").getString("id") && r.getString("scopeFingerprint")==v.getJSONObject("estimate").getString("scopeFingerprint") && v.getJSONObject("review").getJSONArray("tasks").length()>0)
                }
            }
        }
        require(v.toString().toByteArray().size<=ROW_BYTES);return copy(v).put("actions",JSONArray(actions)).put("allowedStatuses",JSONArray(statuses))
    }
    private val comparable=listOf("contractHash","planHash","reviewHash","estimateHash","draftRevision","approvedRevision","nextRevisionNumber","readiness","agreementAuthorized","hasApprovedHandover")
    private fun revisionMetadata(value:JSONObject?,indexed:Boolean=false):Any {
        if(value==null)return JSONObject.NULL
        if(!indexed) {
            revision(value);return JSONObject().put("id",value.getString("id")).put("number",value.getLong("number")).put("version",value.getLong("version")).put("status",value.getString("status")).put("hash",EditorRecovery.fingerprint(value))
        }
        require(fields(value)==setOf("id","number","version","status","hash") && uuid(value.optString("id")) && value.optString("status") in revisionStatuses && hash.matches(value.optString("hash")))
        OperationPlanSnapshots.integer(value.opt("number"));OperationPlanSnapshots.integer(value.opt("version"));return copy(value)
    }
    fun metadata(v:JSONObject,indexed:Boolean=false):JSONObject {
        if(!indexed) {
            val s=source(v);val result=JSONObject().put("target",s.getJSONObject("target")).put("kind",s.getString("kind")).put("actions",s.getJSONArray("actions")).put("readiness",s.getJSONObject("readiness")).put("sourceHash",EditorRecovery.fingerprint(s)).put("sourceBytes",OperationPlanSnapshots.compactBytes(s))
            for(field in listOf("contract","plan","review","estimate"))result.put(field+"Hash",if(s.isNull(field))JSONObject.NULL else EditorRecovery.fingerprint(s.getJSONObject(field)))
            for(field in listOf("revision","draftRevision","approvedRevision"))result.put(field,revisionMetadata(s.optJSONObject(field)))
            for(field in listOf("nextRevisionNumber","agreementAuthorized","hasApprovedHandover"))result.put(field,s.get(field))
            return result
        }
        require(fields(v)==setOf("target","kind","actions","readiness","sourceHash","sourceBytes","contractHash","planHash","reviewHash","estimateHash","revision","draftRevision","approvedRevision","nextRevisionNumber","agreementAuthorized","hasApprovedHandover") && v.optString("kind") in setOf("creation","plan","revision") && hash.matches(v.optString("sourceHash")))
        require((v.opt("sourceBytes") is Int || v.opt("sourceBytes") is Long) && v.getLong("sourceBytes") in 1..ROW_BYTES.toLong())
        val t=publicTarget(v.getJSONObject("target"));require((v.getString("kind")=="creation")==t.isNull("planId") && (v.getString("kind")=="revision")==!t.isNull("revisionId"));strings(v.getJSONArray("actions"),operations.toSet());readiness(v.getJSONObject("readiness"))
        require(hash.matches(v.optString("contractHash")) && v.opt("agreementAuthorized") is Boolean && v.opt("hasApprovedHandover") is Boolean)
        for(field in listOf("planHash","reviewHash","estimateHash"))require(v.isNull(field) || hash.matches(v.getString(field)))
        for(field in listOf("revision","draftRevision","approvedRevision"))revisionMetadata(v.optJSONObject(field).also {require(v.isNull(field) || it!=null)},true)
        if(!v.isNull("nextRevisionNumber"))OperationPlanSnapshots.integer(v.opt("nextRevisionNumber"))
        require((v.getString("kind")=="revision")==!v.isNull("revision") && (v.getString("kind")=="creation")==v.isNull("planHash") && v.isNull("planHash")==v.isNull("reviewHash"))
        if(!v.isNull("revision"))require(v.getJSONObject("revision").getString("id")==t.getString("revisionId") && v.getJSONObject("revision").getLong("version")==t.getLong("revisionVersion"))
        require(v.isNull("draftRevision") || v.getJSONObject("draftRevision").getString("status")=="draft");require(v.isNull("approvedRevision") || v.getJSONObject("approvedRevision").getString("status")=="approved")
        return copy(v)
    }
    /** Compare complete sibling inventories through hashes of each exact source
     * object. Selected bodies still require their own full sourceHash match. */
    fun consistent(creations:JSONArray,sources:JSONArray) {
        val create=rows(creations);val all=rows(sources,500);val plans=all.filter {it.getString("kind")=="plan"};val revisions=all.filter {it.getString("kind")=="revision"}
        require((create+plans).map {it.getJSONObject("target").getString("contractId")}.distinct().size==create.size+plans.size)
        require(plans.map {it.getJSONObject("target").getString("planId")}.distinct().size==plans.size && revisions.map {it.getJSONObject("target").getString("revisionId")}.distinct().size==revisions.size)
        for(plan in plans) {
            val target=plan.getJSONObject("target");val siblings=revisions.filter {it.getJSONObject("target").getString("planId")==target.getString("planId")};val metadata=siblings.map {it.getJSONObject("revision")}
            val drafts=metadata.filter {it.getString("status")=="draft"};val approved=metadata.filter {it.getString("status")=="approved"};require(drafts.size<=1 && approved.size<=1 && metadata.map {it.getLong("number")}.distinct().size==metadata.size)
            val maximum=metadata.maxOfOrNull {it.getLong("number")}?:0L;val next=if(maximum==2147483647L)JSONObject.NULL else maximum+1
            require(EditorRecovery.fingerprint(plan.get("draftRevision"))==EditorRecovery.fingerprint(drafts.singleOrNull()?:JSONObject.NULL) && EditorRecovery.fingerprint(plan.get("approvedRevision"))==EditorRecovery.fingerprint(approved.singleOrNull()?:JSONObject.NULL) && EditorRecovery.fingerprint(plan.get("nextRevisionNumber"))==EditorRecovery.fingerprint(next))
            for(sibling in siblings)require(sibling.getJSONObject("target").getString("contractId")==target.getString("contractId") && sibling.getJSONObject("target").getLong("planVersion")==target.getLong("planVersion") && comparable.all {EditorRecovery.fingerprint(sibling.get(it))==EditorRecovery.fingerprint(plan.get(it))})
        }
        require(revisions.all {revision->plans.any {it.getJSONObject("target").getString("planId")==revision.getJSONObject("target").getString("planId")}})
    }
    fun inventory(v:JSONArray,creation:Boolean,indexed:Boolean=false):JSONArray {
        val all=rows(v,if(creation)250 else 500).map {metadata(it,indexed)};require(all.all {(it.getString("kind")=="creation")==creation})
        require(all.map {sourceIdentity(it)}.distinct().size==all.size);return JSONArray(all)
    }
    fun sourceIdentity(v:JSONObject)=v.getString("kind")+":"+v.getJSONObject("target").getString(when(v.getString("kind")) {"creation"->"contractId";"plan"->"planId";else->"revisionId"})
    fun contextBytes(access:JSONObject,creations:JSONArray,sources:JSONArray,managers:JSONArray,readiness:Any?,reason:Any?):Long {
        val head=JSONObject().put("access",access).put("creations",JSONArray()).put("sources",JSONArray()).put("managers",managers).put("readiness",readiness?:JSONObject.NULL).put("reason",reason?:JSONObject.NULL)
        var size=OperationPlanSnapshots.compactBytes(head)
        for(array in listOf(creations,sources)) {
            for(i in 0 until array.length())size+=array.getJSONObject(i).getLong("sourceBytes")
            size+=maxOf(0,array.length()-1)
        }
        return size
    }
    fun seed(operation:String,source:JSONObject?):JSONObject {require(operation in operations);return when(operation) {CREATE->JSONObject().put("contract_id",source?.getJSONObject("target")?.getString("contractId")?:"").put("manager_id","").put("planned_start","").put("planned_end","").put("notes","");REVISE->JSONObject().put("notes","");STATUS->JSONObject().put("status","").put("reason","");else->JSONObject()}}
    data class Grant(val operation:String,val target:Target?,val submit:Boolean,val sourceRaw:String?,val managersRaw:String) {
        fun source()=sourceRaw?.let(::JSONObject)
        fun managers()=JSONArray(managersRaw)
        val writable get()=submit && target!=null && target.version<=MAX_VERSION && source()?.getJSONArray("actions")?.let {a->(0 until a.length()).any {a.getString(it)==operation}}==true
        fun seed()=seed(operation,source())
        fun accepts(values:JSONObject)=runCatching {require(writable);OperationPlanCommands.validateSubmission(requireNotNull(target),values,requireNotNull(source()),managers());true}.getOrDefault(false)
    }
    fun access(value:JSONObject)=OperationRequestSources.access(value)
    fun readable(header:JSONObject,owner:String,project:String,now:Long):Boolean=runCatching {
        require(uuid(project) && owner.length==73 && uuid(owner.substringBefore(':')) && uuid(owner.substringAfter(':')))
        val grant=header.getJSONObject("operationPlanAccess");val duration=header.optLong("leaseMs",OfflineGrant.DAY)
        access(grant) && grant.getBoolean("view") && header.optString("module")==OperationPlanWorkspaces.PREFIX+project && header.optString("mobileScope")==owner && header.optString("operationPlanOrganizationId")==owner.substringAfter(':') && header.optString("operationPlanProjectId")==project && hash.matches(header.optString("version")) && duration<=OfflineGrant.DAY && OfflineGrant.valid(header.optLong("verified"),duration,now)
    }.getOrDefault(false)
    fun grant(header:JSONObject,owner:String,project:String,sourceId:String,now:Long):Grant?=runCatching {
        require(readable(header,owner,project,now));val (operation,record)=locator(sourceId);val access=header.getJSONObject("operationPlanAccess")
        val creations=inventory(header.getJSONArray("operationPlanCreations"),true,true);val sources=inventory(header.getJSONArray("operationPlanMembers"),false,true);val all=rows(creations)+rows(sources,500);val managerIndex=managers(header.getJSONArray("operationPlanManagers"))
        consistent(creations,sources)
        require(all.map(::sourceIdentity).distinct().size==all.size && contextBytes(access,creations,sources,managerIndex,header.opt("operationPlanReadiness"),header.opt("operationPlanReason"))<=MAX_CONTEXT_BYTES)
        if(!access.getBoolean("complete"))require(!access.getBoolean("submit") && all.isEmpty() && managerIndex.length()==0 && header.isNull("operationPlanReadiness")) else {
            val ready=readiness(header.getJSONObject("operationPlanReadiness"));require(access.getBoolean("submit")==all.any {it.getJSONArray("actions").length()>0} && all.all {EditorRecovery.fingerprint(it.getJSONObject("readiness"))==EditorRecovery.fingerprint(ready)})
        }
        val chosen=header.optJSONObject("operationPlanSource")?.let(::source)
        if(chosen!=null) {
            val identity=identity(operation);require(chosen.getJSONObject("target").getString(identity)==record)
            val kind=when(operation) {CREATE->"creation";REVISE,STATUS->"plan";else->"revision"}
            val index=all.single {it.getString("kind")==kind && it.getJSONObject("target").getString(identity)==record};require(EditorRecovery.fingerprint(metadata(chosen))==EditorRecovery.fingerprint(index))
            chosen.optJSONObject("plan")?.let {require(it.getString("organization_id")==owner.substringAfter(':') && it.getString("project_id")==project)}
        }
        Grant(operation,chosen?.let {selected(operation,project,record,it.getJSONObject("target"))},access.getBoolean("complete") && access.getBoolean("submit"),chosen?.toString(),if(operation==CREATE && chosen!=null)managerIndex.toString() else "[]")
    }.getOrNull()
    fun authorityKeys(owner:String,menu:String,project:String):Set<String> {require(owner.length==73 && uuid(owner.substringBefore(':')) && uuid(owner.substringAfter(':')) && hash.matches(menu) && uuid(project));return setOf("editor:$owner:$menu:quotation-options:module:${OperationPlanWorkspaces.PREFIX}$project")}
    data class ReadSnapshot(val expected:Map<String,String>,val header:JSONObject,val session:String)
    fun readProject(c:Context,owner:String,menu:String,project:String):ReadSnapshot {
        require(ModuleRuntime.enabled(c) && EditorRecovery.current(c,owner,menu));val session=LocalWork.session(c);val key=authorityKeys(owner,menu,project).single();val source=LocalWork.moduleSnapshot(c,key)
        require(readable(source.value,owner,project,System.currentTimeMillis()) && EditorRecovery.current(c,owner,menu) && LocalWork.session(c)==session);return ReadSnapshot(mapOf(key to source.stamp),source.value,session)
    }
    data class Snapshot(val grant:Grant,val expected:Map<String,String>,val session:String)
    fun read(c:Context,owner:String,menu:String,project:String,sourceId:String):Snapshot {
        val access=readProject(c,owner,menu,project);val key=authorityKeys(owner,menu,project).single();val source=LocalWork.operationPlan(c,key,sourceId,true)
        require(source.stamp==access.expected.getValue(key) && EditorRecovery.current(c,owner,menu) && LocalWork.session(c)==access.session)
        return Snapshot(requireNotNull(grant(source.value,owner,project,sourceId,System.currentTimeMillis())) {"Review the complete current plan and revision source. Earlier raw inputs remain saved."},access.expected,access.session)
    }
    fun route(page:Uri,project:String,action:String,operation:String?=null,record:String?=null):Boolean {
        if(!uuid(project))return false
        if(action in setOf("read","history","checkReceipt"))return page.encodedPath=="/dashboard" || page.encodedPath?.startsWith("/dashboard/")==true
        OperationPlanWorkspaces.route(page)?.let {return it.projectId==project && it.recordId!=null && (operation==null || it.operation==operation) && it.recordId==record}
        if(page.encodedFragment!=null || ModuleRuntime.module(page,true) !in setOf("execution_plans","execution_plan_revisions"))return false
        val selected=page.pathSegments.getOrNull(3);if(selected!=null)return operation!=CREATE && selected==record
        return page.getQueryParameter("project").let {it==null || it==project}
    }
}
