package com.propulse.businessos.hybrid

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/** Old generic record inputs remain stored evidence only. No local
 * draft identity, current target or typed receipt is inferred from them. */
internal object OperationSnagLegacyOriginals {
    private val states=setOf("draft","pending","sending","review","done")
    private fun rows(queue:JSONObject):List<JSONObject> {
        require(!queue.has("rows") || queue.optJSONArray("rows")!=null);val rows=queue.optJSONArray("rows")?:JSONArray();require(rows.length()<=250)
        return (0 until rows.length()).map {rows.getJSONObject(it)}.also {require(it.map {row->row.getString("key")}.distinct().size==it.size)}
    }
    fun action(row:JSONObject)=row.getJSONObject("input").getJSONObject("values").getString("action")
    fun hint(row:JSONObject):String? {
        val input=row.getJSONObject("input");val form=input.getJSONObject("values").getJSONObject("input")
        val explicit=if(input.has("projectId"))input.getString("projectId").also {require(OperationSnagSources.uuid(it))} else null
        val nested=if(form.has("project_id"))form.getString("project_id").also {require(OperationSnagSources.rawUuid(it))}.lowercase() else null
        require(explicit==null || nested==null || explicit==nested);return explicit?:nested
    }
    fun project(row:JSONObject)=requireNotNull(hint(row))
    fun recordInput(action:String,form:JSONObject):Boolean=runCatching {
        require(action in OperationSnagSources.operations && action!=OperationSnagSources.CREATE)
        val fields=OperationSnagSources.fields(form);require(fields.all {it in OperationSnagCommands.fields(action)+setOf("id","version","project_id")})
        require(JsonUtf8.bytes(form).size<=640000)
        for(field in fields)if(field=="version")require(OperationSnagSources.version(form.opt(field)) && form.getLong(field)>0) else require(form.isNull(field) || form.opt(field) is String && form.getString(field).length<=60000)
        require(OperationSnagSources.rawUuid(form.getString("id")) && OperationSnagSources.version(form.opt("version")) && form.getLong("version")>0)
        if(form.has("project_id"))require(form.opt("project_id") is String && OperationSnagSources.rawUuid(form.getString("project_id")))
        true
    }.getOrDefault(false)
    fun proven(row:JSONObject):Boolean=runCatching {
        require(row.optString("kind")=="record" && OperationSnagCommands.legacy(row) && OperationSnagSources.uuid(row.optString("key")) && row.optString("state") in states && !row.has("recovery") && !row.has("file"))
        val input=row.getJSONObject("input");require(OperationSnagSources.fields(input) in setOf(setOf("section","values"),setOf("section","projectId","values")))
        require(input.optString("section")=="operations")
        val values=input.getJSONObject("values");require(OperationSnagSources.fields(values)==setOf("action","input") && recordInput(action(row),values.getJSONObject("input")))
        hint(row)
        if(row.has("remote"))require(OperationSnagSources.uuid(row.getString("remote")))
        if(row.has("receipt"))require(row.optJSONObject("receipt")!=null)
        if(row.has("acknowledgedVersion"))require((row.opt("acknowledgedVersion") is Int || row.opt("acknowledgedVersion") is Long) && row.getLong("acknowledgedVersion") in 0..9007199254740991L)
        true
    }.getOrDefault(false)
    fun references(menu:String,queue:JSONObject)=rows(queue).filter(::proven).mapNotNull {row->hint(row)?.let {ProtectedOriginals.LegacySnag(menu,it,row.getString("key"))}}
    fun matches(row:JSONObject,header:JSONObject,project:String):Boolean=runCatching {
        require(proven(row) && header.optString("operationSnagProjectId")==project);val hint=hint(row);require(hint==null || hint==project)
        val input=row.getJSONObject("input").getJSONObject("values").getJSONObject("input");val id=input.getString("id").lowercase();val index=OperationSnagIndex.validate(header.getJSONObject("operationSnagIndex"));require(index.getJSONObject("access").getBoolean("complete"));OperationSnagSources.rows(index.getJSONArray("records")).count {it.getString("id")==id}==1
    }.getOrDefault(false)
    /** A route hint or a local raw identity cannot prove a canonical record's
     * project. Only an authenticated current index or a retained full row can. */
    data class RetainedScope(val projects:Set<String>,val expected:Map<String,String>)
    fun retainedScope(owner:String,menu:String,recordId:String,load:(String)->ProtectedOriginals.Observation):RetainedScope {
        require(OperationSnagSources.owner(owner) && OperationSnagSources.generation(menu) && OperationSnagSources.uuid(recordId))
        val projects=mutableSetOf<String>()
        val expected=linkedMapOf<String,String>()
        fun observe(key:String):JSONObject {val value=load(key);require(expected[key]==null || expected[key]==value.stamp);expected[key]=value.stamp;return value.value}
        val menus=(ProtectedOriginals.menus(owner,observe("editor:$owner:menu-history"))+menu).distinct();require(menus.size<=64)
        for(sourceMenu in menus) {
            val queue=observe(EditorRecovery.store(owner,sourceMenu));val index=OperationSnagDrafts.sourceIndex(queue)
            for(key in index.keys().asSequence()) {
                val entry=index.getJSONObject(key);val id=OperationSnagSources.locator(entry.getString("projectId"),entry.getString("sourceKey"))
                if(id.mode!=OperationSnagSources.RECORD || id.recordId!=recordId)continue
                val storage=OperationSnagDrafts.key(owner,sourceMenu,id);val data=OperationSnagDrafts.document(owner,sourceMenu,id,observe(storage))
                var original=OperationSnagDrafts.originalSlot(data)
                if(original?.optJSONObject("review")?.optJSONObject("record")==null) {
                    val archives=data.optJSONObject("archives")?:continue;require(archives.length()<=128)
                    val archive=archives.keys().asSequence().filter {archives.getJSONObject(it).optLong("version",0)>0}.maxByOrNull {archives.getJSONObject(it).getLong("version")}?:continue
                    original=OperationSnagDrafts.archived(data,archive,archives.getJSONObject(archive),observe(OperationSnagDrafts.archiveKey(storage,archive)))
                }
                val review=original?.optJSONObject("review")?:continue;OperationSnagSources.review(review)
                val row=OperationSnagRecords.record(review.getJSONObject("record"))
                require(row.getString("id")==recordId && row.getString("project_id")==id.projectId && row.getString("organization_id")==owner.substringAfter(':') && review.getString("actorId")==owner.substringBefore(':'))
                projects.add(id.projectId)
            }
        }
        return RetainedScope(projects,expected)
    }
    fun retainedProof(owner:String,menu:String,project:String,recordId:String,load:(String)->ProtectedOriginals.Observation):Map<String,String>? {
        val retained=retainedScope(owner,menu,recordId,load);return retained.expected.takeIf {retained.projects==setOf(project)}
    }
    fun scopedProof(owner:String,row:JSONObject,header:JSONObject,project:String,retained:RetainedScope,now:Long):Map<String,String>? {
        require(OperationSnagSources.readable(header,owner,project,now) && proven(row))
        val hint=hint(row);if(hint!=null && hint!=project)return null
        require(retained.projects.isEmpty() || retained.projects==setOf(project)) {"Contradictory retained snag project evidence"}
        return retained.expected.takeIf {matches(row,header,project) || retained.projects==setOf(project)}
    }
    fun proof(c:Context,owner:String,activeMenu:String,row:JSONObject,header:JSONObject,project:String):Map<String,String>? {
        require(proven(row) && header.optString("operationSnagProjectId")==project)
        val record=row.getJSONObject("input").getJSONObject("values").getJSONObject("input").getString("id").lowercase()
        val retained=retainedScope(owner,activeMenu,record) {key->LocalWork.editorSnapshot(c,key).let {ProtectedOriginals.Observation(it.value,it.stamp)}}
        return scopedProof(owner,row,header,project,retained,System.currentTimeMillis())
    }
    fun references(c:Context,owner:String,activeMenu:String,menu:String,queue:JSONObject):List<ProtectedOriginals.LegacySnag> {
        val eligible=rows(queue).filter(::proven);if(eligible.isEmpty())return emptyList()
        val directory=LocalWork.header(c,"editor:$owner:$activeMenu:quotation-options:module:${OperationSnagWorkspaces.DIRECTORY}")
        val retained=OperationSnagWorkspaces.retainedProjects(owner,activeMenu,LocalWork.read(c,"editor:$owner:menu-history")) {LocalWork.editorSnapshot(c,it).value}
        val projects=(OperationSnagWorkspaces.directoryMembers(directory,owner,System.currentTimeMillis())+retained+eligible.mapNotNull(::hint)).distinct();require(projects.size<=1000)
        val headers=projects.mapNotNull {p->runCatching {p to OperationSnagSources.readProject(c,owner,activeMenu,p).header}.getOrNull()}
        return eligible.mapNotNull {row->headers.filter {(p,h)->runCatching {proof(c,owner,activeMenu,row,h,p)!=null}.getOrDefault(false)}.singleOrNull()?.first?.let {ProtectedOriginals.LegacySnag(menu,it,row.getString("key"))}}
    }
    fun row(ref:ProtectedOriginals.LegacySnag,queue:JSONObject)=rows(queue).single {it.getString("key")==ref.key}.also {require(proven(it))}
    fun inspect(ref:ProtectedOriginals.LegacySnag,queue:JSONObject):JSONObject {
        val row=row(ref,queue);require(hint(row)==null || hint(row)==ref.projectId)
        val evidence=if(listOf("remote","receipt","acknowledgedVersion").any(row::has))JSONObject().put("kind","stored_legacy_evidence").put("remoteId",row.opt("remote")?:JSONObject.NULL)
            .put("acknowledgedVersion",row.opt("acknowledgedVersion")?:JSONObject.NULL).put("receipt",row.optJSONObject("receipt")?.let {JSONObject(it.toString())}?:JSONObject.NULL) else JSONObject.NULL
        return JSONObject().put("status",row.getString("state")).put("target",JSONObject.NULL).put("values",JSONObject.NULL).put("submissionId",ref.key).put("receipt",JSONObject.NULL).put("attachments",JSONObject.NULL)
            .put("legacyInput",JSONObject(row.getJSONObject("input").toString())).put("legacyAcknowledgment",evidence).put("canCheckReceipt",false).put("canRestore",false).put("canRequeue",false).put("hasHistory",false)
    }
}
