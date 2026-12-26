package com.propulse.businessos.hybrid

import android.net.Uri
import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/** Each detailed project has its own server version and authorization lease. */
internal object ProjectWorkspaces {
    const val PREFIX="project-workspaces:"
    private val views=setOf("overview","milestones","timeline","procurement","designs","documents","payments","labour","team")
    fun id(name:String):String? = name.removePrefix(PREFIX).takeIf {
        name.startsWith(PREFIX) && NativeCallUiPolicy.validConnection(it)
    }
    fun module(uri:Uri):String? {
        if(uri.encodedQuery!=null)return null
        val encoded=uri.encodedPath?:return null
        if(!encoded.startsWith('/'))return null
        val parts=encoded.substring(1).split('/')
        if(parts.size !in 3..4 || parts[0]!="dashboard" || parts[1]!="projects" ||
            !NativeCallUiPolicy.validConnection(parts[2]) || (parts.size==4 && parts[3] !in views))return null
        return PREFIX+parts[2].lowercase()
    }
    fun select(props:JSONObject,uri:Uri):JSONObject? {
        val expected=module(uri)?.let(::id)?:return null
        val rows=props.getJSONArray("details")
        val row=(0 until rows.length()).map { rows.getJSONObject(it) }.singleOrNull {
            it.optString("id")==expected && it.optJSONObject("data")?.optJSONObject("project")?.optString("id")==expected
        }?:return null
        val access=props.optJSONObject("access")?:return null
        if(access.optString("projectId")!=expected || access.optString("organizationId")!=row.getJSONObject("data").optString("org"))return null
        if(uri.lastPathSegment=="payments" && (!access.optBoolean("payments") || !row.getJSONObject("data").getJSONObject("permissions").optBoolean("payments")))return null
        return JSONObject(row.toString()).put("scheduleAccess",access.optJSONObject("schedule")?.let {JSONObject(it.toString())}?:JSONObject.NULL)
            .put("gateAccess",access.optJSONObject("gate")?.let {JSONObject(it.toString())}?:JSONObject.NULL)
            .put("scheduleSources",props.optJSONArray("scheduleSources")?.let {JSONArray(it.toString())}?:JSONArray())
            .put("lifecycleAccess",access.optJSONObject("lifecycle")?.let {JSONObject(it.toString())}?:JSONObject.NULL)
            .put("lifecycleSources",props.optJSONArray("lifecycleSources")?.let {JSONArray(it.toString())}?:JSONArray())
            .put("dailyReportAccess",access.optJSONObject("dailyReport")?.let {JSONObject(it.toString())}?:JSONObject.NULL)
            .put("dailyReportTarget",props.optJSONObject("dailyReportTarget")?.let {JSONObject(it.toString())}?:JSONObject.NULL)
            .put("dailyReportPolicy",props.optJSONObject("dailyReportPolicy")?.let {JSONObject(it.toString())}?:JSONObject.NULL)
            .put("dailyReportReason",props.opt("dailyReportReason")?:JSONObject.NULL)
            .put("dailyReportProjectTitle",props.opt("dailyReportProjectTitle")?:JSONObject.NULL)
            .put("stageQcAccess",access.optJSONObject("stageQc")?.let {JSONObject(it.toString())}?:JSONObject.NULL)
            .put("materialOrderPermissionAccess",access.optJSONObject("materialOrderPermission")?.let {JSONObject(it.toString())}?:JSONObject.NULL)
            .put("materialOrderPermissionSource",props.optJSONObject("materialOrderPermissionSource")?.let {JSONObject(it.toString())}?:JSONObject.NULL)
            .put("materialOrderPermissionMembers",props.optJSONArray("materialOrderPermissionMembers")?.let {JSONArray(it.toString())}?:JSONArray())
            .put("materialOrderPermissionReason",props.opt("materialOrderPermissionReason")?:JSONObject.NULL)
            .put("materialCashAccess",access.optJSONObject("materialCash")?.let {JSONObject(it.toString())}?:JSONObject.NULL)
            .put("materialCashSources",props.optJSONArray("materialCashSources")?.let {JSONArray(it.toString())}?:JSONArray())
            .put("materialCashPolicy",props.optJSONObject("materialCashPolicy")?.let {JSONObject(it.toString())}?:JSONObject.NULL)
            .put("materialCashReason",props.opt("materialCashReason")?:JSONObject.NULL)
            .put("materialTransitionAccess",access.optJSONObject("materialTransition")?.let {JSONObject(it.toString())}?:JSONObject.NULL)
            .put("materialTransitionSources",props.optJSONArray("materialTransitionSources")?.let {JSONArray(it.toString())}?:JSONArray())
            .put("materialTransitionPolicy",props.optJSONObject("materialTransitionPolicy")?.let {JSONObject(it.toString())}?:JSONObject.NULL)
            .put("materialTransitionReason",props.opt("materialTransitionReason")?:JSONObject.NULL)
            .put("stageFieldAccess",access.optJSONObject("stageField")?.let {JSONObject(it.toString())}?:JSONObject.NULL)
            .put("stageFieldSources",props.optJSONArray("stageFieldSources")?.let {JSONArray(it.toString())}?:JSONArray())
            .put("stageFieldPhotos",props.optJSONArray("stageFieldPhotos")?.let {JSONArray(it.toString())}?:JSONArray())
            .put("stageFieldReason",props.opt("stageFieldReason")?:JSONObject.NULL)
            .put("stageQcSources",props.optJSONArray("stageQcSources")?.let {JSONArray(it.toString())}?:JSONArray())
            .put("stageQcPhotos",props.optJSONArray("stageQcPhotos")?.let {JSONArray(it.toString())}?:JSONArray())
            .put("stageQcReason",props.opt("stageQcReason")?:JSONObject.NULL)
            .put("marketplaceRequestAccess",access.optJSONObject("marketplaceRequest")?.let {JSONObject(it.toString())}?:JSONObject.NULL)
            .put("marketplaceRequestSources",props.optJSONArray("marketplaceRequestSources")?.let {JSONArray(it.toString())}?:JSONArray())
            .put("marketplaceRequestOffers",props.optJSONArray("marketplaceRequestOffers")?.let {JSONArray(it.toString())}?:JSONArray())
            .put("marketplaceRequestReason",props.opt("marketplaceRequestReason")?:JSONObject.NULL)
    }

