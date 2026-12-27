package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

/** Work items, legacy activities and checks have separate source identities.
 * Only the complete server projection can authorize their canonical writer. */
internal object ProjectStageFieldSources {
    const val MAX_VERSION=2147483647L
    const val MAX_WRITE_VERSION=2147483600L
    const val MAX_SOURCES=2000
    const val MAX_PHOTOS=1500
    const val MAX_PHOTO_BYTES=8*1024*1024
    val kinds=listOf("work","activity","check")
    val actions=listOf("start","pause","resume","measure","complete","reopen","assign","skip","add_optional","done","failed")
    val mimes=ProjectStageQcSources.mimes
    val units=setOf("mm","cm","m","feet","inch","sqm","sqft","cum","cft","kg","tonnes","nos","bags","litres","deg","mpa","percent","hours")
    private val targetFields=setOf("stageId","stageTitle","kind","index","title","context","version","stageStatus","status","recordId","actorId","assigneeId","photo")
    private fun fields(value:JSONObject)=value.keys().asSequence().toSet()
    fun uuid(value:String)=ProjectStageQcSources.uuid(value)
    fun version(value:Any?,max:Long=MAX_VERSION)=ProjectStageQcSources.version(value,max)
    fun index(value:Any?,kind:String)=kind in kinds && version(value,if(kind=="work")1199 else 999)
    fun unicode(value:String)=ProjectStageQcSources.unicode(value)
    fun context(value:String)=ProjectStageQcSources.context(value)
    fun uploadFilename(value:String)=ProjectStageQcSources.uploadFilename(value)
    fun photo(value:JSONObject)=ProjectStageQcSources.photo(value)
    fun photos(value:JSONArray)=ProjectStageQcSources.photos(value)
    fun photoInventory(value:JSONArray)=ProjectStageQcSources.photoInventory(value)
    fun evidence(value:JSONObject)=ProjectStageQcSources.evidence(value)
    fun actionsForKind(kind:String):List<String> = when(kind) {
        "work" -> actions.take(9)
        "activity" -> listOf("done","reopen")
        "check" -> listOf("done","failed","reopen")
        else -> error("Unknown field writer")
    }
    private fun title(value:Any?,max:Int)=value is String && value.length<=2000 && unicode(value) && value.trim(' ').let {it.codePointCount(0,it.length) in 3..max}
    data class Target(val projectId:String,val stageId:String,val stageTitle:String,val kind:String,val index:Int,val title:String,val context:String,val version:Long,
                      val stageStatus:String,val status:String,val recordId:String?,val actorId:String?,val assigneeId:String?,val photo:ProjectStageQcSources.Photo?) {
        val id get()="$stageId:$kind:$index"
        fun publicJson()=JSONObject().put("stageId",stageId).put("stageTitle",stageTitle).put("kind",kind).put("index",index).put("title",title)
            .put("context",context).put("version",version).put("stageStatus",stageStatus).put("status",status)
            .put("recordId",recordId?:JSONObject.NULL).put("actorId",actorId?:JSONObject.NULL).put("assigneeId",assigneeId?:JSONObject.NULL).put("photo",photo?.json()?:JSONObject.NULL)
        fun json()=publicJson().put("projectId",projectId)
    }
    fun target(value:JSONObject):Target {
        require(fields(value)==targetFields+"projectId" && uuid(value.optString("projectId")) && uuid(value.optString("stageId")) && title(value.opt("stageTitle"),180) &&
            index(value.opt("index"),value.optString("kind")) && title(value.opt("title"),200) && context(value.optString("context")) && version(value.opt("version")) &&
            value.optString("stageStatus") in setOf("not_started","in_progress","on_hold","ready_for_qc","completed","certified") &&
            listOf("recordId","actorId","assigneeId").all {value.isNull(it) || uuid(value.optString(it))})
        val kind=value.getString("kind");val photo=if(value.isNull("photo"))null else photo(value.getJSONObject("photo"))
        if(kind=="check")require(value.getString("status") in setOf("pending","passed","failed","recheck") && value.isNull("assigneeId") &&
            (!value.isNull("recordId") || value.getString("status")=="pending" && value.isNull("actorId") && photo==null))
        else require(value.isNull("recordId") && value.getString("status") in setOf("pending","in_progress","on_hold","completed","skipped"))
        fun nullable(field:String)=if(value.isNull(field))null else value.getString(field)
        return Target(value.getString("projectId"),value.getString("stageId"),value.getString("stageTitle"),kind,value.getInt("index"),value.getString("title"),
            value.getString("context"),value.getLong("version"),value.getString("stageStatus"),value.getString("status"),nullable("recordId"),nullable("actorId"),nullable("assigneeId"),photo)
    }
    fun selected(project:String,value:JSONObject):Target {
        require(!value.has("projectId"));return target(JSONObject(value.toString()).put("projectId",project))
    }
    fun seed()=JSONObject().put("action","").put("note","").put("measurements",JSONArray()).put("userId","").put("crew","")
        .put("reason","").put("changeOrderId","").put("title","").put("photo",JSONObject.NULL)
    fun metadata(value:JSONObject):JSONObject {
        require(fields(value)==targetFields+setOf("actions","currentValues") || fields(value)==targetFields+setOf("actions","blockers","currentValues"))
        val raw=JSONObject();targetFields.forEach {raw.put(it,value.get(it))};val target=selected("00000000-0000-4000-8000-000000000000",raw)
        val allowed=value.getJSONArray("actions");require(allowed.length()<=9);val entries=(0 until allowed.length()).map {allowed.getString(it)}
        require(entries.distinct().size==entries.size && entries.all {it in actionsForKind(target.kind)} && (target.version<=MAX_WRITE_VERSION || entries.isEmpty()))
        if(value.has("blockers")) {
            val blockers=value.getJSONArray("blockers");require(blockers.length()<=30)
            for(i in 0 until blockers.length())require(blockers.opt(i) is String && blockers.getString(i).length<=1000)
        }
        val current=value.getJSONObject("currentValues");ProjectStageFieldCommands.validateValues(current);require(current.opt("action")=="" && current.isNull("photo"))
        return raw.put("actions",JSONArray(actions.filter {it in entries})).put("currentValues",JSONObject(current.toString()))
    }
    fun inventory(rows:JSONArray):JSONArray {
        require(rows.length()<=MAX_SOURCES);val seen=mutableSetOf<String>();val out=JSONArray()
        for(i in 0 until rows.length()) {
            val row=metadata(rows.getJSONObject(i));require(seen.add(row.getString("stageId")+":"+row.getString("kind")+":"+row.getInt("index")));out.put(row)
        }
        return out
    }
    data class Grant(val target:Target?,val submit:Boolean,val upload:Boolean,val actions:Set<String>,val photos:List<ProjectStageQcSources.Photo>,val rawSeed:String=ProjectStageFieldSources.seed().toString()) {
        val writable get()=submit && target!=null && target.version<=MAX_WRITE_VERSION && actions.isNotEmpty()
        fun seed()=JSONObject(rawSeed)
        fun currentPhoto(value:JSONObject):Boolean=runCatching {
            evidence(value)
            if(value.getString("kind")=="upload")upload else {
                val raw=JSONObject(value.toString());raw.remove("kind");photos.any {it==photo(raw)}
            }
        }.getOrDefault(false)
        fun currentEvidence(target:Target,values:JSONObject):Boolean {
            val action=values.getString("action")
            if(!ProjectStageFieldCommands.usesPhoto(target,action))return true
            val selected=values.optJSONObject("photo")
            if(selected!=null)return currentPhoto(selected)
            // Completing work may reuse its bound photograph. That original snapshot
            // must still be visible; a missing raw choice remains editable and is
            // rejected by command validation only when there is no bound photo.
            return target.kind!="work" || action!="complete" || target.photo==null || target.photo in photos
        }
    }
    fun grant(header:JSONObject,owner:String,project:String,stage:String,kind:String,index:Int,now:Long,member:Boolean):Grant?=runCatching {
        require(uuid(stage) && ProjectStageFieldSources.index(index,kind) && ProjectScheduleSources.readable(header,owner,project,now,member))
        val access=header.getJSONObject("projectAccess");val capability=access.getJSONObject("stageField")
        require(access.optString("projectId")==project && access.optString("organizationId")==owner.substringAfter(':') &&
            fields(capability)==setOf("schemaVersion","complete","submit","upload") && capability.opt("schemaVersion")==1 && capability.opt("complete")==true &&
            capability.opt("submit") is Boolean && capability.opt("upload") is Boolean && (!capability.getBoolean("upload") || capability.getBoolean("submit")))
        val entries=inventory(header.getJSONArray("stageFieldMembers"));val rows=(0 until entries.length()).map {entries.getJSONObject(it)}
        val source=rows.singleOrNull {it.getString("stageId")==stage && it.getString("kind")==kind && it.getInt("index")==index}
        val photos=photos(header.getJSONArray("stageFieldPhotos"))
        val allowed=source?.getJSONArray("actions")?.let {list->(0 until list.length()).map {list.getString(it)}.toSet()}?:emptySet()
        val target=source?.let {selected(project,JSONObject(it.toString()).apply {remove("actions");remove("currentValues")})}
        Grant(target,capability.getBoolean("submit"),capability.getBoolean("upload"),allowed,photos,source?.getJSONObject("currentValues")?.toString()?:seed().toString())
    }.getOrNull()
    data class Snapshot(val grant:Grant,val expected:Map<String,String>)
    fun read(c:Context,owner:String,menu:String,project:String,stage:String,kind:String,index:Int):Snapshot {
        require(uuid(stage) && ProjectStageFieldSources.index(index,kind));val access=ProjectScheduleSources.readProject(c,owner,menu,project)
        return Snapshot(grant(access.header,owner,project,stage,kind,index,System.currentTimeMillis(),true)?:Grant(null,false,false,emptySet(),emptyList()),access.expected)
    }
    fun route(page:Uri,project:String,action:String):Boolean {
        if(!uuid(project) || action !in setOf("read","save","submit","start","startFresh","history","checkReceipt"))return false
        if(action in setOf("read","save","history","checkReceipt"))return page.encodedPath=="/dashboard" || page.encodedPath?.startsWith("/dashboard/")==true
        return ProjectWorkspaces.module(page)==ProjectWorkspaces.PREFIX+project
    }
}
