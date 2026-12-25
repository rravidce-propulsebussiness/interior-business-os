package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

/** Independently readable rows and selected assignment proofs from one coherent
 * authenticated index. Kept references never create directory disclosure. */
internal object OperationSnagSources {
    const val CREATE="snag_create";const val ASSIGN="snag_assign"
    const val CREATION="creation";const val RECORD="record"
    const val PREFIX="operation-snag-workspaces:"
    const val MAX_VERSION=2147483646L;const val MAX_CONTEXT_BYTES=1048576L;const val MAX_ORIGINAL_BYTES=131072L;const val MAX_RETAINED_BYTES=2097152L
    val operations=listOf(CREATE,ASSIGN,"snag_in_progress","snag_ready_for_review","snag_verified","snag_closed","snag_reopened")
    val categories=listOf("members","vendors");val kinds=listOf("member","vendor")
    val rawReferences=mapOf("member" to "assigned_to","vendor" to "vendor_id")
    fun fields(v:JSONObject)=OperationInspectionSources.fields(v)
    fun uuid(v:String)=OperationInspectionSources.uuid(v)
    fun rawUuid(v:String)=OperationInspectionSources.rawUuid(v)
    fun version(v:Any?)=OperationInspectionSources.version(v)
    fun owner(v:String)=OperationInspectionSources.owner(v)
    fun generation(v:String)=OperationInspectionSources.generation(v)
    fun token(v:Any?)=OperationInspectionSources.token(v)
    fun copy(v:JSONObject)=OperationInspectionSources.copy(v)
    fun exact(a:Any?,b:Any?)=OperationInspectionSources.exact(a,b)
    fun rows(a:JSONArray)=OperationInspectionSources.rows(a)
    data class Identity(val operation:String,val projectId:String,val mode:String,val recordId:String) {
        val sourceId get()="$operation:$mode:$recordId"
        fun json()=JSONObject().put("operation",operation).put("projectId",projectId).put("mode",mode).put("recordId",recordId)
    }
    fun identity(v:JSONObject):Identity {
        require(fields(v)==setOf("operation","projectId","mode","recordId"));val id=Identity(v.getString("operation"),v.getString("projectId"),v.getString("mode"),v.getString("recordId"))
        require(id.operation in operations && uuid(id.projectId) && uuid(id.recordId) && id.mode==if(id.operation==CREATE)CREATION else RECORD);return id
    }
    fun locator(project:String,id:String):Identity {val parts=id.split(':');require(parts.size==3);return identity(JSONObject().put("operation",parts[0]).put("projectId",project).put("mode",parts[1]).put("recordId",parts[2]))}
    fun validLocator(project:String,id:String)=runCatching {locator(project,id);true}.getOrDefault(false)
    fun module(project:String):String {require(uuid(project));return PREFIX+project}
    fun moduleIdentity(name:String)=name.takeIf {it.startsWith(PREFIX)}?.removePrefix(PREFIX)?.takeIf(::uuid)
    class Selection(val identity:Identity,private val publicRaw:String) {
        val operation get()=identity.operation;val projectId get()=identity.projectId;val mode get()=identity.mode;val recordId get()=identity.recordId;val id get()=identity.sourceId
        val context get()=publicJson().getString("context");val version get()=publicJson().getLong("version");val item get()=if(mode==CREATION)"New snag" else "Snag"
        fun publicJson()=JSONObject(publicRaw)
        fun json()=identity.json().put("target",publicJson())
        override fun equals(other:Any?)=other is Selection && identity==other.identity && exact(publicJson(),other.publicJson())
        override fun hashCode()=31*identity.hashCode()+EditorRecovery.fingerprint(publicJson()).hashCode()
    }
    fun proof(kind:String,v:JSONObject):JSONObject {
        require(kind in kinds && fields(v)==setOf("kind","id","version","context","origin","recordId","recordVersion") && v.optString("kind")==kind && uuid(v.optString("id")))
        token(v.opt("context"));if(kind=="member")require(v.isNull("version")) else OperationSnagRecords.version(v.opt("version"))
        when(v.optString("origin")) {"directory"->require(v.isNull("recordId") && v.isNull("recordVersion"));"kept"->{require(uuid(v.optString("recordId")));OperationSnagRecords.version(v.opt("recordVersion"))};else->error("Unknown snag reference origin")}
        return copy(v)
    }
    fun recordTarget(v:JSONObject):JSONObject {
        require(fields(v)==setOf("snagId","version","context","selection") && uuid(v.optString("snagId")) && v.isNull("selection"));token(v.opt("context"));OperationSnagRecords.version(v.opt("version"));return copy(v)
    }
    fun target(operation:String,v:JSONObject):JSONObject {
        require(operation in operations && fields(v)==setOf("snagId","version","context","selection"));token(v.opt("context"))
        if(operation==CREATE)require(v.isNull("snagId") && version(v.opt("version")) && v.getLong("version")==0L && v.isNull("selection"))
        else if(operation==ASSIGN) {
            require(uuid(v.optString("snagId")));OperationSnagRecords.version(v.opt("version"));val selection=v.getJSONObject("selection");require(fields(selection)==kinds.toSet() && kinds.any {!selection.isNull(it)})
            for(kind in kinds)if(!selection.isNull(kind)) {val p=proof(kind,selection.getJSONObject(kind));if(p.getString("origin")=="kept")require(p.getString("recordId")==v.getString("snagId") && p.getLong("recordVersion")==v.getLong("version"))}
        } else recordTarget(v)
        return copy(v)
    }
    fun selected(id:Identity,v:JSONObject):Selection {identity(id.json());val t=target(id.operation,v);if(id.mode==RECORD)require(t.getString("snagId")==id.recordId);return Selection(id,t.toString())}
    fun selection(v:JSONObject):Selection {val id=JSONObject();for(k in listOf("operation","projectId","mode","recordId"))id.put(k,v.get(k));require(fields(v)==fields(id)+"target");return selected(identity(id),v.getJSONObject("target"))}
    fun target(v:JSONObject)=selection(v)
    fun policy()=JSONObject().put("creationTitle","javascript_trim").put("blankResolution","keep_existing").put("blankVerification","keep_existing").put("blankAssignment","clear").put("canClearEvidence",false).put("canEditCreationReferences",false)
    fun fieldPolicy(v:JSONObject):JSONObject {require(exact(v,policy()));return copy(v)}
    fun blockers(v:JSONArray) {require(v.length()<=10);for(i in 0 until v.length())require(v.get(i) is String && v.getString(i).length<=2000)}
    fun commitment(v:JSONObject):JSONObject {require(fields(v)==setOf("version","sha256") && v.opt("version")==1 && generation(v.optString("sha256")));return copy(v)}
    fun base(v:JSONObject):JSONObject {require(fields(v)==setOf("context","canCreate","blockers","postHandoverCommitment") && v.opt("canCreate") is Boolean);token(v.opt("context"));blockers(v.getJSONArray("blockers"));commitment(v.getJSONObject("postHandoverCommitment"));return copy(v)}
    fun fragment(kind:String,v:JSONObject):JSONObject {
        require(fields(v)==setOf("baseContext","proof","eligible","body") && v.opt("eligible")==true);token(v.opt("baseContext"));val p=proof(kind,v.getJSONObject("proof"));val body=v.getJSONObject("body");require(fields(body)==setOf("label"))
        if(p.getString("origin")=="kept")require(body.isNull("label")) else OperationSnagRecords.text(body.opt("label"))
        require(OperationPlanSnapshots.compactBytes(v)<=MAX_CONTEXT_BYTES);return copy(v)
    }
    fun label(kind:String,fragment:JSONObject)=fragment.getJSONObject("body").opt("label").let {if(it is String)it else if(kind=="member")"Selected member" else "Selected vendor"}
    fun fragments(v:JSONObject):JSONObject {require(fields(v)==kinds.toSet());for(k in kinds)if(!v.isNull(k))fragment(k,v.getJSONObject(k));return copy(v)}
    fun metadata(kind:String,v:JSONObject,indexed:Boolean=false):JSONObject {
        if(!indexed) {val f=fragment(kind,v);return JSONObject().put("baseContext",f.getString("baseContext")).put("proof",f.getJSONObject("proof")).put("eligible",true).put("label",label(kind,f)).put("fragmentHash",EditorRecovery.fingerprint(f)).put("fragmentBytes",OperationPlanSnapshots.compactBytes(f))}
        require(fields(v)==setOf("baseContext","proof","eligible","label","fragmentHash","fragmentBytes") && v.opt("eligible")==true && generation(v.optString("fragmentHash")));token(v.opt("baseContext"));proof(kind,v.getJSONObject("proof"));OperationSnagRecords.text(v.opt("label"));require(version(v.opt("fragmentBytes")) && v.getLong("fragmentBytes") in 1..MAX_CONTEXT_BYTES);return copy(v)
    }
    fun emptyChoices()=JSONObject().put("members",JSONObject.NULL).put("vendors",JSONObject.NULL)
    fun choices(v:JSONObject,indexed:Boolean=false):JSONObject {
        require(fields(v)==categories.toSet());for((i,category)in categories.withIndex())if(!v.isNull(category)) {val all=rows(v.getJSONArray(category));require(all.size<=500);for(f in all) {if(indexed)metadata(kinds[i],f,true) else fragment(kinds[i],f);require(f.getJSONObject("proof").getString("origin")=="directory")};require(all.map {it.getJSONObject("proof").getString("id")}.distinct().size==all.size)};return copy(v)
    }
    fun scope(v:JSONObject) {for(k in listOf("organizationId","projectId","actorId"))require(uuid(v.optString(k)));fieldPolicy(v.getJSONObject("fieldPolicy"))}
    fun authority(v:JSONObject,operation:String=v.getString("operation")):JSONObject {
        require(operation in operations && operation!=CREATE && v.optString("operation")==operation && fields(v)==setOf("operation","target")+(if(operation==ASSIGN)setOf("baseContext","keptReferences") else emptySet()))
        val t=recordTarget(v.getJSONObject("target"));if(operation==ASSIGN) {token(v.opt("baseContext"));val refs=fragments(v.getJSONObject("keptReferences"));for(k in kinds)refs.optJSONObject(k)?.let {val p=it.getJSONObject("proof");require(it.getString("baseContext")==v.getString("baseContext") && p.getString("origin")=="kept" && p.getString("recordId")==t.getString("snagId") && p.getLong("recordVersion")==t.getLong("version"))}}
        return copy(v)
    }
    private fun keptBelongs(record:JSONObject,f:JSONObject):Boolean {val p=f.getJSONObject("proof");return p.getString("origin")!="kept" || p.getString("recordId")==record.getString("id") && p.getLong("recordVersion")==record.getLong("version") && p.getString("id")==record.optString(rawReferences.getValue(p.getString("kind")))}
    fun entry(v:JSONObject):JSONObject {
        require(fields(v)==setOf("record","actions","blockers"));val r=OperationSnagRecords.record(v.getJSONObject("record"));blockers(v.getJSONArray("blockers"));val actions=rows(v.getJSONArray("actions"));require(actions.size<=6 && actions.map {it.getString("operation")}.distinct().size==actions.size)
        for(a in actions) {authority(a);val t=a.getJSONObject("target");require(t.getString("snagId")==r.getString("id") && t.getLong("version")==r.getLong("version") && r.getLong("version")<=MAX_VERSION && OperationSnagRecords.allowed(r.getString("status"),a.getString("operation")));if(a.getString("operation")==ASSIGN)for(k in kinds)a.getJSONObject("keptReferences").optJSONObject(k)?.let {require(keptBelongs(r,it))}}
        return copy(v)
    }
    fun review(v:JSONObject):JSONObject {
        scope(v);val op=v.getString("operation");require(op in operations);val common=setOf("organizationId","projectId","actorId","fieldPolicy","operation")
        if(op==CREATE) {require(fields(v)==common+setOf("target","base"));val t=target(op,v.getJSONObject("target"));val b=base(v.getJSONObject("base"));require(t.getString("context")==b.getString("context"))}
        else {
            val r=OperationSnagRecords.record(v.getJSONObject("record"));require(r.getString("organization_id")==v.getString("organizationId") && r.getString("project_id")==v.getString("projectId") && r.getLong("version")<=MAX_VERSION && OperationSnagRecords.allowed(r.getString("status"),op))
            val t:JSONObject
            if(op==ASSIGN) {require(fields(v)==common+setOf("record","base","fragments"));val b=authority(v.getJSONObject("base"),op);t=b.getJSONObject("target");val fs=fragments(v.getJSONObject("fragments"))
                for(k in kinds) {b.getJSONObject("keptReferences").optJSONObject(k)?.let {require(keptBelongs(r,it))};fs.optJSONObject(k)?.let {val p=it.getJSONObject("proof");require(it.getString("baseContext")==b.getString("baseContext") && keptBelongs(r,it));if(p.getString("origin")=="kept")require(exact(it,b.getJSONObject("keptReferences").optJSONObject(k))) else if(k=="member")require(p.getString("id")==v.getString("actorId"))}}
            } else {require(fields(v)==common+setOf("record","target"));t=recordTarget(v.getJSONObject("target"))}
            require(t.getString("snagId")==r.getString("id") && t.getLong("version")==r.getLong("version"))
        }
        require(OperationPlanSnapshots.compactBytes(v)<=MAX_CONTEXT_BYTES);return copy(v)
    }
    fun source(v:JSONObject):JSONObject {
        val op=v.getString("operation")
        if(op==ASSIGN) {val r=copy(v);r.remove("target");review(r);val t=target(op,v.getJSONObject("target"));val base=v.getJSONObject("base").getJSONObject("target");require(t.getString("snagId")==base.getString("snagId") && t.getLong("version")==base.getLong("version") && t.getString("context")==base.getString("context"));for(k in kinds)require(exact(t.getJSONObject("selection").optJSONObject(k),v.getJSONObject("fragments").optJSONObject(k)?.getJSONObject("proof")))}
        else {review(v);if(op==CREATE)require(v.getJSONObject("base").getBoolean("canCreate"))}
        require(OperationPlanSnapshots.compactBytes(v)<=MAX_CONTEXT_BYTES);return copy(v)
    }
    fun compose(id:Identity,review:JSONObject?,values:JSONObject):JSONObject?=runCatching {
        val r=review(requireNotNull(review));require(r.getString("operation")==id.operation && r.getString("projectId")==id.projectId)
        if(id.operation==ASSIGN) {OperationSnagCommands.validateValues(id.operation,values);val selection=JSONObject();for(k in kinds) {val raw=values.getString(rawReferences.getValue(k));val f=r.getJSONObject("fragments").optJSONObject(k);if(raw.isEmpty())require(f==null) else require(rawUuid(raw) && f?.getJSONObject("proof")?.getString("id")==raw.lowercase());selection.put(k,f?.getJSONObject("proof")?:JSONObject.NULL)};r.put("target",copy(r.getJSONObject("base").getJSONObject("target")).put("selection",selection))}
        selected(id,r.getJSONObject("target"));source(r)
    }.getOrNull()
    fun projection(v:JSONObject)=source(v)
    fun access(v:JSONObject)=OperationInspectionSources.access(v)
    fun reason(v:Any?)=v===JSONObject.NULL || v is String && v.length<=2000
    fun context(v:JSONObject):JSONObject {
        require(fields(v)==setOf("organizationId","projectId","actorId","access","fieldPolicy","creation","assignmentContext","records","choices","reason"));scope(v);val a=v.getJSONObject("access");require(access(a) && reason(v.opt("reason")));val all=rows(v.getJSONArray("records")).map(::entry);require(all.size<=500 && all.map {it.getJSONObject("record").getString("id")}.distinct().size==all.size)
        val c=choices(v.getJSONObject("choices"));val b=v.optJSONObject("creation")?.let(::base);require(v.has("creation") && v.has("assignmentContext"));if(!v.isNull("assignmentContext"))token(v.get("assignmentContext"))
        if(!a.getBoolean("complete") || !a.getBoolean("view"))require(!a.getBoolean("submit") && b==null && v.isNull("assignmentContext") && all.isEmpty() && categories.all(c::isNull)) else {
            if(v.isNull("assignmentContext"))require(categories.all(c::isNull))
            for((i,category)in categories.withIndex())for(f in rows(c.optJSONArray(category)?:JSONArray()))require(f.getString("baseContext")==v.getString("assignmentContext") && (kinds[i]!="member" || f.getJSONObject("proof").getString("id")==v.getString("actorId")))
            for(e in all) {val r=e.getJSONObject("record");require(r.getString("organization_id")==v.getString("organizationId") && r.getString("project_id")==v.getString("projectId"));for(action in rows(e.getJSONArray("actions")))if(action.getString("operation")==ASSIGN)require(action.getString("baseContext")==v.getString("assignmentContext"))}
            require(a.getBoolean("submit")== (b?.getBoolean("canCreate")==true || all.any {it.getJSONArray("actions").length()>0}))
        }
        require(OperationPlanSnapshots.compactBytes(v)<=MAX_CONTEXT_BYTES);return copy(v)
    }
    fun seed(id:Identity,record:JSONObject?):JSONObject? {
        if(id.operation==CREATE)return JSONObject().put("project_id",id.projectId).put("title","").put("description","").put("priority","low")
        if(record==null)return null
        val value=if(id.operation==ASSIGN)JSONObject().put("assigned_to",record.opt("assigned_to").takeIf {it is String}?:"").put("vendor_id",record.opt("vendor_id").takeIf {it is String}?:"") else JSONObject().put("status",id.operation.removePrefix("snag_")).put("resolution",record.getString("resolution")).put("verification",record.getString("verification"))
        return runCatching {OperationSnagCommands.validateValues(id.operation,value);value}.getOrNull()
    }
    data class Grant(val identity:Identity,val complete:Boolean,val submit:Boolean,val reviewRaw:String?,val choicesRaw:String,val seedRaw:String?,val recordRaw:String?=null) {
        val operation get()=identity.operation
        fun review()=reviewRaw?.let(::JSONObject);fun choices()=JSONObject(choicesRaw);fun seed()=seedRaw?.let(::JSONObject);fun record()=recordRaw?.let(::JSONObject)
        fun source(values:JSONObject)=compose(identity,review(),values)
        fun target(values:JSONObject)=source(values)?.let {selected(identity,it.getJSONObject("target"))}
        val writable get()=complete && submit && review()!=null
        fun accepts(values:JSONObject)=runCatching {require(writable);val s=requireNotNull(source(values));OperationSnagCommands.validateSubmission(selected(identity,s.getJSONObject("target")),values,s);true}.getOrDefault(false)
    }
    fun readable(header:JSONObject,owner:String,project:String,now:Long):Boolean=runCatching {require(owner(owner) && uuid(project));val a=header.getJSONObject("operationSnagAccess");val duration=header.optLong("leaseMs",OfflineGrant.DAY);access(a) && a.getBoolean("view") && header.optString("module")==module(project) && header.optString("mobileScope")==owner && header.optString("operationSnagOrganizationId")==owner.substringAfter(':') && header.optString("operationSnagActorId")==owner.substringBefore(':') && header.optString("operationSnagProjectId")==project && generation(header.optString("version")) && duration<=OfflineGrant.DAY && OfflineGrant.valid(header.optLong("verified"),duration,now)}.getOrDefault(false)
    fun authorityKeys(owner:String,menu:String,project:String):Set<String> {require(owner(owner) && generation(menu));return setOf("editor:$owner:$menu:quotation-options:module:${module(project)}")}
    data class ReadSnapshot(val expected:Map<String,String>,val header:JSONObject,val session:String)
    fun readProject(c:Context,owner:String,menu:String,project:String):ReadSnapshot {require(ModuleRuntime.enabled(c) && EditorRecovery.current(c,owner,menu));val session=LocalWork.session(c);val key=authorityKeys(owner,menu,project).single();val snapshot=LocalWork.moduleSnapshot(c,key);require(readable(snapshot.value,owner,project,System.currentTimeMillis()) && EditorRecovery.current(c,owner,menu) && LocalWork.session(c)==session);return ReadSnapshot(mapOf(key to snapshot.stamp),snapshot.value,session)}
    data class Snapshot(val grant:Grant,val expected:Map<String,String>,val session:String)
    fun read(c:Context,owner:String,menu:String,project:String,sourceId:String,values:JSONObject?=null):Snapshot {val id=locator(project,sourceId);val a=readProject(c,owner,menu,project);val key=authorityKeys(owner,menu,project).single();val snapshot=LocalWork.operationSnag(c,key,sourceId,values);require(snapshot.stamp==a.expected.getValue(key) && EditorRecovery.current(c,owner,menu) && LocalWork.session(c)==a.session);return Snapshot(OperationSnagIndex.grant(snapshot.value,owner,id,System.currentTimeMillis()),a.expected,a.session)}
    fun route(page:Uri,id:Identity,action:String):Boolean {
        if(action in setOf("read","history","checkReceipt"))return page.encodedPath=="/dashboard" || page.encodedPath?.startsWith("/dashboard/")==true
        OperationSnagWorkspaces.route(page)?.let {return it.identity()==id || it.projectId==null && it.mode==RECORD && id.mode==RECORD && it.recordId==id.recordId && it.operation==id.operation}
        if(page.encodedFragment!=null || ModuleRuntime.module(page,true)!="project_snags")return false
        val selected=page.pathSegments.getOrNull(3);if(selected!=null)return id.mode==RECORD && selected==id.recordId
        return page.getQueryParameter("project").let {it==null || it==id.projectId}
    }
}
