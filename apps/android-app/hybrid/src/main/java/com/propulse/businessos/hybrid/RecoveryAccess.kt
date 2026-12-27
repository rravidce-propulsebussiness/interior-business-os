package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

/** Historical payloads need a current action capability and exact target.
 * View-only finance, proof, messaging and unknown commands stay concealed. */
internal object RecoveryAccess {
    private val hash=Regex("[0-9a-f]{64}")
    private fun rows(value:JSONArray?)=(0 until (value?.length()?:0)).mapNotNull { value?.optJSONObject(it) }
    private fun yes(value:JSONObject?,key:String)=value?.opt(key)==true
    private fun revision(row:JSONObject,input:JSONObject,exact:Boolean):Boolean {
        val current=row.opt("version");val original=input.opt("version")
        return (current is Int || current is Long) && (original is Int || original is Long) &&
            row.optLong("version")>0 && input.optLong("version")>0 && (!exact || row.optLong("version")==input.optLong("version"))
    }

    fun allowed(row:JSONObject,owner:String,now:Long,load:(String)->JSONObject,
                quotation:()->JSONObject,member:(String)->Boolean,leadMember:(String)->Boolean={false},exactVersion:Boolean=false,
                quotationMember:(String,String)->Boolean={_,_->false}):Boolean=runCatching {
        // The protected append also owns an independent source/history.
        // Moving only its queue row cannot migrate that source safely.
        if(OperationAdminSources.legacy(row) || OperationSnagCommands.marked(row) || OperationSnagCommands.snag(row) || OperationSnagCommands.legacy(row) || OperationStockCommands.marked(row) || OperationStockCommands.stock(row) || OperationStockCommands.legacy(row) || OperationInspectionCommands.marked(row) || OperationInspectionCommands.inspection(row) || OperationInspectionCommands.legacy(row) || OperationStructureCommands.marked(row) || OperationStructureCommands.structure(row) || OperationStructureCommands.legacy(row) || OperationPlanCommands.marked(row) || OperationPlanCommands.plan(row) || OperationPlanCommands.legacy(row) || OperationHandoverCommands.marked(row) || OperationHandoverCommands.handover(row) || OperationHandoverCommands.legacy(row) || OperationWorkOrderCommands.marked(row) || OperationWorkOrderCommands.request(row) || OperationWorkOrderCommands.legacy(row) || OperationRequestCommands.marked(row) || OperationRequestCommands.request(row) || OperationRequestCommands.legacy(row) || ProjectProcurementCommands.marked(row) || ProjectProcurementCommands.transition(row) || ProjectProcurementCommands.legacy(row) || CompanySettingsCommands.marked(row) || CompanySettingsCommands.operation(row) || CompanySettingsCommands.legacy(row) || ProjectMaterialTransitionCommands.marked(row) || ProjectMaterialTransitionCommands.transition(row) || ProjectMaterialTransitionCommands.legacy(row) || ProjectStageFieldCommands.marked(row) || ProjectStageFieldCommands.field(row) || ProjectStageFieldCommands.legacy(row) || ProjectDailyReportCommands.marked(row) || ProjectDailyReportCommands.report(row) || ProjectDailyReportCommands.legacy(row) || ProjectStageQcCommands.marked(row) || ProjectStageQcCommands.qc(row) || ProjectGateCommands.marked(row) || ProjectStageLifecycleCommands.marked(row) || ProjectStageLifecycleCommands.lifecycle(row) ||
            ProjectMarketplaceRequestCommands.marked(row) || ProjectMarketplaceRequestCommands.marketplace(row) || CutlistLocalDrafts.marked(row))return false
        if(OperationCreation.supported(row) || OperationCreation.marked(row))return false
        val input=row.getJSONObject("input")
        fun valid(data:JSONObject,name:String):Boolean {
            val duration=data.optLong("leaseMs",OfflineGrant.DAY)
            return data.optString("mobileScope")==owner && hash.matches(data.optString("version")) &&
                duration<=OfflineGrant.duration(name,Long.MAX_VALUE) && OfflineGrant.valid(data.optLong("verified"),duration,now)
        }
        fun props(name:String):JSONObject? {
            val data=load(name)
            val options=data.optJSONObject("options")?:return null
            return options.optJSONObject("props")?.takeIf { valid(data,name) && options.optString("module")==name }
        }
        when(row.optString("kind")) {
            "quote" -> {
                val data=quotation()
                val options=data.optJSONObject("options")?:return false
                if(!valid(data,"quotations") || !input.isNull("customerId"))return false
                val lead=input.optString("leadId")
                if(lead.isNotEmpty())rows(options.optJSONArray("leads")).any { it.optString("id")==lead }
                else yes(options,"canPrepareWithoutLead") && rows(options.optJSONArray("industries")).any {
                    it.optString("key")==input.optString("industryKey")
                }
            }
            "sft" -> {
                val id=input.optString("id")
                if(input.opt("version") !is Int && input.opt("version") !is Long)return false
                val header=load(QuotationWorkspaces.PREFIX+id)
                QuotationEdits.allowed(header,owner,id,input.optLong("version"),now,true,exactVersion) &&
                    quotationMember(id,header.getJSONObject("quotationAccess").getString("quotationId"))
            }
            "boq" -> {
                val data=props("boq")?:return false
                val project=input.optString("projectId")
                if(!NativeCallUiPolicy.validConnection(project) || rows(data.optJSONArray("projects")).none { it.optString("id")==project })return false
                // A quotation-bound BOQ needs its separate revision contract.
                if(!input.isNull("quotationRevisionId"))return false
                if(input.optString("id").isEmpty())yes(data,"canCreate")
                else yes(data,"canEdit") && rows(data.optJSONArray("documents")).any {
                    it.optString("id")==input.optString("id") && it.optString("project_id")==project && revision(it,input,exactVersion)
                }
            }
            "cutlist" -> {
                val data=props("cutlist")?:return false
                val project=input.getJSONObject("document").optString("selectedProjectId")
                if(project.isEmpty() || rows(data.optJSONArray("choices")).none { it.optString("id")==project })return false
                if(input.optString("id").isEmpty())yes(data,"canCreate")
                else yes(data,"canEdit") && rows(data.optJSONArray("projects")).any {
                    it.optString("id")==input.optString("id") && revision(it,input,exactVersion)
                }
            }
            "defaults" -> yes(props("cutlist"),"canEdit")
            "crm","project" -> {
                val lead=input.optString(if(row.optString("kind")=="crm")"id" else "leadId")
                if(!NativeCallUiPolicy.validConnection(lead) || !leadMember(lead))return false
                val data=props(LeadWorkspaces.PREFIX+lead)?:return false
                val detail=rows(data.optJSONArray("details")).singleOrNull {it.optString("id")==lead}?.optJSONObject("data")?:return false
                val record=detail.getJSONObject("lead")
                val permissions=detail.getJSONObject("permissions")
                val access=data.getJSONObject("access")
                if(access.optString("leadId")!=lead || access.optString("organizationId")!=owner.substringAfter(':') ||
                    record.optString("id")!=lead || record.optString("organization_id")!=owner.substringAfter(':') ||
                    record.optString("lifecycle")=="archived" || !revision(record,input,exactVersion) || !yes(permissions,"view"))return false
                val capability=when {
                    row.optString("kind")=="project" && record.optString("lifecycle")=="won" -> "convert"
                    row.optString("kind")=="crm" && input.optString("action")=="assign" -> "assign"
                    row.optString("kind")=="crm" && input.optString("action")=="stage" -> "manage"
                    else -> return false
                }
                yes(permissions,capability) && yes(access.optJSONObject("permissions"),capability)
            }
            "site" -> {
                val project=input.optString("projectId")
                if(!NativeCallUiPolicy.validConnection(project) || !member(project) ||
                    input.optString("operation") !in setOf("gate_add","upload","survey","drawing"))return false
                val entry=rows(props(ProjectWorkspaces.PREFIX+project)?.optJSONArray("details")).singleOrNull {
                    it.optString("id")==project
                }?:return false
                val data=entry.getJSONObject("data")
                data.optString("org")==owner.substringAfter(':') && data.getJSONObject("project").optString("id")==project &&
                    yes(data.optJSONObject("permissions"),"manage") && yes(data.optJSONObject("site"),"canManage")
            }
            else -> false
        }
    }.getOrDefault(false)

