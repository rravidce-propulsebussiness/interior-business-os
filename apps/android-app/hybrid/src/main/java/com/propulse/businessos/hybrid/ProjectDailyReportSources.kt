package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import java.time.LocalDate
import org.json.JSONObject

/** A report's source is the durable execution-phase generation. The current
 * server date window is permission to send, never historical receipt identity. */
internal object ProjectDailyReportSources {
    private fun fields(value:JSONObject)=value.keys().asSequence().toSet()
    fun uuid(value:String)=ProjectStageQcSources.uuid(value)
    fun date(value:String)=ProjectScheduleSources.date(value)
    data class Target(val projectId:String,val context:String) {
        fun publicJson()=JSONObject().put("context",context)
        fun json()=publicJson().put("projectId",projectId)
    }
    fun target(value:JSONObject):Target {
        require(fields(value)==setOf("projectId","context") && uuid(value.optString("projectId")) && uuid(value.optString("context")))
        return Target(value.getString("projectId"),value.getString("context"))
    }
    fun selected(project:String,value:JSONObject):Target {
        require(fields(value)==setOf("context") && value.opt("context") is String)
        return target(JSONObject().put("projectId",project).put("context",value.getString("context")))
    }
    data class Policy(val today:String,val minDate:String,val maxDate:String) {
        fun json()=JSONObject().put("today",today).put("minDate",minDate).put("maxDate",maxDate)
        fun accepts(date:String)=ProjectDailyReportSources.date(date) && date>=minDate && date<=maxDate
    }
    fun policy(value:JSONObject):Policy {
        require(fields(value)==setOf("today","minDate","maxDate") && listOf("today","minDate","maxDate").all {value.opt(it) is String && date(value.getString(it))})
        val today=LocalDate.parse(value.getString("today"));require(today.minusDays(7).toString()==value.getString("minDate") && today.plusDays(1).toString()==value.getString("maxDate"))
        return Policy(value.getString("today"),value.getString("minDate"),value.getString("maxDate"))
    }
    fun title(value:Any?,fallback:String):String=if(value is String && value.length<=400 && ProjectStageQcSources.unicode(value) && value.codePointCount(0,value.length) in 1..200)value else fallback
    data class Grant(val target:Target?,val policy:Policy?,val submit:Boolean,val title:String) {
        val writable get()=submit && target!=null && policy!=null
    }
    fun grant(header:JSONObject,owner:String,project:String,now:Long,member:Boolean):Grant?=runCatching {
        require(ProjectScheduleSources.readable(header,owner,project,now,member))
        val access=header.getJSONObject("projectAccess");val capability=access.getJSONObject("dailyReport")
        require(access.optString("projectId")==project && access.optString("organizationId")==owner.substringAfter(':') && fields(capability)==setOf("schemaVersion","complete","submit") &&
            capability.opt("schemaVersion")==1 && capability.opt("complete")==true && capability.opt("submit") is Boolean)
        val target=if(header.isNull("dailyReportTarget"))null else selected(project,header.getJSONObject("dailyReportTarget"))
        val policy=if(header.isNull("dailyReportPolicy"))null else policy(header.getJSONObject("dailyReportPolicy"))
        require(!capability.getBoolean("submit") || target!=null && policy!=null)
        Grant(target,policy,capability.getBoolean("submit"),title(header.opt("dailyReportProjectTitle"),project))
    }.getOrNull()
    data class Snapshot(val grant:Grant,val expected:Map<String,String>)
    fun read(c:Context,owner:String,menu:String,project:String):Snapshot {
        val access=ProjectScheduleSources.readProject(c,owner,menu,project)
        return Snapshot(grant(access.header,owner,project,System.currentTimeMillis(),true)?:Grant(null,null,false,title(access.header.opt("dailyReportProjectTitle"),project)),access.expected)
    }
    fun route(page:Uri,project:String,action:String):Boolean {
        if(!uuid(project) || action !in setOf("read","save","submit","start","startFresh","history","inspectEntry","checkReceipt"))return false
        if(action in setOf("read","save","history","inspectEntry","checkReceipt"))return page.encodedPath=="/dashboard" || page.encodedPath?.startsWith("/dashboard/")==true
        return ProjectWorkspaces.module(page)==ProjectWorkspaces.PREFIX+project
    }
}
