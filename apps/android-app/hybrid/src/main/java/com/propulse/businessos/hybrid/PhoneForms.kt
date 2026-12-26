package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

/** Accept typed edits and commands only from the signed-in dashboard. The
 * phone cannot select a server URL, an organization or another user. */
internal object PhoneForms {
    private data class Form(val section:String,val routes:Set<String>,val keys:Set<String>)
    private val forms=mapOf(
        "leads" to Form("Leads",setOf("/dashboard/crm/leads"),setOf("name","phone","location","notes")),
        "projects" to Form("Projects",setOf("/dashboard/projects"),setOf("name","site_address","city","region","notes")),
        "organization_quotation_settings" to Form("Settings",setOf("/dashboard/settings"),setOf("prefix","validity_days","default_customer_notes")),
        "customers" to Form("Finance",setOf("/dashboard/customers","/dashboard/projects","/dashboard/finance"),setOf("display_name","legal_name","phone","email","notes")),
        "customer_contacts" to Form("Finance",setOf("/dashboard/customers","/dashboard/projects","/dashboard/finance"),setOf("name","role","phone","email")),
        "project_areas" to Form("Projects",setOf("/dashboard/projects"),setOf("name","notes"))
    )
    private val results=mapOf("cmd_visit_result" to "visit","cmd_followup_result" to "followup")
    private val crm=results.keys+setOf("cmd_create_lead","cmd_log_contact","cmd_priority","cmd_follow_up","cmd_appointment",LeadCategoryCommand.KIND)
    private val projects=setOf("cmd_report_add","cmd_check_add","cmd_request_materials")
    private val site=setOf("cmd_task","cmd_snag","cmd_stock")
    private val uuid=Regex("[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}")
    internal fun legacyCommandAllowed(kind:String,bundled:Boolean)=!OperationAdminSources.legacyEdit(kind) && !OperationSnagCommands.legacyEdit(kind) && !OperationStockCommands.legacyEdit(kind) && !OperationInspectionCommands.legacyEdit(kind) && !OperationStructureCommands.legacyEdit(kind) && !OperationPlanCommands.legacyEdit(kind) && !OperationHandoverCommands.legacyEdit(kind) && (!bundled || kind !in setOf(
        "organization_quotation_settings","cmd_op_milestone_progress","cmd_op_save_project_milestones","cmd_op_site_note","cmd_task","cmd_op_task_progress","cmd_report_add"))

    // A recent-list descriptor cannot override the current detailed record's
    // permissions or optimistic version in the bundled workspace.
    internal fun editDescriptor(kind:String,id:String,version:Int,rows:JSONArray,bundled:Boolean,
                                lead:()->JSONObject?={null},
                                project:()->JSONObject?):JSONObject? {
        val form=forms[kind]?:return null
        if(kind=="projects" && bundled)return project()
        if(kind=="leads" && bundled)return lead()
        return (0 until rows.length()).mapNotNull { rows.getJSONObject(it).optJSONObject("edit") }
            .firstOrNull { it.optString("kind")==kind && it.optString("id")==id &&
                it.optString("section")==form.section && it.optInt("version")==version }
            ?: if(kind=="projects")project() else null
    }

    internal fun validResult(kind:String,id:String,input:JSONObject,props:JSONObject):Boolean {
        val type=results[kind]?:return false
        val rows=props.optJSONArray("scheduled")?:return false
        if(!uuid.matches(id) || !props.optBoolean(if(type=="visit")"canVisit" else "canFollowUp") ||
            input.length()!=5 || input.opt("id")!=id || input.opt("kind")!=type ||
            input.opt("version") !is Int || input.optInt("version")<1)return false
        val outcome=input.opt("outcome") as? String?:return false
        if(outcome.length>3000 || when(input.opt("status")){
            "completed" -> outcome.isBlank()
            "cancelled" -> outcome.isNotEmpty()
            else -> true
        })return false
        val row=(0 until rows.length()).map { rows.getJSONObject(it) }.singleOrNull {
            it.optString("id")==id && it.optString("kind")==type
        }?:return false
        return row.optInt("version")==input.optInt("version") && !row.has("phoneState") &&
            (if(type=="visit")row.optString("status") in setOf("scheduled","rescheduled") else row.optString("status")=="pending")
    }

    internal fun markResults(rows:JSONArray,scope:String,queue:JSONObject) {
        for(i in 0 until rows.length()){
            val row=rows.getJSONObject(i)
            val kind=results.entries.singleOrNull { it.value==row.optString("kind") }?.key?:continue
            val item=queue.optJSONObject("$scope:$kind:"+row.optString("id"))?:continue
            row.put("phoneState",if(item.has("error"))"review" else "pending")
        }
    }

