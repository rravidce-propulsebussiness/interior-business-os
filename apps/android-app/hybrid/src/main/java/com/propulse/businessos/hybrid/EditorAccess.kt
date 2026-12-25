package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

/** A mixed outbox never inherits the longest-lived module's authorization.
 * Expired rows remain encrypted; an authorized edit merges with those hidden
 * rows instead of replacing the whole queue with the visible projection. */
internal object EditorAccess {
    private val hash=Regex("[0-9a-f]{64}")
    private val kinds=setOf("boq","quote","sft","conditions","custom-brand","interior-line","interior-package","operation","bill","site","cutlist","finance","media",
        "defaults","crm","project","record","workflow")

    class Policy(
        private val owner:String,
        private val menu:String,
        private val session:String,
        private val now:Long,
        private val bundled:Boolean,
        private val module:(String)->JSONObject,
        private val quotation:()->JSONObject,
        private val workspace:()->JSONObject,
        private val line:(String)->Boolean,
        private val projectMember:(String)->Boolean,
        private val leadMember:(String)->Boolean,
        private val quotationMember:(String)->Boolean={false},
        private val operationMember:(String,JSONObject)->Boolean={_,_->false}
    ) {
        private var snagLegacy:(JSONObject)->Boolean={false}
        internal fun bindSnagLegacy(inspect:(JSONObject)->Boolean) {snagLegacy=inspect}
        private var planLegacy:(JSONObject)->Boolean={false}
        internal fun bindPlanLegacy(inspect:(JSONObject)->Boolean) {planLegacy=inspect}
        private val modules=mutableMapOf<String,Boolean>()
        private val editableCutlists by lazy {
            val header=module("cutlist")
            val ids=header.optJSONArray("directoryIds")
            if(ids==null || !header.optBoolean("cutlistEdit") || header.optString("cutlistOrg")!=owner.substringAfter(':') ||
                header.optString("module")!="cutlist" || !valid(header,"cutlist")) emptySet<String>()
            else (0 until ids.length()).map { ids.getString(it) }.toSet()
        }
        private val snapshot by lazy { workspace() }
        private val quote by lazy {
            val data=quotation()
            data.optJSONObject("options")!=null && valid(data,"quotations")
        }

        private fun valid(data:JSONObject,name:String):Boolean {
            val duration=data.optLong("leaseMs",OfflineGrant.DAY)
            return data.optString("mobileScope")==owner && hash.matches(data.optString("version")) &&
                duration<=OfflineGrant.duration(name,Long.MAX_VALUE) &&
                OfflineGrant.valid(data.optLong("verified"),duration,now)
        }

        fun grant(name:String)=modules.getOrPut(name) {
            val data=module(name)
            val project=ProjectWorkspaces.id(name)
            val lead=LeadWorkspaces.id(name)
            val revision=QuotationWorkspaces.id(name)
            val operation=OperationWorkspaces.id(name)
            val stockScope=OperationStockWorkspaces.id(name)
            val stockBalance=OperationStockBalances.id(name)
            val inspectionProject=OperationInspectionWorkspaces.id(name)
            val snagProject=OperationSnagWorkspaces.id(name)
            val structureProject=OperationStructureWorkspaces.id(name)
            val planProject=OperationPlanWorkspaces.id(name)
            val handoverProject=OperationHandoverWorkspaces.id(name)
            val requestProject=OperationRequestWorkspaces.id(name)
            val workOrderProject=OperationWorkOrderWorkspaces.id(name)
            data.optString("module")==name && valid(data,name) &&
                (name!=OperationAdminSources.RECOVERY || runCatching {OperationAdminSources.recovery(data.getJSONObject("operationAdminRecovery"),owner);true}.getOrDefault(false)) &&
                (!name.startsWith(OperationAdminSources.PREFIX) || OperationAdminSources.module(name)!=null && data.optString("operationAdminOrganizationId")==owner.substringAfter(':') && data.optString("operationAdminActorId")==owner.substringBefore(':') && data.optJSONObject("operationAdminAccess")?.opt("view")==true) &&
                (!name.startsWith(OperationStockWorkspaces.PREFIX) || stockScope!=null && OperationStockSources.readable(data,owner,stockScope,now)) &&
                (!name.startsWith(OperationStockBalances.PREFIX) || stockBalance!=null && OperationStockBalances.readable(data,owner,stockBalance,now)) &&
                (!name.startsWith(OperationInspectionWorkspaces.PREFIX) || inspectionProject!=null && OperationInspectionSources.readable(data,owner,inspectionProject,now)) &&
                (!name.startsWith(OperationSnagWorkspaces.PREFIX) || snagProject!=null && OperationSnagSources.readable(data,owner,snagProject,now)) &&
                (!name.startsWith(OperationStructureWorkspaces.PREFIX) || structureProject!=null && OperationStructureSources.readable(data,owner,structureProject.first,structureProject.second,now)) &&
                (!name.startsWith(OperationPlanWorkspaces.PREFIX) || planProject!=null && OperationPlanSources.readable(data,owner,planProject,now)) &&
                (!name.startsWith(OperationHandoverWorkspaces.PREFIX) || handoverProject!=null && OperationHandoverSources.readable(data,owner,handoverProject,now)) &&
                (!name.startsWith(OperationRequestWorkspaces.PREFIX) || requestProject!=null && OperationRequestSources.readable(data,owner,requestProject,now)) &&
                (!name.startsWith(OperationWorkOrderWorkspaces.PREFIX) || workOrderProject!=null && OperationWorkOrderSources.readable(data,owner,workOrderProject,now)) &&
                (!name.startsWith(ProjectWorkspaces.PREFIX) || project!=null && projectMember(project)) &&
                (!name.startsWith(LeadWorkspaces.PREFIX) || lead!=null && leadMember(lead) &&
                    LeadWorkspaces.permits(data,Uri.parse("/dashboard/crm/leads/$lead"),owner)) &&
                (!name.startsWith(QuotationWorkspaces.PREFIX) || revision!=null && quotationMember(revision) &&
                    QuotationWorkspaces.permits(data,Uri.parse("/dashboard/quotations/$revision/studio"),owner)) &&
                (!name.startsWith(OperationWorkspaces.ROOT_PREFIX) || operation!=null &&
                    OperationWorkspaces.permits(data,Uri.parse("${requireNotNull(OperationWorkspaces.forModule(name)).path}?id=$operation"),owner) &&
                    operationMember(operation,data.getJSONObject("operationAccess")))
        }

        fun workspaceValid():Boolean = owner.length==73 && hash.matches(menu) && session.isNotEmpty() &&
            snapshot.optString("scope")==owner && snapshot.optString("session")==session &&
            OfflineGrant.valid(snapshot.optLong("time"),OfflineGrant.DAY,now) &&
            snapshot.optJSONArray("menu")?.let { LocalWork.digest(it.toString())==menu }==true

        private fun hosted(root:String):Boolean {
            if(!workspaceValid())return false
            val rows=snapshot.getJSONArray("menu")
            for(i in 0 until rows.length()) {
                val item=rows.optJSONObject(i)?:continue
                val paths=mutableListOf(item.optString("href"))
                val children=item.optJSONArray("children")?:JSONArray()
                for(j in 0 until children.length())paths.add(children.optJSONObject(j)?.optString("href").orEmpty())
                if(paths.any { it==root || it.startsWith("$root/") })return true
            }
            return false
        }

        private fun permitted(name:String,root:String)=if(bundled)grant(name) else hosted(root)
        private fun currentLead(id:String)=NativeCallUiPolicy.validConnection(id) && leadMember(id)
        private fun cutlistCapability(name:String)=grant("cutlist") &&
            module("cutlist").let {it.optString("cutlistOrg")==owner.substringAfter(':') && it.opt(name)==true}

        fun contact()=if(bundled)quote else hosted("/dashboard/quotations")

        fun allows(row:JSONObject):Boolean {
            val kind=row.optString("kind")
            if(kind !in kinds)return false
            val input=row.optJSONObject("input")?:return false
            if(OperationStockCommands.marked(row) || OperationStockCommands.stock(row)) {
                val identity=runCatching {OperationStockCommands.target(row)}.getOrNull()?:return false
                return bundled && OperationStockCommands.original(input) && grant(OperationStockSources.module(identity.projectId))
            }
            if(OperationStockCommands.legacy(row))return bundled && runCatching {
                require(OperationStockLegacyOriginals.proven(row))
                grant(OperationStockSources.module(OperationStockLegacyOriginals.project(row)))
            }.getOrDefault(false)
            if(OperationInspectionCommands.marked(row) || OperationInspectionCommands.inspection(row)) {
                val target=runCatching {OperationInspectionCommands.target(row)}.getOrNull()?:return false
                return bundled && OperationInspectionCommands.original(input) && grant(OperationInspectionSources.module(target.projectId))
            }
            if(OperationInspectionCommands.legacy(row))return bundled && runCatching {
                require(OperationInspectionLegacyOriginals.proven(row));val project=OperationInspectionLegacyOriginals.project(row)
                grant(OperationInspectionSources.module(project))
            }.getOrDefault(false)
            if(OperationRequestCommands.marked(row) || OperationRequestCommands.request(row) || bundled && OperationRequestCommands.legacy(row)) {
                val project=input.optString("projectId")
                return bundled && OperationRequestSources.uuid(project) && grant(OperationRequestWorkspaces.PREFIX+project) &&
                    (!OperationRequestCommands.marked(row) || OperationRequestCommands.valid(input) && runCatching {OperationRequestCommands.target(row)}.isSuccess)
            }
            if(OperationWorkOrderCommands.marked(row) || OperationWorkOrderCommands.request(row) || bundled && OperationWorkOrderCommands.legacy(row)) {
                val project=input.optString("projectId")
                return bundled && OperationWorkOrderSources.uuid(project) && grant(OperationWorkOrderWorkspaces.PREFIX+project) &&
                    (!OperationWorkOrderCommands.legacy(row) || OperationWorkOrderLegacyOriginals.proven(row)) && (!OperationWorkOrderCommands.marked(row) || OperationWorkOrderCommands.valid(input) && runCatching {OperationWorkOrderCommands.target(row)}.isSuccess)
            }
            if(OperationPlanCommands.legacy(row))return bundled && planLegacy(row)
            if(OperationSnagCommands.marked(row) || OperationSnagCommands.snag(row)) {
                val target=runCatching {OperationSnagCommands.target(row)}.getOrNull()?:return false
                return bundled && OperationSnagCommands.original(input) && grant(OperationSnagSources.module(target.projectId))
            }
            if(OperationSnagCommands.legacy(row))return bundled && snagLegacy(row)
            if(OperationStructureCommands.marked(row) || OperationStructureCommands.structure(row)) {
                val target=runCatching {OperationStructureCommands.target(row)}.getOrNull()?:return false
                return bundled && OperationStructureCommands.original(input) && grant(OperationStructureSources.module(target.entity,target.projectId))
            }
            if(OperationStructureCommands.legacy(row))return bundled && runCatching {
                require(OperationStructureLegacyOriginals.proven(row));val project=OperationStructureLegacyOriginals.project(row);val entity=OperationStructureLegacyOriginals.entity(row)
                grant(OperationStructureSources.module(entity,project))
            }.getOrDefault(false)
            if(OperationRequestCommands.marked(row) || OperationRequestCommands.request(row) || bundled && OperationRequestCommands.legacy(row)) {
                val project=input.optString("projectId")
                return bundled && OperationRequestSources.uuid(project) && grant(OperationRequestWorkspaces.PREFIX+project) &&
                    (!OperationRequestCommands.marked(row) || OperationRequestCommands.valid(input) && runCatching {OperationRequestCommands.target(row)}.isSuccess)
            }
            if(OperationWorkOrderCommands.marked(row) || OperationWorkOrderCommands.request(row) || bundled && OperationWorkOrderCommands.legacy(row)) {
                val project=input.optString("projectId")
                return bundled && OperationWorkOrderSources.uuid(project) && grant(OperationWorkOrderWorkspaces.PREFIX+project) &&
                    (!OperationWorkOrderCommands.legacy(row) || OperationWorkOrderLegacyOriginals.proven(row)) && (!OperationWorkOrderCommands.marked(row) || OperationWorkOrderCommands.valid(input) && runCatching {OperationWorkOrderCommands.target(row)}.isSuccess)
            }
            if(OperationPlanCommands.legacy(row))return bundled && planLegacy(row)
            if(OperationPlanCommands.marked(row) || OperationPlanCommands.plan(row)) {
                val project=input.optString("projectId")
                return bundled && OperationPlanSources.uuid(project) && grant(OperationPlanWorkspaces.PREFIX+project) &&
                    (!OperationPlanCommands.marked(row) || OperationPlanCommands.original(input) && runCatching {OperationPlanCommands.target(row)}.isSuccess)
            }
            if(OperationHandoverCommands.marked(row) || OperationHandoverCommands.handover(row) || bundled && OperationHandoverCommands.legacy(row)) {
                val project=input.optString("projectId")
                return bundled && OperationHandoverSources.uuid(project) && grant(OperationHandoverWorkspaces.PREFIX+project) &&
                    (!OperationHandoverCommands.marked(row) || OperationHandoverCommands.original(input) && runCatching {OperationHandoverCommands.target(row)}.isSuccess)
            }
            if(CompanySettingsCommands.marked(row))return bundled && CompanySettingsCommands.settings(row) && CompanySettingsCommands.original(input) &&
                grant("settings") && CompanySettingsSources.readable(module("settings"),owner,input.optString("organizationId"),CompanySettingsCommands.target(input).id,now)
            if(CompanySettingsCommands.operation(row))return false
            if(bundled && CompanySettingsCommands.legacy(row))return grant("settings") &&
                (kind=="workflow" && row.optString("state")=="draft" && input.opt("localPreparation")==true && module("settings").opt("workflowEdit")==true ||
                    CompanySettingsSources.readable(module("settings"),owner,owner.substringAfter(':'),
                        if(kind=="workflow")"workflow:construction" else "branding",now))
            if(ProjectProcurementCommands.transition(row) && !ProjectProcurementCommands.marked(row))return false
            if(ProjectMaterialTransitionCommands.transition(row) && !ProjectMaterialTransitionCommands.marked(row))return false
            if(ProjectStageFieldCommands.field(row) && !ProjectStageFieldCommands.marked(row))return false
            if(bundled && (ProjectProcurementCommands.legacy(row) || ProjectStageFieldCommands.legacy(row) || ProjectMaterialTransitionCommands.legacy(row))) {
                // This read capability exposes the exact retained legacy form.
                // Admission, mutation, recovery and dispatch have independent
                // guards; read access never fabricates a receipt or a retry.
                val project=input.optString("projectId")
                return NativeCallUiPolicy.validConnection(project) && projectMember(project) && grant(ProjectWorkspaces.PREFIX+project) &&
                    ProjectScheduleSources.readable(module(ProjectWorkspaces.PREFIX+project),owner,project,now,true)
            }
            if(ProjectDailyReportCommands.report(row) && !ProjectDailyReportCommands.marked(row) || bundled && ProjectDailyReportCommands.legacy(row))return false
            if(ProjectStageQcCommands.qc(row) && !ProjectStageQcCommands.marked(row))return false
            if(ProjectStageLifecycleCommands.lifecycle(row) && !ProjectStageLifecycleCommands.marked(row))return false
            if(ProjectMarketplaceRequestCommands.marketplace(row) && !ProjectMarketplaceRequestCommands.marked(row))return false
            if(CutlistLocalDrafts.marked(row))return bundled && CutlistLocalDrafts.valid(row) && cutlistCapability("cutlistCreate")
            return when(kind) {
                "quote" -> contact()
                "sft" -> if(bundled) {
                    val id=input.optString("id")
                    NativeCallUiPolicy.validConnection(id) && grant(QuotationWorkspaces.PREFIX+id) &&
                        QuotationEdits.allowed(module(QuotationWorkspaces.PREFIX+id),owner,id,input.optLong("version"),now,true,false)
                } else contact() || permitted("quotations","/dashboard/quotations")
                "conditions","custom-brand","interior-line","interior-package" -> {
                    val id=input.optString("id")
                    QuotationCommands.valid(kind,input) &&
                        grant(QuotationWorkspaces.PREFIX+id) &&
                        QuotationEdits.allowed(module(QuotationWorkspaces.PREFIX+id),owner,id,input.optLong("version"),now,false,false) &&
                        QuotationCommands.allowed(kind,module(QuotationWorkspaces.PREFIX+id).getJSONObject("quotationAccess").optJSONObject("quotationActions")?:JSONObject())
                }
                "operation" -> OperationCommands.valid(input) && grant(OperationWorkspaces.definition(input.getString("action")).name(input.getJSONObject("input").getString("id")))
                "boq" -> permitted("boq","/dashboard/execution/boq")
                "cutlist" -> if(bundled) {
                    val draft=input.has("cutlistParent")
                    val id=input.optString(if(draft)"cutlistParent" else "id")
                    grant("cutlist") && when {
                        draft -> !input.has("id") && id in editableCutlists
                        input.has("id") && row.optString("state")!="done" -> id in editableCutlists
                        input.has("id") -> true
                        else -> cutlistCapability("cutlistCreate")
                    }
                } else hosted("/dashboard/execution/interior") || hosted("/dashboard/execution/cutlist")
                "defaults" -> if(bundled)cutlistCapability("cutlistEdit") else
                    hosted("/dashboard/execution/interior") || hosted("/dashboard/execution/cutlist")
                "crm" -> (!bundled || currentLead(input.optString("id")) && input.optString("action") in setOf("stage","assign")) &&
                    permitted("leads","/dashboard/crm/leads")
                "project" -> (!bundled || currentLead(input.optString("leadId"))) && permitted("leads","/dashboard/crm/leads") &&
                    (permitted("projects","/dashboard/projects") || (!bundled && hosted("/dashboard/site-projects")))
                "site" -> if(bundled) {
                    val project=input.optString("projectId")
                    NativeCallUiPolicy.validConnection(project) && projectMember(project) &&
                        if(ReviewedProjectRole.marked(row) || ReviewedProjectRole.supported(row)) {
                            val header=module(ProjectWorkspaces.PREFIX+project)
                            val current=header.optJSONObject("projectAccess")
                            // The role writer is more privileged than a general project reader.
                            grant(ProjectWorkspaces.PREFIX+project) &&
                                ProjectScheduleSources.readable(header,owner,project,now,true) &&
                                current?.optJSONObject("permissions")?.opt("team")==true &&
                                current?.opt("manageSite")==true &&
                                (ReviewedProjectRole.valid(row) || !ReviewedProjectRole.marked(row) && row.optString("state")=="draft")
                        } else if(ProjectProcurementCommands.marked(row)) {
                            ProjectProcurementCommands.original(input) && grant(ProjectWorkspaces.PREFIX+project) &&
                                ProjectScheduleSources.readable(module(ProjectWorkspaces.PREFIX+project),owner,project,now,true)
                        } else if(ReviewedProcurement.marked(row)) {
                            ReviewedProcurement.valid(row) && grant(ProjectWorkspaces.PREFIX+project) &&
                                ProjectScheduleSources.readable(module(ProjectWorkspaces.PREFIX+project),owner,project,now,true)
                        } else if(ProjectMaterialTransitionCommands.marked(row)) {
                            ProjectMaterialTransitionCommands.original(input) && grant(ProjectWorkspaces.PREFIX+project) &&
                                ProjectScheduleSources.readable(module(ProjectWorkspaces.PREFIX+project),owner,project,now,true)
                        } else if(ProjectStageFieldCommands.marked(row)) {
                            ProjectStageFieldCommands.original(input) && grant(ProjectWorkspaces.PREFIX+project) &&
                                ProjectScheduleSources.readable(module(ProjectWorkspaces.PREFIX+project),owner,project,now,true)
                        } else if(ProjectDailyReportCommands.marked(row)) {
                            ProjectDailyReportCommands.valid(input) && grant(ProjectWorkspaces.PREFIX+project) &&
                                ProjectScheduleSources.readable(module(ProjectWorkspaces.PREFIX+project),owner,project,now,true)
                        } else if(ProjectStageQcCommands.marked(row)) {
                            ProjectStageQcCommands.valid(input) && grant(ProjectWorkspaces.PREFIX+project) &&
                                ProjectScheduleSources.readable(module(ProjectWorkspaces.PREFIX+project),owner,project,now,true)
                        } else if(ProjectMarketplaceRequestCommands.marked(row)) {
                            ProjectMarketplaceRequestCommands.valid(input) && grant(ProjectWorkspaces.PREFIX+project) &&
                                ProjectScheduleSources.readable(module(ProjectWorkspaces.PREFIX+project),owner,project,now,true)
                        } else if(ProjectStageLifecycleCommands.marked(row)) {
                            ProjectStageLifecycleCommands.valid(input) && grant(ProjectWorkspaces.PREFIX+project) &&
                                ProjectScheduleSources.readable(module(ProjectWorkspaces.PREFIX+project),owner,project,now,true)
                        } else if(ProjectGateCommands.marked(row)) {
                            ProjectGateCommands.valid(input) && grant(ProjectWorkspaces.PREFIX+project) &&
                                ProjectScheduleSources.readable(module(ProjectWorkspaces.PREFIX+project),owner,project,now,true)
                        } else if(ProjectScheduleCommands.marked(row)) {
                            ProjectScheduleCommands.valid(input) && grant(ProjectWorkspaces.PREFIX+project) &&
                                (if(ProjectScheduleDrafts.receiptReady(row))ProjectScheduleSources.readable(module(ProjectWorkspaces.PREFIX+project),owner,project,now,true)
                                else ProjectScheduleSources.grant(module(ProjectWorkspaces.PREFIX+project),owner,project,
                                    ProjectScheduleCommands.target(input).id,now,true)!=null)
                        } else (grant("sites") || grant(ProjectWorkspaces.PREFIX+project))
                } else hosted("/dashboard/projects") || hosted("/dashboard/site-projects")
                "finance" -> if(input.optString("action")=="receipt_draft") {
                    val id=input.optString("contract_id")
                    if(row.optString("state")!="draft" || !bundled || !grant("payments") ||
                        !NativeCallUiPolicy.validConnection(id))return false
                    val ids=module("payments").optJSONArray("draftContractIds")?:return false
                    (0 until ids.length()).any { ids.optString(it)==id }
                } else permitted("finance","/dashboard/finance")
                "bill" -> when(input.optString("kind")) {
                    "sales_invoice" -> permitted("finance","/dashboard/finance")
                    "purchase_bill" -> permitted("expenses","/dashboard/finance")
                    else -> false
                }
                "workflow" -> if(bundled || input.opt("localPreparation")==true) {
                    bundled && row.optString("state")=="draft" && grant("settings") &&
                        module("settings").opt("workflowEdit")==true
                } else hosted("/dashboard/settings")
                "media" -> line(input.optString("connectionId"))
                "record" -> when(input.optString("section")) {
                    "operation_create" -> bundled && OperationCreation.valid(row) && grant("operations") &&
                        projectMember(OperationCreation.project(row)) &&
                        OperationCreation.allowed(module("operations"),row)
                    "lead" -> permitted("leads","/dashboard/crm/leads")
                    "operations" -> (!bundled || input.optJSONObject("values")?.optString("action") !in setOf(OperationWorkspaces.ACTION,OperationWorkspaces.NOTE,OperationWorkspaces.TASK_PROGRESS,"save_project_milestones")) &&
                        permitted("operations","/dashboard/operations")
                    "notification_preferences" -> bundled && grant("settings") &&
                        module("settings").opt("notificationOwner")==owner && input.opt("owner")==owner &&
                        row.opt("state")=="draft" && !row.has("file") && input.optJSONObject("configuration")!=null
                    "branding" -> permitted("settings","/dashboard/settings")
                    "attendance" -> {
                        val id=input.optString("employeeId")
                        val state=row.optString("state")
                        if(state!="draft" && (state !in setOf("pending","sending","review","done") ||
                            !NativeCallUiPolicy.validConnection(input.optString("token")) ||
                            input.optString("token")!=input.optString("confirmedToken")))return false
                        if(!bundled || !grant("employees") ||
                            !NativeCallUiPolicy.validConnection(id))return false
                        val ids=module("employees").optJSONArray("employeeIds")?:return false
                        (0 until ids.length()).any { ids.optString(it)==id }
                    }
                    "proof" -> permitted("payments","/dashboard/finance")
                    // Catalog forms still use hosted pages. Their independent
                    // workspace grant cannot extend any bundled module grant.
                    "catalog" -> hosted("/dashboard/catalog")
                    else -> false
                }
                else -> false
            }
        }

        fun route(uri:Uri):Boolean {
            if(uri.encodedPath==QuotationRuntime.PATH)return contact()
            val name=ModuleRuntime.module(uri,true)
            if(bundled && name==OperationStockWorkspaces.CHOOSER)return OperationStockWorkspaces.directoryReadable(module(OperationStockWorkspaces.DIRECTORY),owner,now)
            if(bundled && name==OperationInspectionWorkspaces.DIRECTORY)return OperationInspectionWorkspaces.directoryReadable(module(name),owner,now)
            if(bundled && name in setOf(OperationSnagWorkspaces.DIRECTORY,OperationSnagWorkspaces.CHOOSER))return OperationSnagWorkspaces.directoryReadable(module(OperationSnagWorkspaces.DIRECTORY),owner,now)
            if(bundled && name!=null && OperationStructureWorkspaces.directoryEntity(name)!=null)return OperationStructureWorkspaces.directoryReadable(module(name),owner,OperationStructureWorkspaces.directoryEntity(name)!!,now)
            if(bundled && name==OperationPlanWorkspaces.CHOOSER)return OperationPlanWorkspaces.directoryReadable(module(OperationPlanWorkspaces.DIRECTORY),owner,now)
            if(bundled && name==OperationHandoverWorkspaces.CHOOSER)return OperationHandoverWorkspaces.directoryReadable(module(OperationHandoverWorkspaces.DIRECTORY),owner,now)
            if(bundled && name==OperationRequestWorkspaces.CHOOSER)return OperationRequestWorkspaces.directoryReadable(module(OperationRequestWorkspaces.DIRECTORY),owner,now)
            if(bundled && name==OperationWorkOrderWorkspaces.CHOOSER)return OperationWorkOrderWorkspaces.directoryReadable(module(OperationWorkOrderWorkspaces.DIRECTORY),owner,now)
            if(bundled && name!=null)return grant(name) && (OperationWorkspaces.id(name)==null || OperationWorkspaces.permits(module(name),uri,owner))
            val path=uri.encodedPath.orEmpty()
            if(bundled && (uri.encodedPath==OperationAdminSources.RECOVERY_PATH || OperationAdminSources.routeFamily(uri) || OperationSnagWorkspaces.routeFamily(uri) || OperationStockWorkspaces.routeFamily(uri) || uri.encodedPath==OperationStockBalances.PATH || OperationInspectionWorkspaces.routeFamily(uri) || OperationStructureWorkspaces.routeFamily(uri) || OperationWorkspaces.routeFamily(uri) || OperationWorkOrderWorkspaces.routeFamily(uri) || OperationRequestWorkspaces.routeFamily(uri) || OperationPlanWorkspaces.routeFamily(uri) || OperationHandoverWorkspaces.routeFamily(uri)))return false
            if(!path.startsWith("/dashboard/") && path!="/dashboard")return false
            if(path=="/dashboard")return if(bundled)grant("dashboard") else hosted(path)
            val roots=listOf("/dashboard/catalog","/dashboard/settings","/dashboard/finance",
                "/dashboard/projects","/dashboard/site-projects","/dashboard/quotations",
                "/dashboard/execution/interior","/dashboard/execution/cutlist",
                "/dashboard/execution/boq","/dashboard/crm/leads","/dashboard/operations","/dashboard/whatsapp")
            val root=roots.firstOrNull { path==it || path.startsWith("$it/") }
            if(root!=null)return hosted(root)
            return path.startsWith("/dashboard/billing/") && hosted("/dashboard/finance")
        }
    }

