package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

/** A cached URL is not an authorization grant. Check the current scoped
 * module and record membership before returning any saved document bytes. */
internal object SavedMediaAccess {
    private val version=Regex("[0-9a-f]{64}")
    private val operations=mapOf("material_issue" to "material_issue_requests",
        "inventory_movement" to "inventory_transactions","inspection" to "project_inspections",
        "handover" to "handover_records","work_order" to "subcontractor_work_orders")

    private fun rows(value:JSONArray?)=(0 until (value?.length()?:0)).mapNotNull { value?.optJSONObject(it) }

    fun allowed(uri:Uri,owner:String,now:Long,load:(String)->JSONObject):Boolean {
        if(owner.length!=73 || !OfflineRoutes.cacheMedia(uri.encodedPath.orEmpty(),uri.encodedQuery))return false
        val cached=mutableMapOf<String,JSONObject?>()
        fun valid(data:JSONObject,name:String):Boolean {
            val lease=data.optLong("leaseMs",OfflineGrant.DAY)
            return data.optString("mobileScope")==owner && version.matches(data.optString("version")) &&
                lease<=OfflineGrant.duration(name,Long.MAX_VALUE) && OfflineGrant.valid(data.optLong("verified"),lease,now)
        }
        fun props(name:String):JSONObject?=cached.getOrPut(name) {
            val data=load(name)
            val options=data.optJSONObject("options")
            if(valid(data,name) && options?.optString("module")==name)options.optJSONObject("props") else null
        }
        fun workspaces(projectId:String):List<JSONObject> {
            if(rows(props("projects")?.optJSONArray("projects")).none { it.optString("id")==projectId })return emptyList()
            return rows(props("project-workspaces:$projectId")?.optJSONArray("details")).mapNotNull { entry ->
                val data=entry.optJSONObject("data")?:return@mapNotNull null
                val project=data.optJSONObject("project")?:return@mapNotNull null
                data.takeIf { entry.optString("id")==projectId && project.optString("id")==projectId &&
                    data.optString("org")==owner.substringAfter(':') }
            }
        }
        val path=uri.pathSegments
        return when {
            path.size==6 && path[1]=="projects" -> {
                val project=path[2]
                workspaces(project).any { data -> rows(data.optJSONObject("site")?.optJSONArray("media")).any {
                    it.optString("id")==path[5] && (it.isNull("project_id") || it.optString("project_id")==project)
                } }
            }
            path.size==4 && path[1]=="quotations" -> {
                val id=path[2]
                // A complete directory supersedes every old page, even on expiry or removal.
                val directory=load("quotations")
                if(directory.optBoolean("directoryComplete")) {
                    valid(directory,"quotations") && directory.optString("module")=="quotations" &&
                        rows(directory.optJSONArray("directoryRevisionIds")).any {
                            it.optString("id")==id && NativeCallUiPolicy.validConnection(it.optString("quotationId"))
                        }
                } else {
                    val options=directory.optJSONObject("options")
                    val legacy=options?.optJSONObject("props")
                    if(legacy?.optBoolean("directoryComplete")==true) {
                        valid(directory,"quotations") && options?.optString("module")=="quotations" &&
                            legacy.optString("organizationId")==owner.substringAfter(':') &&
                            runCatching { rows(QuotationWorkspaces.inventory(legacy.getJSONArray("records"),false))
                                .any { it.optString("id")==id } }.getOrDefault(false)
                    } else {
                        fun listed(value:JSONObject?)=rows(value?.optJSONObject("props")?.optJSONArray("quotes"))
                            .any { it.optString("id")==id }
                        (valid(directory,"quotations") && options?.optString("module")=="quotations" &&
                            listed(legacy)) || listed(props("shared"))
                    }
                }
            }
            path.size==4 && path[1]=="billing" -> {
                val id=path[2]
                rows(props("finance")?.optJSONArray("invoiceRows")).any {
                    it.optString("id")==id && it.optString("href")=="/dashboard/billing/$id"
                } || rows(props("expenses")?.optJSONArray("expenseRows")).any { it.optString("id")==id }
            }
            path.size==5 && path[1]=="finance" && path[2]=="invoices" ->
                rows(props("finance")?.optJSONArray("invoiceRows")).any {
                    it.optString("id")==path[3] && it.optString("href")==uri.encodedPath
                }
            path.size==5 && path[1]=="finance" && path[2]=="requests" ->
                rows(props("projects")?.optJSONArray("projects")).map { it.optString("id") }
                    .filter(NativeCallUiPolicy::validConnection).any { project ->
                        workspaces(project).any { data -> rows(data.optJSONArray("stageRequests")).any {
                            it.optString("id")==path[3] && it.optString("status")=="issued"
                        } }
                    }
            path.size==6 && path[1]=="operations" && path[2]=="documents" -> {
                val entity=operations[path[3]]?:return false
                val data=props(entity)
                data?.optString("entity")==entity && rows(data?.optJSONArray("records")).any { it.optString("id")==path[4] }
            }
            // Payment-proof viewing requires payment.record plus a per-proof
            // server check. A payment.view register cannot authorize its bytes.
            else -> false
        }
    }

    fun allowed(c:Context,uri:Uri):Boolean=runCatching {
        val scope=ChatFiles.scope(c)
        val base=QuotationRuntime.key(c)?:return false
        val origin=c.getString(R.string.business_os_origin)
        if(uri.scheme!="https" || uri.encodedAuthority!=Uri.parse(origin).encodedAuthority)return false
        val path=uri.pathSegments
        val okay=allowed(uri,scope,System.currentTimeMillis()) { name ->
            val key="$base:module:$name"
            val header=LocalWork.header(c,key)
            val lease=header.optLong("leaseMs",OfflineGrant.DAY)
            if(name=="quotations" && header.optBoolean("directoryComplete") && header.has("directoryRevisionIds"))header
            else if(header.optString("mobileScope")!=scope ||
                !OfflineGrant.valid(header.optLong("verified"),lease,System.currentTimeMillis()))
                if(name=="quotations" && header.optBoolean("directoryComplete"))header else JSONObject()
            else if(name.startsWith(ProjectWorkspaces.PREFIX) || path.getOrNull(1)=="projects" && name=="projects") {
                val project=if(name.startsWith(ProjectWorkspaces.PREFIX))name.substringAfter(':') else path[2]
                require(NativeCallUiPolicy.validConnection(project))
                if(name.startsWith(ProjectWorkspaces.PREFIX))require(ProjectWorkspaces.member(c,base,scope,project))
                val target=Uri.parse("$origin/dashboard/projects/$project")
                LocalWork.directory(c,key,DirectoryQuery(name,target))
            } else if(name in operations.values) {
                val target=Uri.parse("$origin/dashboard/operations/$name/${path[4]}")
                LocalWork.directory(c,key,DirectoryQuery(name,target))
            } else LocalWork.read(c,key)
        }
        okay && base==QuotationRuntime.key(c) && scope==ChatFiles.scope(c)
    }.getOrDefault(false)
}