    internal fun validRevision(id:String,input:JSONObject,studio:JSONObject):Boolean {
        val rights=studio.optJSONObject("permissions")?:return false
        return input.keys().asSequence().toSet()==setOf("quotationId","version") &&
            uuid.matches(id) && studio.optString("revisionId")==id &&
            uuid.matches(input.optString("quotationId")) && input.optString("quotationId")==studio.optString("quotationId") &&
            input.opt("version") is Int && input.optInt("version")>0 &&
            input.optInt("version")==studio.optInt("revisionVersion") &&
            studio.optString("revisionStatus")=="issued" && !studio.has("phoneRevisionState") &&
            rights.opt("view")==true && rights.opt("create")==true
    }

    private fun command(snapshot:JSONObject,path:String,kind:String,id:String,fields:JSONObject):JSONObject {
        val section=snapshot.getJSONObject("offlineCommands").getString(kind)
        fun under(root:String)=path==root||path.startsWith("$root/")
        val operation=kind.startsWith("cmd_op_") && path=="/dashboard/operations/command/"+kind.removePrefix("cmd_op_")
        require(
            (kind in projects && section in setOf("Projects","My Sites") && under("/dashboard/projects")) ||
            (kind in setOf("cmd_quote","cmd_clone_quote") && section=="Quotations" && path=="/dashboard/quotations/$id/studio") ||
            (kind in crm && section=="Leads" && under("/dashboard/crm/leads")) ||
            ((kind in site || operation) && section in setOf("Projects","My Sites","Project Management") &&
                listOf("operations","projects","project-management","site-projects").any { under("/dashboard/$it") })
        )
        require(fields.length()==1 && fields.get("payload") is String)
        val raw=fields.getString("payload")
        require(raw.length in 2..(if(kind=="cmd_quote")300000 else 10000))
        val input=JSONObject(raw)
        if(kind in projects){
            val project=input.getString("projectId")
            require(uuid.matches(project) && under("/dashboard/projects/$project"))
        }
        if(operation)require(input.getString("action")==kind.removePrefix("cmd_op_") && input.has("input"))
        if(kind=="cmd_quote")require(input.getInt("version")>0 && input.getJSONObject("conditions").getString("kind") in setOf("terms","payments"))
        if(kind in site)require(input.getString("kind")==kind.removePrefix("cmd_"))
        if(kind=="cmd_stock")require(input.getString("idempotency_key")==id)
        return JSONObject().put("section",section).put("version",0).put("kind",kind)
            .put("id",id).put("fields",fields)
    }