    fun allowed(c:Context,owner:String,menu:String,row:JSONObject,exactVersion:Boolean=false):Boolean=runCatching {
        val base="editor:$owner:$menu:quotation-options"
        if(owner!=ChatFiles.scope(c) || base!=QuotationRuntime.key(c) || !EditorAccess.policy(c,owner,menu).allows(row))return false
        val valid=allowed(row,owner,System.currentTimeMillis(),{ name ->
            val id=ProjectWorkspaces.id(name)
            val lead=LeadWorkspaces.id(name)
            when {
                id!=null -> LocalWork.directory(c,"$base:module:$name",DirectoryQuery(name,Uri.parse("/dashboard/projects/$id")))
                lead!=null -> LocalWork.directory(c,"$base:module:$name",DirectoryQuery(name,Uri.parse("/dashboard/crm/leads/$lead")))
                QuotationWorkspaces.id(name)!=null -> LocalWork.header(c,"$base:module:$name")
                else -> LocalWork.read(c,"$base:module:$name")
            }
        },{LocalWork.read(c,base)},{ProjectWorkspaces.member(c,base,owner,it)},{LeadWorkspaces.member(c,base,owner,it)},exactVersion,
            {id,root->QuotationWorkspaces.member(c,base,owner,id,root)})
        valid && owner==ChatFiles.scope(c) && base==QuotationRuntime.key(c)
    }.getOrDefault(false)
}
