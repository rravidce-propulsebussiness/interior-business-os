package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDate

/** Exact canonical stage items, independent of UI roles and empty/error fallbacks. */
internal object ProjectScheduleSources {
    const val MAX_VERSION=2147483647L
    val kinds=setOf("work","check","test","qc","material")
    private val hash=Regex("[0-9a-f]{64}")
    private val date=Regex("[0-9]{4}-[0-9]{2}-[0-9]{2}")
    fun version(value:Any?):Boolean=(value is Int || value is Long) && (value as Number).toLong() in 0..MAX_VERSION
    fun date(value:String):Boolean=date.matches(value) && runCatching {LocalDate.parse(value).year>0}.getOrDefault(false)
    data class Target(val projectId:String,val stageId:String,val kind:String,val index:Int,val title:String,val version:Long) {
        val id get()="$stageId:$kind:$index"
        fun json()=JSONObject().put("projectId",projectId).put("stageId",stageId).put("kind",kind).put("index",index).put("title",title).put("version",version)
    }
    fun target(value:JSONObject):Target {
        require(NativeCallUiPolicy.validConnection(value.optString("projectId")))
        val row=metadata(value)
        return Target(value.getString("projectId"),row.getString("stageId"),row.getString("kind"),row.getInt("index"),row.getString("title"),row.getLong("version"))
    }
    fun metadata(value:JSONObject):JSONObject {
        val stage=value.optString("stageId");val kind=value.optString("kind");val index=value.opt("index");val title=value.opt("title")
        require(NativeCallUiPolicy.validConnection(stage) && stage==stage.lowercase() && kind in kinds &&
            index is Int && index in 0..49 && title is String && title.length in 2..180 && title==title.trim() && version(value.opt("version")))
        val id="$stage:$kind:$index"
        require(!value.has("id") || value.optString("id")==id)
        return JSONObject().put("id",id).put("stageId",stage).put("kind",kind).put("index",index).put("title",title).put("version",value.getLong("version"))
    }
    fun index(value:JSONObject):JSONObject {
        val result=metadata(value)
        require(value.getString("id")==result.getString("id") && value.opt("note") is String && value.getString("note").length<=500)
        if(value.getLong("version")==0L)require(value.has("plannedStart") && value.isNull("plannedStart") && value.has("plannedFinish") && value.isNull("plannedFinish") && value.getString("note").isEmpty())
        else require(value.opt("plannedStart") is String && value.opt("plannedFinish") is String && date(value.getString("plannedStart")) &&
            date(value.getString("plannedFinish")) && value.getString("plannedFinish")>=value.getString("plannedStart"))
        return result
    }
    fun inventory(rows:JSONArray,indexed:Boolean=false):JSONArray {
        require(rows.length()<=11999)
        val result=JSONArray();val seen=mutableSetOf<String>()
        for(i in 0 until rows.length()) {
            val entry=if(indexed)metadata(rows.getJSONObject(i)) else index(rows.getJSONObject(i))
            require(rows.getJSONObject(i).getString("id")==entry.getString("id"))
            require(seen.add(entry.getString("id")));result.put(entry)
        }
        return result
    }
    data class Grant(val target:Target,val submit:Boolean) {
        val writable get()=submit && target.version<MAX_VERSION
    }
    fun readable(header:JSONObject,owner:String,projectId:String,now:Long,member:Boolean):Boolean=runCatching {
        require(member && owner.length==73 && NativeCallUiPolicy.validConnection(owner.substringBefore(':')) &&
            NativeCallUiPolicy.validConnection(owner.substringAfter(':')) && NativeCallUiPolicy.validConnection(projectId))
        val duration=header.optLong("leaseMs",OfflineGrant.DAY)
        header.optString("module")==ProjectWorkspaces.PREFIX+projectId && header.optString("mobileScope")==owner &&
            hash.matches(header.optString("version")) && duration<=OfflineGrant.DAY &&
            OfflineGrant.valid(header.optLong("verified"),duration,now) &&
            ProjectWorkspaces.permits(header,Uri.parse("/dashboard/projects/$projectId"),owner)
    }.getOrDefault(false)
    fun projectMember(header:JSONObject,owner:String,projectId:String,now:Long):Boolean=runCatching {
        val duration=header.optLong("leaseMs",OfflineGrant.DAY);val ids=header.getJSONArray("directoryIds")
        require(ids.length()<=250)
        val members=(0 until ids.length()).map {ids.getString(it)}
        header.optString("module")=="projects" && header.optString("mobileScope")==owner && hash.matches(header.optString("version")) &&
            duration<=OfflineGrant.duration("projects",Long.MAX_VALUE) && OfflineGrant.valid(header.optLong("verified"),duration,now) &&
            members.distinct().size==members.size && members.all(NativeCallUiPolicy::validConnection) && projectId in members
    }.getOrDefault(false)
    data class ReadSnapshot(val expected:Map<String,String>,val header:JSONObject)
    fun readProject(c:Context,owner:String,menu:String,projectId:String):ReadSnapshot {
        require(EditorRecovery.current(c,owner,menu))
        val base="editor:$owner:$menu:quotation-options";val directoryKey="$base:module:projects"
        val moduleKey="$base:module:${ProjectWorkspaces.PREFIX}$projectId"
        val directory=LocalWork.moduleSnapshot(c,directoryKey);val module=LocalWork.moduleSnapshot(c,moduleKey)
        val now=System.currentTimeMillis()
        require(readable(module.value,owner,projectId,now,projectMember(directory.value,owner,projectId,now)) && EditorRecovery.current(c,owner,menu)) {
            "Current project read access is needed to check the saved receipt. Original dates and notes remain on this phone."
        }
        return ReadSnapshot(mapOf(directoryKey to directory.stamp,moduleKey to module.stamp),module.value)
    }
    fun grant(header:JSONObject,owner:String,projectId:String,sourceId:String,now:Long,member:Boolean):Grant?=runCatching {
        require(member && owner.length==73 && NativeCallUiPolicy.validConnection(owner.substringBefore(':')) && NativeCallUiPolicy.validConnection(owner.substringAfter(':')))
        val module=ProjectWorkspaces.PREFIX+projectId
        val duration=header.optLong("leaseMs",OfflineGrant.DAY)
        require(header.optString("module")==module && header.optString("mobileScope")==owner && hash.matches(header.optString("version")) &&
            duration<=OfflineGrant.DAY && OfflineGrant.valid(header.optLong("verified"),duration,now))
        val access=header.getJSONObject("projectAccess")
        val capability=access.getJSONObject("schedule")
        require(access.getString("projectId")==projectId && access.getString("organizationId")==owner.substringAfter(':') &&
            capability.opt("schemaVersion")==1 && capability.opt("complete")==true && capability.opt("submit") is Boolean)
        val entries=header.getJSONArray("scheduleMembers")
        val source=(0 until entries.length()).map {entries.getJSONObject(it)}.single {it.optString("id")==sourceId}
        val target=target(JSONObject(source.toString()).put("projectId",projectId))
        Grant(target,capability.getBoolean("submit"))
    }.getOrNull()
    fun seed(projection:JSONObject,access:Grant):JSONObject {
        require(access.target.version in 1 until MAX_VERSION)
        val source=projection.getJSONObject("scheduleSource")
        require(EditorRecovery.fingerprint(index(source))==EditorRecovery.fingerprint(metadata(access.target.json())))
        return JSONObject().put("form",JSONObject().put("planned_start",source.getString("plannedStart"))
            .put("planned_finish",source.getString("plannedFinish")).put("note",source.getString("note")))
    }
    data class Snapshot(val grant:Grant,val value:JSONObject,val stamp:String,val key:String)
    fun read(c:Context,owner:String,menu:String,projectId:String,sourceId:String,body:Boolean=false):Snapshot {
        require(EditorRecovery.current(c,owner,menu) && NativeCallUiPolicy.validConnection(projectId))
        val base="editor:$owner:$menu:quotation-options";val key="$base:module:${ProjectWorkspaces.PREFIX}$projectId"
        val snapshot=LocalWork.projectSchedule(c,key,sourceId,body)
        val current=requireNotNull(grant(snapshot.value,owner,projectId,sourceId,System.currentTimeMillis(),ProjectWorkspaces.member(c,base,owner,projectId))) {
            "Current project planning sources are needed. Earlier dates and notes remain saved on this phone."
        }
        require(EditorRecovery.current(c,owner,menu))
        return Snapshot(current,snapshot.value,snapshot.stamp,key)
    }
    fun route(page:Uri,projectId:String,action:String):Boolean {
        if(!NativeCallUiPolicy.validConnection(projectId) || action !in setOf("read","save","submit","start","startFresh","history"))return false
        // Only an already pinned raw save may finish after same-document navigation.
        if(action=="save")return page.encodedPath=="/dashboard" || page.encodedPath?.startsWith("/dashboard/")==true
        return ProjectWorkspaces.module(page)==ProjectWorkspaces.PREFIX+projectId
    }
}