    // LocalWork.io serializes inserts and native editor changes. Never replace
    // an unconfirmed submission, including when a WebView callback was lost.
    fun enqueue(c:Context,scope:String,page:Uri,raw:String):JSONObject {
        val reply=JSONObject().put("queued",false)
        return runCatching {
            require(raw.length<=640000)
            val request=JSONObject(raw)
            reply.put("id",request.getString("id").take(48))
            require(scope.length==73 && scope==ChatFiles.scope(c))
            val prefs=c.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE)
            val menu=requireNotNull(prefs.getString("menu",null))
            val kind=request.getString("kind")
            require(legacyCommandAllowed(kind,ModuleRuntime.enabled(c))) {
                if(kind=="cmd_report_add")"Open the current daily report form. Earlier saved reports remain retained."
                else "Use the current operation form and its dedicated phone save controls. Earlier commands remain saved."
            }
            require(kind=="cmd_quote" || raw.length<=64000)
            fun authorized()=scope==ChatFiles.scope(c) && prefs.getString("menu",null)==menu &&
                EditorAccess.policy(c,scope,menu).workspaceValid() &&
                (kind!="projects" || !ModuleRuntime.enabled(c) || ProjectWorkspaces.member(c,
                    "editor:$scope:$menu:quotation-options",scope,request.optString("record"))) &&
                (kind!="leads" || !ModuleRuntime.enabled(c) || LeadWorkspaces.member(c,
                    "editor:$scope:$menu:quotation-options",scope,request.optString("record"))) &&
                (kind!="cmd_quote" || !ModuleRuntime.enabled(c) || QuotationWorkspaces.member(c,
                    "editor:$scope:$menu:quotation-options",scope,request.optString("record")))
            require(authorized())
            val snapshot=LocalWork.read(c,"snapshot")
            require(snapshot.getString("scope")==scope)
            if(kind=="phone_leads"){
                require(page.encodedPath==LeadAlerts.PATH && request.optString("owner")==scope)
                require(snapshot.getJSONObject("offlineCommands").optString("cmd_create_lead")=="Leads")
                val items=org.json.JSONArray()
                val queue=Edits.read(c)
                for(key in queue.keys()){
                    val entry=queue.getJSONObject(key)
                    val body=entry.getJSONObject("body")
                    if(body.optString("scope")!=scope || body.optString("kind")!="cmd_create_lead")continue
                    val input=JSONObject(body.getJSONObject("fields").getString("payload"))
                    items.put(JSONObject().put("id",body.optString("id")).put("name",input.optString("name").take(200))
                        .put("phone",input.optString("phone").take(50)).put("location",input.optString("location").take(250))
                        .put("review",entry.has("error")))
                }
                require(authorized())
                return reply.put("items",items)
            }
            val id=request.getString("record")
            require(uuid.matches(id))
            val path=page.encodedPath.orEmpty().trimEnd('/')
            val patch=request.getJSONObject("patch")
            val version=request.getInt("version")
            val all=Edits.read(c)
            fun revisionAllowed():Boolean {
                if(!ModuleRuntime.enabled(c))return false
                val base="editor:$scope:$menu:quotation-options"
                val options=ModuleRuntime.read(c,page,base)?:return false
                return options.optString("module")==QuotationWorkspaces.PREFIX+id &&
                    options.optLong("expires")>System.currentTimeMillis() &&
                    validRevision(id,JSONObject(patch.getString("payload")),options.getJSONObject("props"))
            }
            var projectGrant=false
            var leadGrant=false
            var quotationVersion:Long?=null
            val edit=if(kind in crm || kind in site || kind in projects || kind in setOf("cmd_quote","cmd_clone_quote") || kind.startsWith("cmd_op_")){
                require(version==0)
                val next=command(snapshot,path,kind,id,patch)
                if(kind in results){
                    require(ModuleRuntime.enabled(c) && path=="/dashboard/crm/leads" && page.getQueryParameter("activity")!=null)
                    val base="editor:$scope:$menu:quotation-options"
                    val options=requireNotNull(ModuleRuntime.read(c,page,base))
                    require(options.getString("module")=="leads" && options.getLong("expires")>System.currentTimeMillis())
                    require(validResult(kind,id,JSONObject(patch.getString("payload")),options.getJSONObject("props")))
                }
                if(kind=="cmd_quote" && ModuleRuntime.enabled(c)) {
                    val input=JSONObject(patch.getString("payload"))
                    require(input.opt("version") is Int || input.opt("version") is Long)
                    quotationVersion=input.getLong("version")
                    require(QuotationEdits.allowed(c,scope,menu,id,quotationVersion!!,false))
                }
                val duplicate=all.keys().asSequence().any { key ->
                    val other=all.getJSONObject(key).getJSONObject("body")
                    other.optString("scope")==scope && other.optString("kind")==kind &&
                        other.getJSONObject("fields").optString("payload")==patch.optString("payload")
                }
                if(duplicate)return reply.put("reason","pending")
                next
            }else{
                val form=requireNotNull(forms[kind])
                require(form.routes.any { path==it || path.startsWith("$it/") })
                if(kind=="leads"||kind=="projects")require(path==form.routes.first()+"/"+id)
                val rows=snapshot.getJSONObject("records").optJSONArray(form.section)?:org.json.JSONArray()
                val row=editDescriptor(kind,id,version,rows,ModuleRuntime.enabled(c),lead={
                    leadGrant=true
                    LeadEdit.read(c,scope,menu,id,version)
                }) {
                    projectGrant=true
                    ProjectEdit.read(c,scope,menu,id,version)
                }
                    ?: (if(kind=="leads" && !ModuleRuntime.enabled(c))SavedWebsite.leadEdit(c,scope,id) else null)
                    ?: return reply.put("reason","stale")
                if(row.getInt("version")!=version)return reply.put("reason","stale")
                val values=row.getJSONObject("fields")
                require(patch.length()>0)
                for(key in patch.keys()){
                    require(key in form.keys && values.has(key))
                    val value=patch.get(key)
                    require(value is String && value.length<=10000)
                    values.put(key,value)
                }
                row
            }
            require(authorized())
            if(projectGrant)require(ProjectEdit.read(c,scope,menu,id,version)!=null)
            if(leadGrant)require(LeadEdit.read(c,scope,menu,id,version)!=null)
            quotationVersion?.let { require(QuotationEdits.allowed(c,scope,menu,id,it,false)) }
            if(all.has(scope+":"+Edits.key(edit)))return reply.put("reason","pending")
            if(kind=="cmd_clone_quote")require(revisionAllowed())
            if(kind==LeadCategoryCommand.KIND)require(LeadCategoryCommand.allowed(c,scope,menu,page,id,JSONObject(patch.getString("payload"))))
            Edits.change(c,scope,edit)
            reply.put("queued",true)
        }.getOrElse { reply }
    }
}
