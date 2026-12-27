package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

/** A reviewed inspection source is composed from independently indexed bodies of
 * one current owner/project generation. Raw preparation has no completeness gate. */
internal object OperationInspectionSources {
    const val CREATE="inspection_create";const val SAVE="inspection_save";const val APPROVE="inspection_approve"
    const val CREATION="creation";const val RECORD="record"
    const val PREFIX="operation-inspection-workspaces:"
    const val MAX_VERSION=2147483646L;const val MAX_CONTEXT_BYTES=1048576L;const val MAX_ORIGINAL_BYTES=131072L;const val MAX_RETAINED_BYTES=2097152L
    val operations=listOf(CREATE,SAVE,APPROVE)
    val categories=listOf("templates","predecessors","areas","packages","inspectors")
    val kinds=listOf("template","predecessor","area","package","inspector")
    val rawReferences=mapOf("template" to "template_id","predecessor" to "predecessor_id","area" to "area_id","package" to "work_package_id","inspector" to "inspector_id")
    private val tokenPattern=Regex("[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}:[0-9a-f]{32}")
    fun fields(v:JSONObject)=v.keys().asSequence().toSet()
    fun uuid(v:String)=OperationRequestSources.uuid(v)
    fun rawUuid(v:String)=uuid(v.lowercase())
    fun version(v:Any?)=OperationRequestSources.version(v)
    fun owner(v:String)=v.length==73 && uuid(v.substringBefore(':')) && uuid(v.substringAfter(':'))
    fun generation(v:String)=Regex("[a-f0-9]{64}").matches(v)
    fun token(v:Any?):String {require(v is String && tokenPattern.matches(v));return v}
    fun copy(v:JSONObject)=JSONObject(v.toString())
    fun exact(a:Any?,b:Any?)=EditorRecovery.fingerprint(a)==EditorRecovery.fingerprint(b)
    fun rows(a:JSONArray)= (0 until a.length()).map {a.getJSONObject(it)}
    fun nullable(v:JSONObject,key:String,check:(JSONObject)->JSONObject) {require(v.has(key));if(!v.isNull(key))check(v.getJSONObject(key))}
    data class Identity(val operation:String,val projectId:String,val mode:String,val recordId:String) {
        val sourceId get()="$operation:$mode:$recordId"
        fun json()=JSONObject().put("operation",operation).put("projectId",projectId).put("mode",mode).put("recordId",recordId)
    }
    fun identity(v:JSONObject):Identity {
        require(fields(v)==setOf("operation","projectId","mode","recordId"));val result=Identity(v.getString("operation"),v.getString("projectId"),v.getString("mode"),v.getString("recordId"))
        require(result.operation in operations && uuid(result.projectId) && uuid(result.recordId) && result.mode==if(result.operation==CREATE)CREATION else RECORD);return result
    }
    fun locator(project:String,id:String):Identity {val p=id.split(':');require(p.size==3);return identity(JSONObject().put("operation",p[0]).put("projectId",project).put("mode",p[1]).put("recordId",p[2]))}
    fun validLocator(project:String,id:String)=runCatching {locator(project,id);true}.getOrDefault(false)
    fun module(project:String):String {require(uuid(project));return PREFIX+project}
    fun moduleIdentity(name:String)=name.takeIf {it.startsWith(PREFIX)}?.removePrefix(PREFIX)?.takeIf(::uuid)
    class Selection(val identity:Identity,private val publicRaw:String) {
        val operation get()=identity.operation;val projectId get()=identity.projectId;val mode get()=identity.mode;val recordId get()=identity.recordId;val id get()=identity.sourceId
        val context get()=publicJson().getString("context");val version get()=publicJson().getLong("version");val item get()=if(mode==CREATION)"New inspection" else "Inspection"
        fun publicJson()=JSONObject(publicRaw)
        fun json()=identity.json().put("target",publicJson())
        override fun equals(other:Any?)=other is Selection && identity==other.identity && exact(publicJson(),other.publicJson())
        override fun hashCode()=31*identity.hashCode()+EditorRecovery.fingerprint(publicJson()).hashCode()
    }
    fun proof(kind:String,v:JSONObject):JSONObject {
        require(kind in kinds && fields(v)==setOf("kind","id","version","context") && v.optString("kind")==kind && uuid(v.optString("id")))
        token(v.opt("context"));if(kind=="inspector")require(v.isNull("version")) else OperationInspectionRecords.version(v.opt("version"));return copy(v)
    }
    fun target(operation:String,v:JSONObject):JSONObject {
        require(operation in operations && fields(v)==setOf("inspectionId","version","context","selection"));token(v.opt("context"))
        if(operation==CREATE) {
            require(v.isNull("inspectionId") && version(v.opt("version")) && v.getLong("version")==0L);val selection=v.getJSONObject("selection");require(fields(selection)==kinds.toSet())
            for(kind in kinds)if(selection.isNull(kind))require(kind !in setOf("template","inspector")) else proof(kind,selection.getJSONObject(kind))
        } else {require(uuid(v.optString("inspectionId")) && v.isNull("selection"));OperationInspectionRecords.version(v.opt("version"))}
        return copy(v)
    }
    fun selected(id:Identity,v:JSONObject):Selection {identity(id.json());val t=target(id.operation,v);if(id.mode==RECORD)require(t.getString("inspectionId")==id.recordId);return Selection(id,t.toString())}
    fun selection(v:JSONObject):Selection {val id=JSONObject();for(k in listOf("operation","projectId","mode","recordId"))id.put(k,v.get(k));require(fields(v)==fields(id)+"target");return selected(identity(id),v.getJSONObject("target"))}
    fun target(v:JSONObject)=selection(v)
    fun policy()=JSONObject().put("blankCreateNotes","empty").put("blankSavedNotes","keep_existing").put("blankCreateDate","server_current_date").put("blankChecklistNote","empty").put("canClearSavedNotes",false).put("canEditSavedDate",false).put("canEditSavedReferences",false)
    fun fieldPolicy(v:JSONObject):JSONObject {require(exact(v,policy()));return copy(v)}
    fun blockers(v:JSONArray) {require(v.length()<=20);for(i in 0 until v.length())require(v.get(i) is String && v.getString(i).length in 1..1000)}
    fun base(v:JSONObject):JSONObject {require(fields(v)==setOf("context","canCreate","blockers") && v.opt("canCreate") is Boolean);token(v.opt("context"));blockers(v.getJSONArray("blockers"));return copy(v)}
    fun commitment(v:JSONObject):JSONObject {require(fields(v)==setOf("version","sha256") && v.opt("version")==1 && generation(v.optString("sha256")));return copy(v)}
    fun fragment(kind:String,v:JSONObject):JSONObject {
        require(fields(v)==setOf("baseContext","proof","eligible","body") && v.opt("eligible")==true);token(v.opt("baseContext"));val p=proof(kind,v.getJSONObject("proof"));val b=v.getJSONObject("body")
        when(kind) {
            "template"->{require(fields(b)==setOf("snapshot"));val s=OperationInspectionRecords.template(b.getJSONObject("snapshot"));require(s.getBoolean("active") && s.getString("id")==p.getString("id") && s.getLong("version")==p.getLong("version"))}
            "predecessor"->{require(fields(b)==setOf("number","status","templateId","templateSnapshot","isFinal","mandatory","leaf") && b.opt("leaf")==true && b.optString("status") in setOf("failed","requires_rework"));OperationInspectionRecords.text(b.opt("number"),empty=false);require(uuid(b.optString("templateId")) && b.opt("isFinal") is Boolean && b.opt("mandatory") is Boolean);val s=OperationInspectionRecords.template(b.getJSONObject("templateSnapshot"));require(b.getString("templateId")==s.getString("id") && b.getBoolean("isFinal")==s.getBoolean("is_final") && b.getBoolean("mandatory")==s.getBoolean("mandatory"))}
            "area","package"->{require(fields(b)==setOf("name"));OperationInspectionRecords.label(b.opt("name"),200)}
            "inspector"->{require(fields(b)==setOf("label"));OperationInspectionRecords.text(b.opt("label"),empty=false)}
        }
        require(OperationPlanSnapshots.compactBytes(v)<=MAX_CONTEXT_BYTES);return copy(v)
    }
    fun label(kind:String,fragment:JSONObject):String {val b=fragment.getJSONObject("body");return when(kind) {"template"->b.getJSONObject("snapshot").getString("name");"predecessor"->b.getString("number");"area","package"->b.getString("name");else->b.getString("label")}}
    fun metadata(kind:String,value:JSONObject,indexed:Boolean=false):JSONObject {
        if(!indexed) {val v=fragment(kind,value);return JSONObject().put("baseContext",v.getString("baseContext")).put("proof",v.getJSONObject("proof")).put("eligible",true).put("label",label(kind,v)).put("fragmentHash",EditorRecovery.fingerprint(v)).put("fragmentBytes",OperationPlanSnapshots.compactBytes(v))}
        require(fields(value)==setOf("baseContext","proof","eligible","label","fragmentHash","fragmentBytes") && value.opt("eligible")==true && generation(value.optString("fragmentHash")))
        token(value.opt("baseContext"));proof(kind,value.getJSONObject("proof"));OperationInspectionRecords.text(value.opt("label"),empty=false)
        require(version(value.opt("fragmentBytes")) && value.getLong("fragmentBytes") in 1..MAX_CONTEXT_BYTES);return copy(value)
    }
    fun emptyChoices()=JSONObject().also {for(k in categories)it.put(k,JSONObject.NULL)}
    fun choices(v:JSONObject,indexed:Boolean=false):JSONObject {
        require(fields(v)==categories.toSet());val result=JSONObject()
        for((i,category) in categories.withIndex()) {if(v.isNull(category))result.put(category,JSONObject.NULL) else {val all=rows(v.getJSONArray(category));require(all.size<=500);val found=all.map {if(indexed)metadata(kinds[i],it,true) else fragment(kinds[i],it)};require(found.map {it.getJSONObject("proof").getString("id")}.distinct().size==found.size);result.put(category,JSONArray(found))}}
        return result
    }
    fun scope(v:JSONObject) {for(k in listOf("organizationId","projectId","actorId"))require(uuid(v.optString(k)));fieldPolicy(v.getJSONObject("fieldPolicy"))}
    fun authority(v:JSONObject,operation:String):JSONObject {
        require(operation in setOf(SAVE,APPROVE) && fields(v)==setOf("operation","target")+(if(operation==APPROVE)setOf("documentCommitment") else emptySet()) && v.optString("operation")==operation)
        target(operation,v.getJSONObject("target"));if(operation==APPROVE)commitment(v.getJSONObject("documentCommitment"));return copy(v)
    }
    fun entry(v:JSONObject):JSONObject {
        require(fields(v)==setOf("record","save","approve","blockers"));val r=OperationInspectionRecords.record(v.getJSONObject("record"));blockers(v.getJSONArray("blockers"))
        for((field,op) in listOf("save" to SAVE,"approve" to APPROVE)) {require(v.has(field));if(!v.isNull(field)) {val a=authority(v.getJSONObject(field),op);val t=a.getJSONObject("target");require(r.getString("status") in setOf("draft","in_progress") && r.getLong("version")<=MAX_VERSION && t.getString("inspectionId")==r.getString("id") && t.getLong("version")==r.getLong("version"))}}
        return copy(v)
    }
    fun review(v:JSONObject):JSONObject {
        scope(v);val op=v.getString("operation");require(op in operations)
        if(op!=CREATE)return source(v)
        require(fields(v)==setOf("organizationId","projectId","actorId","fieldPolicy","operation","base","fragments"));val b=base(v.getJSONObject("base"));val f=v.getJSONObject("fragments");require(fields(f)==kinds.toSet())
        for(k in kinds)if(!f.isNull(k))require(fragment(k,f.getJSONObject(k)).getString("baseContext")==b.getString("context"))
        require(OperationPlanSnapshots.compactBytes(v)<=MAX_RETAINED_BYTES);return copy(v)
    }
    fun source(v:JSONObject):JSONObject {
        scope(v);val op=v.getString("operation");require(op in operations);val t=target(op,v.getJSONObject("target"));val common=setOf("organizationId","projectId","actorId","fieldPolicy","operation","target")
        if(op==CREATE) {
            require(fields(v)==common+setOf("base","fragments"));val r=copy(v);r.remove("target");review(r);val b=v.getJSONObject("base");val f=v.getJSONObject("fragments")
            require(b.getBoolean("canCreate") && t.getString("context")==b.getString("context") && !f.isNull("template") && !f.isNull("inspector"))
            for(k in kinds)require(exact(f.optJSONObject(k)?.getJSONObject("proof"),t.getJSONObject("selection").optJSONObject(k)))
            f.optJSONObject("predecessor")?.let {require(it.getJSONObject("body").getString("templateId")==f.getJSONObject("template").getJSONObject("proof").getString("id"))}
        } else {
            require(fields(v)==common+setOf("record","documentCommitment"));val r=OperationInspectionRecords.record(v.getJSONObject("record"))
            require(r.getString("organization_id")==v.getString("organizationId") && r.getString("project_id")==v.getString("projectId") && r.getString("id")==t.getString("inspectionId") && r.getLong("version")==t.getLong("version") && r.getLong("version")<=MAX_VERSION && r.getString("status") in setOf("draft","in_progress"))
            if(op==APPROVE)commitment(v.getJSONObject("documentCommitment")) else require(v.isNull("documentCommitment"))
        }
        require(OperationPlanSnapshots.compactBytes(v)<=MAX_RETAINED_BYTES);return copy(v)
    }
    fun compose(id:Identity,review:JSONObject?,values:JSONObject):JSONObject?=runCatching {
        val r=review(requireNotNull(review));require(r.getString("operation")==id.operation && r.getString("projectId")==id.projectId)
        if(id.operation!=CREATE) {selected(id,r.getJSONObject("target"));return@runCatching source(r)}
        OperationInspectionCommands.validateValues(id.operation,values)
        require(values.getString("project_id").lowercase()==id.projectId)
        val f=r.getJSONObject("fragments");val selection=JSONObject()
        for(k in kinds) {val raw=values.getString(rawReferences.getValue(k));val part=f.optJSONObject(k);if(raw.isEmpty())require(k !in setOf("template","inspector") && part==null) else require(rawUuid(raw) && part?.getJSONObject("proof")?.getString("id")==raw.lowercase());selection.put(k,part?.getJSONObject("proof")?:JSONObject.NULL)}
        val target=JSONObject().put("inspectionId",JSONObject.NULL).put("version",0).put("context",r.getJSONObject("base").getString("context")).put("selection",selection)
        source(r.put("target",target))
    }.getOrNull()
    fun projection(value:JSONObject)=source(value)
    fun access(v:JSONObject):Boolean=runCatching {require(fields(v)==setOf("schemaVersion","complete","view","submit") && v.opt("schemaVersion")==1 && listOf("complete","view","submit").all {v.opt(it) is Boolean});require(!v.getBoolean("submit") || v.getBoolean("complete") && v.getBoolean("view"));true}.getOrDefault(false)
    fun reason(v:Any?)=v===JSONObject.NULL || v is String && v.length in 1..1000
    fun context(v:JSONObject):JSONObject {
        require(fields(v)==setOf("organizationId","projectId","actorId","access","fieldPolicy","creation","records","choices","reason"));scope(v);val a=v.getJSONObject("access");require(access(a) && reason(v.opt("reason")))
        val all=rows(v.getJSONArray("records")).map(::entry);require(all.size<=500 && all.map {it.getJSONObject("record").getString("id")}.distinct().size==all.size)
        val c=choices(v.getJSONObject("choices"));require(v.has("creation"));val b=v.optJSONObject("creation")?.let(::base)
        if(!a.getBoolean("complete") || !a.getBoolean("view"))require(!a.getBoolean("submit") && b==null && all.isEmpty() && categories.all(c::isNull) && !v.isNull("reason")) else {
            require(b!=null)
            for(e in all) {val r=e.getJSONObject("record");require(r.getString("organization_id")==v.getString("organizationId") && r.getString("project_id")==v.getString("projectId"))}
            for(category in categories)c.optJSONArray(category)?.let {for(f in rows(it))require(f.getString("baseContext")==b.getString("context"))}
            for(p in rows(c.optJSONArray("predecessors")?:JSONArray())) {val proof=p.getJSONObject("proof");val body=p.getJSONObject("body");val r=all.single {it.getJSONObject("record").getString("id")==proof.getString("id")}.getJSONObject("record");require(r.getLong("version")==proof.getLong("version") && r.getString("status")==body.getString("status") && r.getString("number")==body.getString("number") && r.getString("template_id")==body.getString("templateId") && r.getBoolean("is_final")==body.getBoolean("isFinal") && r.getBoolean("mandatory")==body.getBoolean("mandatory") && exact(r.getJSONObject("template_snapshot"),body.getJSONObject("templateSnapshot")) && all.none {it.getJSONObject("record").optString("predecessor_id")==r.getString("id")})}
            val create=b.getBoolean("canCreate") && (c.optJSONArray("templates")?.length()?:0)>0 && (c.optJSONArray("inspectors")?.length()?:0)>0
            require(a.getBoolean("submit")== (create || all.any {!it.isNull("save") || !it.isNull("approve")}))
        }
        require(OperationPlanSnapshots.compactBytes(v)<=MAX_CONTEXT_BYTES);return copy(v)
    }
    fun seed(id:Identity,record:JSONObject?):JSONObject? {
        if(id.operation==CREATE)return JSONObject().also {v->for(k in OperationInspectionCommands.fields(CREATE))v.put(k,if(k=="project_id")id.projectId else "")}
        if(record==null)return null
        return JSONObject().put("results",JSONArray(rows(record.getJSONArray("checklist")).map {JSONObject().put("key",it.getString("key")).put("result",it.getString("result")).put("note",it.getString("note"))})).put("notes",record.getString("notes")).also {if(id.operation==APPROVE)it.put("status","")}
    }
    data class Grant(val identity:Identity,val complete:Boolean,val submit:Boolean,val reviewRaw:String?,val choicesRaw:String,val seedRaw:String?) {
        val operation get()=identity.operation
        fun review()=reviewRaw?.let(::JSONObject);fun choices()=JSONObject(choicesRaw);fun seed()=seedRaw?.let(::JSONObject)
        fun source(values:JSONObject)=compose(identity,review(),values)
        fun target(values:JSONObject)=source(values)?.let {selected(identity,it.getJSONObject("target"))}
        val writable get()=complete && submit && review()!=null
        fun accepts(values:JSONObject)=runCatching {require(writable);val s=requireNotNull(source(values));OperationInspectionCommands.validateSubmission(selected(identity,s.getJSONObject("target")),values,s);true}.getOrDefault(false)
    }
    fun readable(header:JSONObject,owner:String,project:String,now:Long):Boolean=runCatching {require(owner(owner) && uuid(project));val a=header.getJSONObject("operationInspectionAccess");val duration=header.optLong("leaseMs",OfflineGrant.DAY);access(a) && a.getBoolean("view") && header.optString("module")==module(project) && header.optString("mobileScope")==owner && header.optString("operationInspectionOrganizationId")==owner.substringAfter(':') && header.optString("operationInspectionActorId")==owner.substringBefore(':') && header.optString("operationInspectionProjectId")==project && generation(header.optString("version")) && duration<=OfflineGrant.DAY && OfflineGrant.valid(header.optLong("verified"),duration,now)}.getOrDefault(false)
    fun authorityKeys(owner:String,menu:String,project:String):Set<String> {require(owner(owner) && generation(menu));return setOf("editor:$owner:$menu:quotation-options:module:${module(project)}")}
    data class ReadSnapshot(val expected:Map<String,String>,val header:JSONObject,val session:String)
    fun readProject(c:Context,owner:String,menu:String,project:String):ReadSnapshot {require(ModuleRuntime.enabled(c) && EditorRecovery.current(c,owner,menu));val session=LocalWork.session(c);val key=authorityKeys(owner,menu,project).single();val snapshot=LocalWork.moduleSnapshot(c,key);require(readable(snapshot.value,owner,project,System.currentTimeMillis()) && EditorRecovery.current(c,owner,menu) && LocalWork.session(c)==session);return ReadSnapshot(mapOf(key to snapshot.stamp),snapshot.value,session)}
    data class Snapshot(val grant:Grant,val expected:Map<String,String>,val session:String)
    fun read(c:Context,owner:String,menu:String,project:String,sourceId:String,values:JSONObject?=null):Snapshot {val id=locator(project,sourceId);val a=readProject(c,owner,menu,project);val key=authorityKeys(owner,menu,project).single();val snapshot=LocalWork.operationInspection(c,key,sourceId,values);require(snapshot.stamp==a.expected.getValue(key) && EditorRecovery.current(c,owner,menu) && LocalWork.session(c)==a.session);return Snapshot(OperationInspectionIndex.grant(snapshot.value,owner,id,System.currentTimeMillis()),a.expected,a.session)}
    fun route(page:Uri,id:Identity,action:String):Boolean {
        if(action in setOf("read","history","checkReceipt"))return page.encodedPath=="/dashboard" || page.encodedPath?.startsWith("/dashboard/")==true
        OperationInspectionWorkspaces.route(page)?.let {return it.identity()==id || it.projectId==null && it.mode==RECORD && id.mode==RECORD && it.recordId==id.recordId && it.operation==id.operation}
        if(page.encodedFragment!=null || ModuleRuntime.module(page,true)!="project_inspections")return false
        val selected=page.pathSegments.getOrNull(3);if(selected!=null)return id.mode==RECORD && selected==id.recordId
        return page.getQueryParameter("project").let {it==null || it==id.projectId}
    }
}