    fun policy(c:Context,owner:String,menu:String):Policy {
        val base="editor:$owner:$menu:quotation-options"
        return Policy(owner,menu,LocalWork.session(c),System.currentTimeMillis(),ModuleRuntime.enabled(c),
            { name ->
                val key="$base:module:$name"
                val header=LocalWork.header(c,key)
                // Older encrypted projects have no membership index. Keep them
                // readable until a new authorized snapshot builds the index.
                if(name=="cutlist" && header.optBoolean("cutlistEdit") && !header.has("directoryIds"))
                    RecordStore.moduleHeader(LocalWork.read(c,key),false){error("Expected inline project list")}
                else header
            },
            { LocalWork.bytes(c,base)?.let { RecordStore.data(JSONObject(String(it,Charsets.UTF_8))) } ?: JSONObject() },
            { LocalWork.workspaceGrant(c) },
            { line -> ChatAccess.allowed(c,owner,line) },
            { project -> ProjectWorkspaces.member(c,base,owner,project) },
            { lead -> LeadWorkspaces.member(c,base,owner,lead) },
            { revision -> QuotationWorkspaces.member(c,base,owner,revision) },
            { id,grant -> OperationWorkspaces.member(c,base,owner,id,grant) }).also {policy->
                policy.bindPlanLegacy { row -> runCatching {OperationPlanLegacyOriginals.references(c,owner,menu,menu,JSONObject().put("rows",JSONArray().put(row))).size==1}.getOrDefault(false) }
                policy.bindSnagLegacy { row -> runCatching {OperationSnagLegacyOriginals.references(c,owner,menu,menu,JSONObject().put("rows",JSONArray().put(row))).size==1}.getOrDefault(false) }
            }
    }

    fun visible(rows:JSONArray,allows:(JSONObject)->Boolean)=JSONArray((0 until rows.length())
        .map {rows.getJSONObject(it)}.filter(allows))

    fun merge(old:JSONArray,submitted:JSONArray,allows:(JSONObject)->Boolean):JSONArray {
        require(old.length()<=250 && submitted.length()<=250)
        val prior=(0 until old.length()).map { old.getJSONObject(it) }
        val incoming=(0 until submitted.length()).map { submitted.getJSONObject(it) }
        require(prior.map { it.getString("key") }.distinct().size==prior.size)
        require(incoming.map { it.getString("key") }.distinct().size==incoming.size)
        val hidden=prior.filterNot(allows).map { it.getString("key") }.toSet()
        require(incoming.all { it.getString("key") !in hidden && allows(it) })
        val replacements=incoming.associateBy {it.getString("key")}.toMutableMap()
        val result=JSONArray()
        for(row in prior) {
            val id=row.getString("key")
            if(id in hidden)result.put(row)
            else replacements.remove(id)?.let { result.put(it) }
        }
        replacements.values.forEach { result.put(it) }
        require(result.length()<=250)
        return result
    }
}
