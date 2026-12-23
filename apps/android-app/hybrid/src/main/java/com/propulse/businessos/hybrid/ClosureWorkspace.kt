package com.propulse.businessos.hybrid

import android.net.Uri
import org.json.JSONObject

/** A saved report is read-only. It is not a current approval grant. */
internal object ClosureWorkspace {
    fun project(uri:Uri):String? {
        if(uri.encodedPath!="/dashboard/operations/closure" || uri.encodedFragment!=null)return null
        val query=uri.encodedQuery?:return null
        if(!query.startsWith("project="))return null
        return query.removePrefix("project=").takeIf(NativeCallUiPolicy::validConnection)?.lowercase()
    }
    fun select(props:JSONObject,uri:Uri):JSONObject?=runCatching {
        val project=project(uri)?:return null
        val rows=props.getJSONArray("details")
        val detail=(0 until rows.length()).map(rows::getJSONObject).single {it.getString("id")==project}
        require(detail.getJSONObject("selected").getString("id")==project)
        val report=detail.getJSONObject("closure")
        val gates=report.getJSONObject("readiness")
        require(gates.has("ready") && gates.keys().asSequence().all {gates.isNull(it) || gates.opt(it) is Boolean})
        JSONObject().put("closure",JSONObject().put("project",project).put("report",report))
    }.getOrNull()
}
