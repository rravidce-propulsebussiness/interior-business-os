package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import java.util.Locale
import org.json.JSONArray
import org.json.JSONObject

/** Independent QC decisions and evidence are granted by the complete scoped
 * projection. A role name, local checkbox or photo filename is never a grant. */
internal object ProjectStageQcSources {
    const val MAX_VERSION=2147483647L
    const val MAX_WRITE_VERSION=2147483640L
    const val MAX_SOURCES=2000
    const val MAX_PHOTOS=1500
    const val MAX_PHOTO_BYTES=8*1024*1024
    val decisions=listOf("passed","failed")
    val mimes=setOf("image/jpeg","image/png","image/webp")
    private val hash=Regex("[a-f0-9]{64}")
    private fun fields(value:JSONObject)=value.keys().asSequence().toSet()
    fun uuid(value:String)=NativeCallUiPolicy.validConnection(value) && value==value.lowercase(Locale.ROOT)
    fun version(value:Any?,max:Long=MAX_VERSION)=(value is Int || value is Long) && (value as Number).toLong() in 0..max
    fun index(value:Any?)=version(value,999)
    fun unicode(value:String)='\u0000' !in value && Charsets.UTF_8.newEncoder().canEncode(value)
    private fun text(value:Any?,min:Int,max:Int):Boolean=value is String && value.length<=max*2 && unicode(value) && value.codePointCount(0,value.length) in min..max
    private fun title(value:Any?,max:Int):Boolean=value is String && value.length<=2000 && unicode(value) && value.trim(' ').let {it.codePointCount(0,it.length) in 3..max}
    fun context(value:String)=ProjectStageLifecycleSources.context(value)
    fun uploadFilename(value:String)=SiteUpload.sanitizeFilename(value)
    data class Target(val projectId:String,val stageId:String,val stageTitle:String,val index:Int,val title:String,val fieldCheckId:String,val fieldStatus:String,
                      val fieldActor:String?,val context:String,val version:Long,val status:String) {
        val id get()="$stageId:$index"
        fun publicJson()=JSONObject().put("stageId",stageId).put("stageTitle",stageTitle).put("index",index).put("title",title).put("fieldCheckId",fieldCheckId)
            .put("fieldStatus",fieldStatus).put("fieldActor",fieldActor?:JSONObject.NULL).put("context",context).put("version",version).put("status",status)
        fun json()=publicJson().put("projectId",projectId)
    }
    fun target(value:JSONObject):Target {
        require(fields(value)==setOf("projectId","stageId","stageTitle","index","title","fieldCheckId","fieldStatus","fieldActor","context","version","status") &&
            uuid(value.optString("projectId")) && uuid(value.optString("stageId")) && title(value.opt("stageTitle"),180) && index(value.opt("index")) &&
            title(value.opt("title"),200) && uuid(value.optString("fieldCheckId")) && value.optString("fieldStatus") in setOf("pending","passed","failed","recheck") &&
            (value.isNull("fieldActor") || uuid(value.optString("fieldActor"))) && context(value.optString("context")) && version(value.opt("version")) && value.optString("status") in setOf("in_progress","ready_for_qc"))
        return Target(value.getString("projectId"),value.getString("stageId"),value.getString("stageTitle"),value.getInt("index"),value.getString("title"),value.getString("fieldCheckId"),
            value.getString("fieldStatus"),if(value.isNull("fieldActor"))null else value.getString("fieldActor"),value.getString("context"),value.getLong("version"),value.getString("status"))
    }
    fun selected(project:String,value:JSONObject):Target {
        require(!value.has("projectId"))
        val raw=JSONObject();value.keys().asSequence().forEach {raw.put(it,value.get(it))}
        return target(raw.put("projectId",project))
    }
    fun metadata(value:JSONObject):JSONObject {
        val targetKeys=setOf("stageId","stageTitle","index","title","fieldCheckId","fieldStatus","fieldActor","context","version","status")
        require(fields(value)==targetKeys+"decisions" || fields(value)==targetKeys+setOf("decisions","blockers"))
        val raw=JSONObject();targetKeys.forEach {raw.put(it,value.get(it))}
        val target=selected("00000000-0000-4000-8000-000000000000",raw)
        val allowed=value.getJSONArray("decisions");require(allowed.length()<=2);val entries=(0 until allowed.length()).map {allowed.getString(it)}
        require(entries.distinct().size==entries.size && entries.all {it in decisions} && ("passed" !in entries || target.fieldStatus=="passed") &&
            (target.version<=MAX_WRITE_VERSION || entries.isEmpty()))
        if(value.has("blockers")) {
            val blockers=value.getJSONArray("blockers");require(blockers.length()<=20)
            for(i in 0 until blockers.length())require(text(blockers.opt(i),1,1000))
        }
        return raw.put("decisions",JSONArray(decisions.filter {it in entries}))
    }
    fun inventory(rows:JSONArray):JSONArray {
        require(rows.length()<=MAX_SOURCES);val seen=mutableSetOf<String>();val out=JSONArray()
        for(i in 0 until rows.length()) {
            val row=metadata(rows.getJSONObject(i));require(seen.add(row.getString("stageId")+":"+row.getInt("index")));out.put(row)
        }
        return out
    }
    data class Photo(val mediaId:String,val generation:String,val version:Long,val filename:String,val mime:String,val byteSize:Int,val sha256:String) {
        fun json()=JSONObject().put("mediaId",mediaId).put("generation",generation).put("version",version).put("filename",filename).put("mime",mime).put("byteSize",byteSize).put("sha256",sha256)
    }
    private fun evidenceMetadata(value:JSONObject) {
        require(text(value.opt("filename"),1,180) && !value.getString("filename").any {it=='/' || it=='\\' || it.code in 0..31 || it.code==127} &&
            value.optString("mime") in mimes && version(value.opt("byteSize"),MAX_PHOTO_BYTES.toLong()) && value.getInt("byteSize")>0 && hash.matches(value.optString("sha256")))
    }
    fun photo(value:JSONObject):Photo {
        require(fields(value)==setOf("mediaId","generation","version","filename","mime","byteSize","sha256") && uuid(value.optString("mediaId")) &&
            uuid(value.optString("generation")) && version(value.opt("version"),2147483646L));evidenceMetadata(value)
        return Photo(value.getString("mediaId"),value.getString("generation"),value.getLong("version"),value.getString("filename"),value.getString("mime"),value.getInt("byteSize"),value.getString("sha256"))
    }
    fun photos(rows:JSONArray):List<Photo> {
        require(rows.length()<=MAX_PHOTOS);val values=(0 until rows.length()).map {photo(rows.getJSONObject(it))}
        require(values.map {it.mediaId}.distinct().size==values.size);return values
    }
    fun photoInventory(rows:JSONArray)=JSONArray(photos(rows).map {it.json()})
    fun evidence(value:JSONObject):JSONObject {
        val kind=value.getString("kind")
        if(kind=="existing") {
            val raw=JSONObject();value.keys().asSequence().filter {it!="kind"}.forEach {raw.put(it,value.get(it))};photo(raw)
        } else {
            require(kind=="upload" && fields(value)==setOf("kind","filename","mime","byteSize","sha256"));evidenceMetadata(value)
            val name=value.getString("filename");require(name.length in 1..150 && name.matches(Regex("[A-Za-z0-9_. -]+")) && uploadFilename(name)==name)
        }
        return JSONObject(value.toString())
    }
    data class Grant(val target:Target?,val submit:Boolean,val upload:Boolean,val decisions:Set<String>,val photos:List<Photo>) {
        val writable get()=submit && target!=null && target.version<=MAX_WRITE_VERSION && decisions.isNotEmpty()
        fun currentPhoto(value:JSONObject):Boolean=runCatching {
            evidence(value)
            if(value.getString("kind")=="upload")upload else {
                val raw=JSONObject(value.toString());raw.remove("kind");photos.any {it==photo(raw)}
            }
        }.getOrDefault(false)
    }
    fun grant(header:JSONObject,owner:String,project:String,stage:String,index:Int,now:Long,member:Boolean):Grant?=runCatching {
        require(uuid(stage) && index in 0..999 && ProjectScheduleSources.readable(header,owner,project,now,member))
        val access=header.getJSONObject("projectAccess");val capability=access.getJSONObject("stageQc")
        require(access.optString("projectId")==project && access.optString("organizationId")==owner.substringAfter(':') &&
            fields(capability)==setOf("schemaVersion","complete","submit","upload") && capability.opt("schemaVersion")==1 && capability.opt("complete")==true &&
            capability.opt("submit") is Boolean && capability.opt("upload") is Boolean)
        val entries=inventory(header.getJSONArray("stageQcMembers"));val rows=(0 until entries.length()).map {entries.getJSONObject(it)}
        val source=rows.singleOrNull {it.getString("stageId")==stage && it.getInt("index")==index}
        val photos=photos(header.getJSONArray("stageQcPhotos"))
        val allowed=source?.getJSONArray("decisions")?.let {list->(0 until list.length()).map {list.getString(it)}.toSet()}?:emptySet()
        val target=source?.let {selected(project,JSONObject(it.toString()).apply {remove("decisions")})}
        Grant(target,capability.getBoolean("submit"),capability.getBoolean("upload"),allowed,photos)
    }.getOrNull()
    fun seed()=JSONObject().put("decision","").put("notes","").put("onsite",false).put("photo",JSONObject.NULL)
    data class Snapshot(val grant:Grant,val expected:Map<String,String>)
    fun read(c:Context,owner:String,menu:String,project:String,stage:String,index:Int):Snapshot {
        require(uuid(stage) && index in 0..999);val access=ProjectScheduleSources.readProject(c,owner,menu,project)
        return Snapshot(grant(access.header,owner,project,stage,index,System.currentTimeMillis(),true)?:Grant(null,false,false,emptySet(),emptyList()),access.expected)
    }
    fun route(page:Uri,project:String,action:String):Boolean {
        if(!uuid(project) || action !in setOf("read","save","submit","start","startFresh","history","checkReceipt"))return false
        if(action in setOf("read","save","history","checkReceipt"))return page.encodedPath=="/dashboard" || page.encodedPath?.startsWith("/dashboard/")==true
        return ProjectWorkspaces.module(page)==ProjectWorkspaces.PREFIX+project
    }
}
