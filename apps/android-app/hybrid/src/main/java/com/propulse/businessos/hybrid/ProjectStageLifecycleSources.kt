package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

/** Stage identity, agreement scope and revision come only from the server's
 * complete lifecycle projection. UI roles or dates never grant an action. */
internal object ProjectStageLifecycleSources {
    const val MAX_VERSION=2147483647L
    val actions=listOf("start","pause","resume","submit_for_qc","reopen","mark_complete")
    val statuses=setOf("not_started","in_progress","on_hold","ready_for_qc","completed","certified")
    private val contextPattern=Regex("[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}:[0-9a-f]{32}")
    fun context(value:String)=contextPattern.matches(value) && NativeCallUiPolicy.validConnection(value.substringBefore(':'))
    fun version(value:Any?):Boolean=(value is Int || value is Long) && (value as Number).toLong() in 0..MAX_VERSION
    data class Target(val projectId:String,val stageId:String,val title:String,val context:String,val version:Long,val status:String) {
        val id get()=stageId
        fun publicJson()=JSONObject().put("stageId",stageId).put("title",title).put("context",context).put("version",version).put("status",status)
        fun json()=publicJson().put("projectId",projectId)
    }
    private fun title(value:Any?):Boolean {
        if(value !is String || value.length>2000 || '\u0000' in value || !Charsets.UTF_8.newEncoder().canEncode(value))return false
        val text=value.trim(' ')
        return text.codePointCount(0,text.length) in 3..180
    }
    fun target(value:JSONObject):Target {
        require(value.keys().asSequence().toSet()==setOf("projectId","stageId","title","context","version","status"))
        val project=value.optString("projectId");val stage=value.optString("stageId")
        require(NativeCallUiPolicy.validConnection(project) && project==project.lowercase() &&
            NativeCallUiPolicy.validConnection(stage) && stage==stage.lowercase() && title(value.opt("title")) &&
            context(value.optString("context")) && version(value.opt("version")) && value.optString("status") in statuses)
        return Target(project,stage,value.getString("title"),value.getString("context"),value.getLong("version"),value.getString("status"))
    }
    fun selected(project:String,value:JSONObject):Target {
        require(value.keys().asSequence().toSet()==setOf("stageId","title","context","version","status"))
        return target(JSONObject(value.toString()).put("projectId",project))
    }
    fun metadata(value:JSONObject):JSONObject {
        val fields=setOf("stageId","title","context","version","status","actions")
        require(value.keys().asSequence().toSet()==fields || value.keys().asSequence().toSet()==fields+"blockers")
        val stage=value.optString("stageId")
        require(NativeCallUiPolicy.validConnection(stage) && stage==stage.lowercase() && title(value.opt("title")) &&
            context(value.optString("context")) && version(value.opt("version")) && value.optString("status") in statuses)
        val allowed=value.getJSONArray("actions");require(allowed.length()<=actions.size)
        val list=(0 until allowed.length()).map {allowed.getString(it)}
        require(list.distinct().size==list.size && list.all {it in actions})
        if(value.has("blockers")) {
            val blockers=value.getJSONArray("blockers");require(blockers.length()<=100)
            for(i in 0 until blockers.length())require(blockers.opt(i) is String && blockers.getString(i).length<=1000)
        }
        val result=JSONObject()
        for(field in listOf("stageId","title","context","version","status"))result.put(field,value.get(field))
        return result.put("actions",JSONArray(actions.filter {it in list}))
    }
    fun inventory(rows:JSONArray):JSONArray {
        require(rows.length()<=2000)
        val result=JSONArray();val seen=mutableSetOf<String>()
        for(i in 0 until rows.length()) {
            val entry=metadata(rows.getJSONObject(i));require(seen.add(entry.getString("stageId")));result.put(entry)
        }
        return result
    }
    data class Grant(val target:Target,val submit:Boolean,val actions:Set<String>) {
        val writable get()=submit && target.version<MAX_VERSION && target.status !in setOf("completed","certified") && actions.isNotEmpty()
    }
    fun grant(header:JSONObject,owner:String,projectId:String,sourceId:String,now:Long,member:Boolean):Grant?=runCatching {
        require(ProjectScheduleSources.readable(header,owner,projectId,now,member))
        val access=header.getJSONObject("projectAccess")
        val capability=access.getJSONObject("lifecycle")
        require(access.getString("projectId")==projectId && access.getString("organizationId")==owner.substringAfter(':') &&
            capability.opt("schemaVersion")==1 && capability.opt("complete")==true && capability.opt("submit") is Boolean)
        val entries=inventory(header.getJSONArray("lifecycleMembers"))
        val source=(0 until entries.length()).map {entries.getJSONObject(it)}.single {it.getString("stageId")==sourceId}
        val sourceTarget=JSONObject(source.toString());sourceTarget.remove("actions")
        val target=selected(projectId,sourceTarget)
        val allowed=source.getJSONArray("actions")
        val list=(0 until allowed.length()).map {allowed.getString(it)}.toSet()
        require(list.all {ProjectStageLifecycleCommands.resultingStatus(target.status,it)!=null})
        Grant(target,capability.getBoolean("submit"),list)
    }.getOrNull()
    fun seed()=JSONObject().put("action","")
    data class Snapshot(val grant:Grant,val stamp:String,val key:String,val expected:Map<String,String>)
    fun read(c:Context,owner:String,menu:String,project:String,stage:String):Snapshot {
        val snapshot=ProjectScheduleSources.readProject(c,owner,menu,project)
        val grant=requireNotNull(grant(snapshot.header,owner,project,stage,System.currentTimeMillis(),true)) {
            "Current stage actions are needed. The original stage choice remains saved on this phone."
        }
        val key="editor:$owner:$menu:quotation-options:module:${ProjectWorkspaces.PREFIX}$project"
        return Snapshot(grant,snapshot.expected.getValue(key),key,snapshot.expected)
    }
    fun route(page:Uri,project:String,action:String):Boolean {
        if(!NativeCallUiPolicy.validConnection(project) || action !in setOf("read","save","submit","start","startFresh","history","checkReceipt"))return false
        if(action=="save")return page.encodedPath=="/dashboard" || page.encodedPath?.startsWith("/dashboard/")==true
        return ProjectWorkspaces.module(page)==ProjectWorkspaces.PREFIX+project
    }
}