    fun permits(header:JSONObject,uri:Uri,owner:String):Boolean {
        val target=module(uri)?.let(::id)?:return false
        val access=header.optJSONObject("projectAccess")?:return false
        return header.optString("module")==PREFIX+target && header.optString("mobileScope")==owner &&
            access.optString("projectId")==target && access.optString("organizationId")==owner.substringAfter(':') &&
            (uri.lastPathSegment!="payments" || access.optBoolean("payments"))
    }

    fun member(c:Context,base:String,owner:String,project:String):Boolean {
        if(!NativeCallUiPolicy.validConnection(project))return false
        val header=LocalWork.header(c,"$base:module:projects")
        val ids=header.optJSONArray("directoryIds")
        val saved=if(ids!=null)header else LocalWork.directory(c,"$base:module:projects",DirectoryQuery("projects",Uri.parse("/dashboard/projects/$project")))
        val duration=saved.optLong("leaseMs",OfflineGrant.DAY)
        if(saved.optString("mobileScope")!=owner || !saved.optString("version").matches(Regex("[0-9a-f]{64}")) ||
            duration>OfflineGrant.duration("projects",Long.MAX_VALUE) || !OfflineGrant.valid(saved.optLong("verified"),
                duration,System.currentTimeMillis()))return false
        val present=if(ids!=null)saved.optString("module")=="projects" && (0 until ids.length()).any {ids.getString(it)==project}
        else {
            val options=saved.optJSONObject("options")?:return false
            if(options.optString("module")!="projects")return false
            val rows=options.getJSONObject("props").getJSONArray("projects")
            (0 until rows.length()).any {rows.getJSONObject(it).optString("id")==project}
        }
        return present && base==QuotationRuntime.key(c) && owner==ChatFiles.scope(c)
    }

    // Resume after the last attempted project so a background deadline never
    // starves the later projects. Cursor IDs carry no authorization themselves.
    fun pending(projects:JSONArray,after:String,limit:Int=12):List<String> {
        require(limit in 1..250)
        val ids=(0 until projects.length()).map { projects.getJSONObject(it).getString("id").lowercase() }
        require(ids.size<=250 && ids.distinct().size==ids.size && ids.all(NativeCallUiPolicy::validConnection))
        if(ids.isEmpty())return emptyList()
        val start=(ids.indexOf(after)+1).coerceAtLeast(0)%ids.size
        return (0 until minOf(limit,ids.size)).map { ids[(start+it)%ids.size] }
    }
}
