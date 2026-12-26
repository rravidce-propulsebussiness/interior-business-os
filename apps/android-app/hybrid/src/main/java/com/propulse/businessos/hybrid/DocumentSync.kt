package com.propulse.businessos.hybrid

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/** Foreground and background use the same encrypted, versioned queue. The
 * durable claim precedes I/O, so a lost response cannot replay a creation. */
internal object DocumentSync {
    @Volatile var visible=false
    private var receiptScope=""
    private var receiptAfter=""
    private var receiptCheckedAt=-60000L
    private var receiptRequested=""
    private val receiptWake=StageReceiptWake {work->Edits.network.execute(work)}
    private val supported=setOf("boq","cutlist","defaults","quote","sft","crm")
    private val policyKinds=setOf("record","cutlist","defaults")
    private fun needsPolicy(row:JSONObject)=siteReceiptKind(row)!=null || row.optString("kind") in policyKinds || ReviewedProcurement.marked(row)
    private fun eligible(c:Context,owner:String,menu:String,row:JSONObject):Boolean =
        (!(ReviewedProcurement.marked(row) || OperationCreation.marked(row) || OperationSnagCommands.marked(row) || OperationStockCommands.marked(row) || OperationInspectionCommands.marked(row) || OperationStructureCommands.marked(row) || OperationPlanCommands.marked(row) || OperationHandoverCommands.marked(row) || OperationWorkOrderCommands.marked(row) || OperationRequestCommands.marked(row)) || ModuleRuntime.enabled(c)) &&
            (!needsPolicy(row) || PhoneSync.enabled(c,owner) && EditorAccess.policy(c,owner,menu).allows(row))
    private val automatic=setOf("gate_add","upload","survey","schedule","curing","plan","drawing","materials")
    fun siteReceiptKind(row:JSONObject):String? {
        if(row.optString("kind")!="site")return null
        if(ReviewedProjectRole.marked(row))return "project-role"
        return when(row.optJSONObject("input")?.optString("operation")){
            "plan","curing" -> "project-curing"
            "materials" -> "project-material-request"
            else -> null
        }
    }

    fun siteAcknowledged(row:JSONObject,result:JSONObject):Boolean {
        val input=row.optJSONObject("input")?:return false
        val project=input.optString("projectId")
        if(result.opt("ok")!=true || !NativeCallUiPolicy.validConnection(project) ||
            !NativeCallUiPolicy.validConnection(row.optString("key")) ||
            result.opt("projectId")!=project || result.opt("submissionId")!=row.opt("key") ||
            result.opt("operation")!=input.opt("operation"))return false
        return when(siteReceiptKind(row)){
            "project-role" -> ReviewedProjectRole.valid(row) && ProjectRoleCommands.receipt(input,row.getString("key"),result)
            "project-curing" -> NativeCallUiPolicy.validConnection(result.optString("id"))
            "project-material-request" -> {
                val target=input.optJSONObject("target")?:return false
                val ids=result.optJSONArray("materialIds")?:return false
                val items=runCatching { JSONArray(input.getJSONObject("values").getString("items")) }.getOrNull()?:return false
                val unique=mutableSetOf<String>()
                NativeCallUiPolicy.validConnection(target.optString("stageId")) &&
                    result.opt("stageId")==target.opt("stageId") && target.opt("index") is Int &&
                    result.opt("index")==target.opt("index") && ids.length()>0 && ids.length()==items.length() &&
                    (0 until ids.length()).all { i -> NativeCallUiPolicy.validConnection(ids.optString(i)) && unique.add(ids.optString(i)) }
            }
            else -> false
        }
    }

    fun ready(row:JSONObject):Boolean {
        if(row.has("recovery"))return false
        if(CutlistLocalDrafts.marked(row))return false
        if(row.optString("state")!="pending")return false
        if(ReviewedProjectRole.marked(row) || ReviewedProjectRole.supported(row))return ReviewedProjectRole.ready(row)
        if(OperationStockCommands.marked(row))return OperationStockDrafts.ready(row)
        if(OperationStockCommands.stock(row) || OperationStockCommands.legacy(row))return false
        if(OperationInspectionCommands.marked(row))return OperationInspectionDrafts.ready(row)
        if(OperationSnagCommands.marked(row))return OperationSnagDrafts.ready(row)
        if(OperationInspectionCommands.inspection(row) || OperationInspectionCommands.legacy(row))return false
        if(OperationAdminSources.legacy(row))return false
        if(OperationSnagCommands.snag(row) || OperationSnagCommands.legacy(row))return false
        if(OperationStructureCommands.marked(row))return OperationStructureDrafts.ready(row)
        if(OperationStructureCommands.structure(row) || OperationStructureCommands.legacy(row))return false
        if(OperationPlanCommands.marked(row))return OperationPlanDrafts.ready(row)
        if(OperationHandoverCommands.marked(row))return OperationHandoverDrafts.ready(row)
        if(OperationPlanCommands.plan(row) || OperationPlanCommands.legacy(row))return false
        if(OperationHandoverCommands.handover(row) || OperationHandoverCommands.legacy(row))return false
        if(OperationRequestCommands.marked(row))return OperationRequestDrafts.ready(row)
        if(OperationWorkOrderCommands.marked(row))return OperationWorkOrderDrafts.ready(row)
        if(OperationRequestCommands.request(row) || OperationRequestCommands.legacy(row))return false
        if(OperationWorkOrderCommands.request(row) || OperationWorkOrderCommands.legacy(row))return false
        if(OperationCreation.supported(row) || OperationCreation.marked(row))return OperationCreation.ready(row)
        if(ProjectProcurementCommands.marked(row))return ProjectProcurementDrafts.ready(row)
        if(ProjectProcurementCommands.transition(row) || ProjectProcurementCommands.legacy(row))return false
        if(ReviewedProcurement.marked(row))return ReviewedProcurement.ready(row)
        if(CompanySettingsCommands.marked(row))return CompanySettingsDrafts.ready(row)
        if(CompanySettingsCommands.operation(row))return false
        if(ProjectMaterialTransitionCommands.marked(row))return ProjectMaterialTransitionDrafts.ready(row)
        if(ProjectStageFieldCommands.marked(row))return ProjectStageFieldDrafts.ready(row)
        if(ProjectDailyReportCommands.marked(row))return ProjectDailyReportDrafts.ready(row)
        if(ProjectStageQcCommands.marked(row))return ProjectStageQcDrafts.ready(row)
        if(ProjectMarketplaceRequestCommands.marked(row))return ProjectMarketplaceRequestDrafts.ready(row)
        if(ProjectStageLifecycleCommands.marked(row))return ProjectStageLifecycleDrafts.ready(row)
        if(ProjectGateCommands.marked(row))return ProjectGateDrafts.ready(row)
        if(ProjectScheduleCommands.marked(row))return ProjectScheduleDrafts.ready(row)
        if(row.optString("kind") in QuotationCommands.kinds)return QuotationDrafts.ready(row)
        if(row.optString("kind")=="operation")return OperationDrafts.ready(row)
        val input=row.optJSONObject("input") ?: return false
        if(row.optString("kind")=="project")return !row.has("file") &&
            NativeCallUiPolicy.validConnection(row.optString("key")) &&
            input.keys().asSequence().toSet()==setOf("leadId","version") &&
            NativeCallUiPolicy.validConnection(input.optString("leadId")) &&
            input.opt("version") is Int && input.optInt("version")>0
        if(row.optString("kind")=="record")return !row.has("file") &&
            input.optString("section")=="attendance" && NativeCallUiPolicy.validConnection(input.optString("token")) &&
            input.optString("confirmedToken")==input.optString("token")
        if(row.optString("kind")!="site")return row.optString("kind") in supported && !row.has("file")
        if(!NativeCallUiPolicy.validConnection(input.optString("projectId")))return false
        val op=input.optString("operation")
        if(row.has("file") && op !in setOf("upload","curing","work","drawing"))return false
        return op in automatic || (op=="work" && input.optJSONObject("values")?.optString("action") in setOf("start","pause","resume","measure"))
    }
    fun next(rows:JSONArray,excluded:Set<String> = emptySet(),canWrite:(JSONObject)->Boolean={true},
             canLink:(JSONObject)->Boolean={true}):JSONObject? = nextIndependent(rows,excluded,canWrite,{false},canLink)
    fun nextIndependent(rows:JSONArray,excluded:Set<String> = emptySet(),canWrite:(JSONObject)->Boolean={true},
                        independentReport:(JSONObject)->Boolean={false},canLink:(JSONObject)->Boolean={true}):JSONObject? {
        val list=(0 until rows.length()).map { rows.getJSONObject(it) }
        val heldLeads=list.filter { it.optString("kind")=="project" && it.optString("state") in setOf("review","sending") }
            .map { it.optJSONObject("input")?.optString("leadId") }.toMutableSet()
        val blocked=list.filter { it.optString("kind")=="site" && it.optString("state") in setOf("review","sending") }
            .map { it.optJSONObject("input")?.optString("projectId") }.toMutableSet()
        val independent=list.filter {ProjectDailyReportCommands.marked(it) && ProjectDailyReportCommands.report(it) &&
            ProjectDailyReportCommands.valid(it.getJSONObject("input")) && runCatching {independentReport(it)}.getOrDefault(false)}.map {it.getString("key")}.toSet()
        val dependent=list.filter {it.optString("kind")=="site" && it.optString("state") in setOf("review","sending") && it.optString("key") !in independent}
            .map {it.optJSONObject("input")?.optString("projectId")}.toMutableSet()
        val revisions=list.filter {it.optString("kind") in QuotationCommands.revisionKinds && it.optString("state") in setOf("review","sending")}
            .map {it.optJSONObject("input")?.optString("id")}.toSet()
        val heldCreations=list.filter {it.optString("state") in setOf("review","sending")}
            .mapNotNull(OperationCreation::lane).toMutableSet()
        val milestones=list.filter {it.optString("state")!="done"}.mapNotNull {row->
            OperationCommands.target(row)?.let {it to row.getString("key")}
        }
        for(row in list){
            if(row.optString("key") in excluded)continue
            if(!canWrite(row))continue
            if(row.optString("kind")=="operation" && milestones.any {
                it.first==OperationCommands.target(row) && it.second!=row.optString("key")
            })continue
            if(row.optString("kind") in QuotationCommands.revisionKinds && row.optString("state")=="pending" &&
                row.optJSONObject("input")?.optString("id") in revisions)continue
            // Request drafts prove every dependency against encrypted original
            // sources at claim time. The generic project lane cannot collapse
            // distinct local creation identities into one preparation.
            if(OperationStockCommands.marked(row) && ready(row))return row
            if(OperationInspectionCommands.marked(row) && ready(row))return row
            if(OperationSnagCommands.marked(row) && ready(row))return row
            if(OperationStructureCommands.marked(row) && ready(row))return row
            if(OperationPlanCommands.marked(row) && ready(row))return row
            if(OperationHandoverCommands.marked(row) && ready(row))return row
            if(OperationRequestCommands.marked(row) && ready(row))return row
            if(OperationWorkOrderCommands.marked(row) && ready(row))return row
            if(row.optString("kind")=="site" && row.optString("state")=="pending"){
                val project=row.optJSONObject("input")?.optString("projectId")
                // Reports append independent observations. Only proven native
                // reports can bypass another proven report; all other project
                // dependencies keep the original project-wide interlock.
                if(row.optString("key") in independent) {if(project in dependent)continue}
                else {dependent.add(project);if(!blocked.add(project))continue}
            }
            if(!ready(row))continue
            if(OperationCreation.marked(row) && !heldCreations.add(requireNotNull(OperationCreation.lane(row))))continue
            if(row.optString("kind")=="project" &&
                (!heldLeads.add(row.getJSONObject("input").getString("leadId")) || !canLink(row)))continue
            return row
        }
        return null
    }
    fun hasPending(rows:JSONArray)=next(rows)!=null || (0 until rows.length()).any {ProjectDailyReportDrafts.ready(rows.getJSONObject(it))}

    fun receiptCandidates(rows:JSONArray,after:String="",limit:Int=4):List<JSONObject> {
        require(limit in 1..4)
        val eligible=(0 until rows.length()).map {rows.getJSONObject(it)}.filter { SiteReceiptRecovery.ready(it) || OperationSnagDrafts.receiptReady(it) || OperationStockDrafts.receiptReady(it) || OperationInspectionDrafts.receiptReady(it) || OperationStructureDrafts.receiptReady(it) || OperationPlanDrafts.receiptReady(it) || OperationHandoverDrafts.receiptReady(it) || OperationWorkOrderDrafts.receiptReady(it) || OperationRequestDrafts.receiptReady(it) || CompanySettingsDrafts.receiptReady(it) || ProjectScheduleDrafts.receiptReady(it) || ProjectGateDrafts.receiptReady(it) || ProjectStageLifecycleDrafts.receiptReady(it) || ProjectProcurementDrafts.receiptReady(it) || ProjectMaterialTransitionDrafts.receiptReady(it) || ProjectMarketplaceRequestDrafts.receiptReady(it) || ProjectStageQcDrafts.receiptReady(it) || ProjectStageFieldDrafts.receiptReady(it) || ProjectDailyReportDrafts.receiptReady(it)}.sortedBy {it.getString("key")}
        if(eligible.isEmpty())return emptyList()
        val start=(eligible.indexOfFirst {it.getString("key")==after}+1)%eligible.size
        return (0 until minOf(limit,eligible.size)).map {eligible[(start+it)%eligible.size]}
    }
    @Synchronized fun requestReceipt(scope:String,operation:String) {
        require(scope.startsWith("editor:") && NativeCallUiPolicy.validConnection(operation))
        if(receiptScope!=scope) {receiptScope=scope;receiptAfter=""}
        receiptRequested=operation;receiptCheckedAt=-60000L
    }
    fun wakeReceipt(c:Context,owner:String,menu:String,operation:String,original:JSONObject) {
        val scope=EditorRecovery.store(owner,menu);val session=LocalWork.session(c)
        val input=EditorRecovery.fingerprint(original.getJSONObject("input"))
        val settings=CompanySettingsCommands.marked(original);val procurement=ProjectProcurementCommands.marked(original);val material=ProjectMaterialTransitionCommands.marked(original);val marketplace=ProjectMarketplaceRequestCommands.marked(original);val qc=ProjectStageQcCommands.marked(original);val daily=ProjectDailyReportCommands.marked(original);val field=ProjectStageFieldCommands.marked(original)
        require(settings || procurement || material || field || daily || qc || marketplace || ProjectStageLifecycleCommands.marked(original))
        val marker=if(settings)"companySettings" else if(procurement)"projectProcurement" else if(material)"projectMaterialTransition" else if(field)"projectStageField" else if(daily)"projectDailyReport" else if(qc)"projectStageQc" else if(marketplace)"projectMarketplaceRequest" else "projectStageLifecycle"
        val epoch=original.getJSONObject(marker).getString("epoch")
        fun current()=!visible && ModuleRuntime.enabled(c) && EditorRecovery.current(c,owner,menu) &&
            LocalWork.session(c)==session && PhoneSync.enabled(c,owner)
        receiptWake.request("$scope:$operation",::current) {
            // The phase may have moved sending -> review during the active
            // network pass, but the source and immutable command must match.
            val retained=runCatching {LocalWork.io.submit<Boolean> {
                if(!current())false else {
                    val row=(if(settings)CompanySettingsDrafts.prepareReceipt(c,owner,menu,operation)
                        else if(procurement)ProjectProcurementDrafts.prepareReceipt(c,owner,menu,operation)
                        else if(material)ProjectMaterialTransitionDrafts.prepareReceipt(c,owner,menu,operation)
                        else if(field)ProjectStageFieldDrafts.prepareReceipt(c,owner,menu,operation)
                        else if(daily)ProjectDailyReportDrafts.prepareReceipt(c,owner,menu,operation)
                        else if(qc)ProjectStageQcDrafts.prepareReceipt(c,owner,menu,operation)
                        else if(marketplace)ProjectMarketplaceRequestDrafts.prepareReceipt(c,owner,menu,operation)
                        else ProjectStageLifecycleDrafts.prepareReceipt(c,owner,menu,operation)).getJSONObject("row")
                    row.getJSONObject(marker).getString("epoch")==epoch &&
                        EditorRecovery.fingerprint(row.getJSONObject("input"))==input
                }
            }.get()}.getOrDefault(false)
            if(retained && current()) {
                requestReceipt(scope,operation)
                runCatching {drain(c,::current)}
            }
        }
    }
    /** An explicit request receipt wake performs this one read and its guarded
     * reconciliation. It never invokes the generic outbox drain. */
    fun wakeOperationRequestReceipt(c:Context,owner:String,menu:String,operation:String,original:JSONObject) {
        val app=c.applicationContext;val session=LocalWork.session(app);val input=EditorRecovery.fingerprint(original.getJSONObject("input"))
        val epoch=original.getJSONObject("operationRequest").getString("epoch")
        fun current()=ModuleRuntime.enabled(app) && EditorRecovery.current(app,owner,menu) && LocalWork.session(app)==session && PhoneSync.enabled(app,owner) && SavedWebsite.connected(app)
        receiptWake.request("${EditorRecovery.store(owner,menu)}:request:$operation",::current) {
            runCatching {
                val prepared=LocalWork.io.submit<JSONObject> {
                    require(current());OperationRequestDrafts.prepareReceipt(app,owner,menu,operation).also {ticket->
                        val row=ticket.getJSONObject("row");require(row.getJSONObject("operationRequest").getString("epoch")==epoch && EditorRecovery.fingerprint(row.getJSONObject("input"))==input)
                    }
                }.get()
                fun eligible()=current() && LocalWork.io.submit<Boolean> {
                    runCatching {OperationRequestDrafts.prepareReceipt(app,owner,menu,operation).getString("receiptProof")==prepared.getString("receiptProof")}.getOrDefault(false)
                }.get()
                require(eligible());val result=NativeCallApi(app,"").operationRequest(owner,prepared.getJSONObject("row").getJSONObject("input"),operation,true,::eligible)
                val checked=LocalWork.io.submit<JSONObject> {
                    require(current());OperationRequestDrafts.reconcile(app,owner,menu,operation,prepared.getString("receiptProof"),result)
                }.get()
                if(checked.opt("acknowledged")==true && current())ModuleRuntime.operationRequestChanged(app,owner,menu,checked.getString("projectId"))
            }
        }
    }
    fun wakeOperationWorkOrderReceipt(c:Context,owner:String,menu:String,operation:String,original:JSONObject) {
        val app=c.applicationContext;val session=LocalWork.session(app);val input=EditorRecovery.fingerprint(original.getJSONObject("input"))
        val epoch=original.getJSONObject("operationWorkOrder").getString("epoch")
        fun current()=ModuleRuntime.enabled(app) && EditorRecovery.current(app,owner,menu) && LocalWork.session(app)==session && PhoneSync.enabled(app,owner) && SavedWebsite.connected(app)
        receiptWake.request("${EditorRecovery.store(owner,menu)}:request:$operation",::current) {
            runCatching {
                val prepared=LocalWork.io.submit<JSONObject> {
                    require(current());OperationWorkOrderDrafts.prepareReceipt(app,owner,menu,operation).also {ticket->
                        val row=ticket.getJSONObject("row");require(row.getJSONObject("operationWorkOrder").getString("epoch")==epoch && EditorRecovery.fingerprint(row.getJSONObject("input"))==input)
                    }
                }.get()
                fun eligible()=current() && LocalWork.io.submit<Boolean> {
                    runCatching {OperationWorkOrderDrafts.prepareReceipt(app,owner,menu,operation).getString("receiptProof")==prepared.getString("receiptProof")}.getOrDefault(false)
                }.get()
                require(eligible());val result=NativeCallApi(app,"").operationWorkOrder(owner,prepared.getJSONObject("row").getJSONObject("input"),operation,true,::eligible)
                val checked=LocalWork.io.submit<JSONObject> {
                    require(current());OperationWorkOrderDrafts.reconcile(app,owner,menu,operation,prepared.getString("receiptProof"),result)
                }.get()
                if(checked.opt("acknowledged")==true && current())ModuleRuntime.operationWorkOrderChanged(app,owner,menu,checked.getString("projectId"))
            }
        }
    }
    fun wakeOperationStockReceipt(c:Context,owner:String,menu:String,operation:String,original:JSONObject) {
        val app=c.applicationContext;val session=LocalWork.session(app);val input=EditorRecovery.fingerprint(original.getJSONObject("input"))
        val epoch=original.getJSONObject("operationStock").getString("epoch")
        fun current()=ModuleRuntime.enabled(app) && EditorRecovery.current(app,owner,menu) && LocalWork.session(app)==session && PhoneSync.enabled(app,owner) && SavedWebsite.connected(app)
        receiptWake.request("${EditorRecovery.store(owner,menu)}:stock:$operation",::current) {
            runCatching {
                val prepared=LocalWork.io.submit<JSONObject> {
                    require(current());OperationStockDrafts.prepareReceipt(app,owner,menu,operation).also {ticket->
                        val row=ticket.getJSONObject("row");require(row.getJSONObject("operationStock").getString("epoch")==epoch && EditorRecovery.fingerprint(row.getJSONObject("input"))==input)
                    }
                }.get()
                fun eligible()=current() && LocalWork.io.submit<Boolean> {
                    runCatching {OperationStockDrafts.prepareReceipt(app,owner,menu,operation).getString("receiptProof")==prepared.getString("receiptProof")}.getOrDefault(false)
                }.get()
                require(eligible());val result=NativeCallApi(app,"").operationStock(owner,prepared.getJSONObject("row").getJSONObject("input"),operation,true,::eligible)
                val checked=LocalWork.io.submit<JSONObject> {
                    require(current());OperationStockDrafts.reconcile(app,owner,menu,operation,prepared.getString("receiptProof"),result)
                }.get()
                if(checked.opt("acknowledged")==true && current())ModuleRuntime.operationStockChanged(app,owner,menu,OperationStockSources.project(checked))
            }
        }
    }
    fun wakeOperationInspectionReceipt(c:Context,owner:String,menu:String,operation:String,original:JSONObject) {
        val app=c.applicationContext;val session=LocalWork.session(app);val input=EditorRecovery.fingerprint(original.getJSONObject("input"))
        val epoch=original.getJSONObject("operationInspection").getString("epoch")
        fun current()=ModuleRuntime.enabled(app) && EditorRecovery.current(app,owner,menu) && LocalWork.session(app)==session && PhoneSync.enabled(app,owner) && SavedWebsite.connected(app)
        receiptWake.request("${EditorRecovery.store(owner,menu)}:inspection:$operation",::current) {
            runCatching {
                val prepared=LocalWork.io.submit<JSONObject> {
                    require(current());OperationInspectionDrafts.prepareReceipt(app,owner,menu,operation).also {ticket->
                        val row=ticket.getJSONObject("row");require(row.getJSONObject("operationInspection").getString("epoch")==epoch && EditorRecovery.fingerprint(row.getJSONObject("input"))==input)
                    }
                }.get()
                fun eligible()=current() && LocalWork.io.submit<Boolean> {
                    runCatching {OperationInspectionDrafts.prepareReceipt(app,owner,menu,operation).getString("receiptProof")==prepared.getString("receiptProof")}.getOrDefault(false)
                }.get()
                require(eligible());val result=NativeCallApi(app,"").operationInspection(owner,prepared.getJSONObject("row").getJSONObject("input"),operation,true,::eligible)
                val checked=LocalWork.io.submit<JSONObject> {
                    require(current());OperationInspectionDrafts.reconcile(app,owner,menu,operation,prepared.getString("receiptProof"),result)
                }.get()
                if(checked.opt("acknowledged")==true && current())ModuleRuntime.operationInspectionChanged(app,owner,menu,checked.getString("projectId"))
            }
        }
    }
    fun wakeOperationSnagReceipt(c:Context,owner:String,menu:String,operation:String,original:JSONObject) {
        val app=c.applicationContext;val session=LocalWork.session(app);val input=EditorRecovery.fingerprint(original.getJSONObject("input"))
        val epoch=original.getJSONObject("operationSnag").getString("epoch")
        fun current()=ModuleRuntime.enabled(app) && EditorRecovery.current(app,owner,menu) && LocalWork.session(app)==session && PhoneSync.enabled(app,owner) && SavedWebsite.connected(app)
        receiptWake.request("${EditorRecovery.store(owner,menu)}:snag:$operation",::current) {
            runCatching {
                val prepared=LocalWork.io.submit<JSONObject> {
                    require(current());OperationSnagDrafts.prepareReceipt(app,owner,menu,operation).also {ticket->
                        val row=ticket.getJSONObject("row");require(row.getJSONObject("operationSnag").getString("epoch")==epoch && EditorRecovery.fingerprint(row.getJSONObject("input"))==input)
                    }
                }.get()
                fun eligible()=current() && LocalWork.io.submit<Boolean> {
                    runCatching {OperationSnagDrafts.prepareReceipt(app,owner,menu,operation).getString("receiptProof")==prepared.getString("receiptProof")}.getOrDefault(false)
                }.get()
                require(eligible());val result=NativeCallApi(app,"").operationSnag(owner,prepared.getJSONObject("row").getJSONObject("input"),operation,true,::eligible)
                val checked=LocalWork.io.submit<JSONObject> {
                    require(current());OperationSnagDrafts.reconcile(app,owner,menu,operation,prepared.getString("receiptProof"),result)
                }.get()
                if(checked.opt("acknowledged")==true && current())ModuleRuntime.operationSnagChanged(app,owner,menu,checked.getString("projectId"))
            }
        }
    }
    fun wakeOperationStructureReceipt(c:Context,owner:String,menu:String,operation:String,original:JSONObject) {
        val app=c.applicationContext;val session=LocalWork.session(app);val input=EditorRecovery.fingerprint(original.getJSONObject("input"))
        val epoch=original.getJSONObject("operationStructure").getString("epoch")
        fun current()=ModuleRuntime.enabled(app) && EditorRecovery.current(app,owner,menu) && LocalWork.session(app)==session && PhoneSync.enabled(app,owner) && SavedWebsite.connected(app)
        receiptWake.request("${EditorRecovery.store(owner,menu)}:structure:$operation",::current) {
            runCatching {
                val prepared=LocalWork.io.submit<JSONObject> {
                    require(current());OperationStructureDrafts.prepareReceipt(app,owner,menu,operation).also {ticket->
                        val row=ticket.getJSONObject("row");require(row.getJSONObject("operationStructure").getString("epoch")==epoch && EditorRecovery.fingerprint(row.getJSONObject("input"))==input)
                    }
                }.get()
                fun eligible()=current() && LocalWork.io.submit<Boolean> {
                    runCatching {OperationStructureDrafts.prepareReceipt(app,owner,menu,operation).getString("receiptProof")==prepared.getString("receiptProof")}.getOrDefault(false)
                }.get()
                require(eligible());val result=NativeCallApi(app,"").operationStructure(owner,prepared.getJSONObject("row").getJSONObject("input"),operation,true,::eligible)
                val checked=LocalWork.io.submit<JSONObject> {
                    require(current());OperationStructureDrafts.reconcile(app,owner,menu,operation,prepared.getString("receiptProof"),result)
                }.get()
                if(checked.opt("acknowledged")==true && current())ModuleRuntime.operationStructureChanged(app,owner,menu,checked.getString("projectId"))
            }
        }
    }
    fun wakeOperationPlanReceipt(c:Context,owner:String,menu:String,operation:String,original:JSONObject) {
        val app=c.applicationContext;val session=LocalWork.session(app);val input=EditorRecovery.fingerprint(original.getJSONObject("input"))
        val epoch=original.getJSONObject("operationPlan").getString("epoch")
        fun current()=ModuleRuntime.enabled(app) && EditorRecovery.current(app,owner,menu) && LocalWork.session(app)==session && PhoneSync.enabled(app,owner) && SavedWebsite.connected(app)
        receiptWake.request("${EditorRecovery.store(owner,menu)}:plan:$operation",::current) {
            runCatching {
                val prepared=LocalWork.io.submit<JSONObject> {
                    require(current());OperationPlanDrafts.prepareReceipt(app,owner,menu,operation).also {ticket->
                        val row=ticket.getJSONObject("row");require(row.getJSONObject("operationPlan").getString("epoch")==epoch && EditorRecovery.fingerprint(row.getJSONObject("input"))==input)
                    }
                }.get()
                fun eligible()=current() && LocalWork.io.submit<Boolean> {
                    runCatching {OperationPlanDrafts.prepareReceipt(app,owner,menu,operation).getString("receiptProof")==prepared.getString("receiptProof")}.getOrDefault(false)
                }.get()
                require(eligible());val result=NativeCallApi(app,"").operationPlan(owner,prepared.getJSONObject("row").getJSONObject("input"),operation,true,::eligible)
                val checked=LocalWork.io.submit<JSONObject> {
                    require(current());OperationPlanDrafts.reconcile(app,owner,menu,operation,prepared.getString("receiptProof"),result)
                }.get()
                if(checked.opt("acknowledged")==true && current())ModuleRuntime.operationPlanChanged(app,owner,menu,checked.getString("projectId"))
            }
        }
    }
    fun wakeOperationHandoverReceipt(c:Context,owner:String,menu:String,operation:String,original:JSONObject) {
        val app=c.applicationContext;val session=LocalWork.session(app);val input=EditorRecovery.fingerprint(original.getJSONObject("input"))
        val epoch=original.getJSONObject("operationHandover").getString("epoch")
        fun current()=ModuleRuntime.enabled(app) && EditorRecovery.current(app,owner,menu) && LocalWork.session(app)==session && PhoneSync.enabled(app,owner) && SavedWebsite.connected(app)
        receiptWake.request("${EditorRecovery.store(owner,menu)}:handover:$operation",::current) {
            runCatching {
                val prepared=LocalWork.io.submit<JSONObject> {
                    require(current());OperationHandoverDrafts.prepareReceipt(app,owner,menu,operation).also {ticket->
                        val row=ticket.getJSONObject("row");require(row.getJSONObject("operationHandover").getString("epoch")==epoch && EditorRecovery.fingerprint(row.getJSONObject("input"))==input)
                    }
                }.get()
                fun eligible()=current() && LocalWork.io.submit<Boolean> {
                    runCatching {OperationHandoverDrafts.prepareReceipt(app,owner,menu,operation).getString("receiptProof")==prepared.getString("receiptProof")}.getOrDefault(false)
                }.get()
                require(eligible());val result=NativeCallApi(app,"").operationHandover(owner,prepared.getJSONObject("row").getJSONObject("input"),operation,true,::eligible)
                val checked=LocalWork.io.submit<JSONObject> {
                    require(current());OperationHandoverDrafts.reconcile(app,owner,menu,operation,prepared.getString("receiptProof"),result)
                }.get()
                if(checked.opt("acknowledged")==true && current())ModuleRuntime.operationHandoverChanged(app,owner,menu,checked.getString("projectId"))
            }
        }
    }
    @Synchronized private fun dueReceipts(scope:String,rows:JSONArray):List<JSONObject> {
        val now=android.os.SystemClock.elapsedRealtime()
        if(receiptScope!=scope) {receiptScope=scope;receiptAfter="";receiptCheckedAt=-60000L;receiptRequested=""}
        if(now-receiptCheckedAt<60000L)return emptyList()
        receiptCheckedAt=now
        val requested=(0 until rows.length()).map {rows.getJSONObject(it)}.singleOrNull {
            it.optString("key")==receiptRequested && (OperationSnagDrafts.receiptReady(it) || OperationStockDrafts.receiptReady(it) || OperationInspectionDrafts.receiptReady(it) || OperationStructureDrafts.receiptReady(it) || OperationPlanDrafts.receiptReady(it) || OperationHandoverDrafts.receiptReady(it) || OperationWorkOrderDrafts.receiptReady(it) || OperationRequestDrafts.receiptReady(it) || CompanySettingsDrafts.receiptReady(it) || ProjectStageLifecycleDrafts.receiptReady(it) || ProjectProcurementDrafts.receiptReady(it) || ProjectMaterialTransitionDrafts.receiptReady(it) || ProjectMarketplaceRequestDrafts.receiptReady(it) || ProjectStageQcDrafts.receiptReady(it) || ProjectStageFieldDrafts.receiptReady(it) || ProjectDailyReportDrafts.receiptReady(it))
        }
        receiptRequested=""
        return (listOfNotNull(requested)+receiptCandidates(rows,receiptAfter)).distinctBy {it.getString("key")}.take(4)
            .also {if(it.isNotEmpty())receiptAfter=it.last().getString("key")}
    }

    fun resolve(row:JSONObject,result:JSONObject){
        require(OperationStockCommands.genericAllowed(row,true)) {"Stock originals retain their exact source, claim and receipt."}
        require(OperationInspectionCommands.genericAllowed(row,true)) {"Inspection originals retain their exact source, claim and receipt."}
        require(!OperationAdminSources.legacy(row)){"Earlier administration commands remain held with their original values."}
        require(OperationSnagCommands.genericAllowed(row,true)) {"Snag originals retain their exact source, claim and receipt."}
        require(OperationStructureCommands.genericAllowed(row,true)) {"Structure originals retain their exact source, claim and receipt."}
        require(OperationPlanCommands.genericAllowed(row,true)) {"Plans retain their original source, claim and receipt."}
        require(OperationHandoverCommands.genericAllowed(row,true)) {"Handovers retain their original source, claim and receipt."}
        require(OperationRequestCommands.genericAllowed(row,true)) {"Material requests retain their original source, claim and receipt."}
        require(OperationWorkOrderCommands.genericAllowed(row,true)) {"Material requests retain their original source, claim and receipt."}
        require(!CompanySettingsCommands.marked(row) && !CompanySettingsCommands.operation(row)) {"Settings retain their original source, claim and receipt."}
        require(!ProjectProcurementCommands.marked(row) && !ProjectProcurementCommands.transition(row)) {"Procurement commands retain their original source, claim and receipt."}
        require(!ProjectMaterialTransitionCommands.marked(row) && !ProjectMaterialTransitionCommands.transition(row)) {"Material transitions retain their original source, claim and receipt."}
        require(!ProjectStageFieldCommands.marked(row) && !ProjectStageFieldCommands.field(row)) {"Field work retains its original source, claim and receipt."}
        require(!ProjectDailyReportCommands.marked(row) && !ProjectDailyReportCommands.report(row) && !ProjectDailyReportCommands.legacy(row)) {"Daily reports retain their original submission identity and receipt."}
        require(!ProjectStageQcCommands.marked(row) && !ProjectStageQcCommands.qc(row)) {"QC findings require their original claim and receipt."}
        require(!ProjectMarketplaceRequestCommands.marked(row) && !ProjectMarketplaceRequestCommands.marketplace(row)) {"Supplier requests require their original claim and receipt."}
        require(!ProjectStageLifecycleCommands.marked(row) && !ProjectStageLifecycleCommands.lifecycle(row)) {"Stage actions require their original claim and receipt."}
        require(!ProjectScheduleCommands.marked(row)) {"Planning saves require their original claim and source."}
        require(!ProjectGateCommands.marked(row)) {"Gate entries require their original claim and source."}
        if(OperationCreation.marked(row)){
            OperationCreation.resolve(row,result)
            return
        }
        val kind=row.getString("kind")
        val input=row.getJSONObject("input")
        val remote=when(kind){
            "project" -> result.optString("projectId").takeIf(NativeCallUiPolicy::validConnection).orEmpty()
            "quote" -> result.optString("revisionId")
            "sft" -> input.optString("id")
            "defaults","crm","site" -> row.optString("key")
            else -> result.optString("id")
        }
        row.remove("claim")
        if(result.opt("ok")!=true || remote.isBlank() || remote=="null" ||
            (siteReceiptKind(row)!=null && !siteAcknowledged(row,result))){
            row.put("state","review").put("error",result.optString("message").ifBlank {
                "Sync unconfirmed. Check the online record before retrying."
            })
            return
        }
        row.put("remote",remote)
        if(kind=="quote" && row.optJSONObject("estimate")!=null){
            row.put("kind","sft").put("state","pending").put("input",
                JSONObject().put("id",remote).put("version",1).put("input",row.remove("estimate")))
        }else if(kind=="project" || ReviewedProcurement.marked(row) || ReviewedProjectRole.marked(row) || kind=="record" && input.optString("section")=="attendance"){
            row.put("state","done")
        }else{
            row.remove("file")
            row.put("state","done").put("input",JSONObject().put("id",remote)
                .put("version",result.optInt("version",input.optInt("version")+1)))
        }
    }

    fun drain(c:Context,active:()->Boolean):Boolean {
        if(visible || !SavedWebsite.connected(c))return false
        val owner=ChatFiles.scope(c)
        val prefs=c.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE)
        val menu=prefs.getString("menu",null)?:return false
        val key="editor:$owner:$menu"
        fun current()=owner.length==73 && owner==ChatFiles.scope(c) && menu==prefs.getString("menu",null)
        fun mutate(block:(JSONArray)->Boolean) = LocalWork.io.submit<Boolean> {
            if(!current())return@submit false
            val store=LocalWork.read(c,key)
            val rows=store.optJSONArray("rows")?:return@submit false
            val before=if((0 until rows.length()).any {rows.getJSONObject(it).has("file")})JSONArray(rows.toString()) else null
            if(!block(rows)||!current())return@submit false
            LocalWork.save(c,key,store.put("version",store.optLong("version")+1))
            if(before!=null)runCatching { EditorFiles.collect(c,key,before,rows) }
            true
        }.get()
        val api=NativeCallApi(c,"")
        var changed=runCatching { OperationAdminDrafts.drain(c,active) }.getOrDefault(false)
        val excluded=mutableSetOf<String>()
        try{
            // The existing Sync-on pass may inspect a few original receipts.
            // A miss creates no job, claim, queue write or mutation retry.
            val receipts=LocalWork.io.submit<List<JSONObject>> {
                if(!current() || !PhoneSync.enabled(c,owner))emptyList()
                else dueReceipts(key,LocalWork.read(c,key).optJSONArray("rows")?:JSONArray())
            }.get()
            for(candidate in receipts) {
                if(SiteReceiptRecovery.ready(candidate)){
                    fun permitted()=active() && !visible && current() && PhoneSync.enabled(c,owner) && SavedWebsite.connected(c)
                    if(!permitted())return false
                    val proof=runCatching {
                        api.lookupSiteCommand(owner,candidate) {
                            permitted() && LocalWork.io.submit<Boolean> {
                                val rows=LocalWork.read(c,key).optJSONArray("rows")?:JSONArray()
                                val saved=SiteReceiptRecovery.match(rows,candidate)
                                saved!=null && current() && eligible(c,owner,menu,saved)
                            }.get()
                        }
                    }.getOrNull()?:continue
                    if(!permitted())return false
                    if(mutate { rows ->
                        permitted() && eligible(c,owner,menu,candidate) && SiteReceiptRecovery.apply(rows,candidate,proof)
                    }){
                        changed=true
                        ModuleRuntime.projectScheduleChanged(c,owner,menu,candidate.getJSONObject("input").getString("projectId"))
                    }
                    continue
                }
                val operation=candidate.getString("key");val gate=ProjectGateCommands.marked(candidate);val lifecycle=ProjectStageLifecycleCommands.marked(candidate)
                val snag=OperationSnagCommands.marked(candidate);val stock=OperationStockCommands.marked(candidate);val inspection=OperationInspectionCommands.marked(candidate);val structure=OperationStructureCommands.marked(candidate);val plan=OperationPlanCommands.marked(candidate);val handover=OperationHandoverCommands.marked(candidate);val workOrder=OperationWorkOrderCommands.marked(candidate);val request=OperationRequestCommands.marked(candidate);val settings=CompanySettingsCommands.marked(candidate);val procurement=ProjectProcurementCommands.marked(candidate);val material=ProjectMaterialTransitionCommands.marked(candidate);val marketplace=ProjectMarketplaceRequestCommands.marked(candidate);val qc=ProjectStageQcCommands.marked(candidate);val daily=ProjectDailyReportCommands.marked(candidate);val field=ProjectStageFieldCommands.marked(candidate)
                if(!active() || visible || !current() || !PhoneSync.enabled(c,owner) || !SavedWebsite.connected(c))return false
                val ticket=runCatching {LocalWork.io.submit<JSONObject> {
                    if(stock)OperationStockDrafts.prepareReceipt(c,owner,menu,operation)
                    else if(inspection)OperationInspectionDrafts.prepareReceipt(c,owner,menu,operation)
                    else if(snag)OperationSnagDrafts.prepareReceipt(c,owner,menu,operation)
                    else if(structure)OperationStructureDrafts.prepareReceipt(c,owner,menu,operation)
                    else if(plan)OperationPlanDrafts.prepareReceipt(c,owner,menu,operation)
                    else if(handover)OperationHandoverDrafts.prepareReceipt(c,owner,menu,operation)
                    else if(workOrder)OperationWorkOrderDrafts.prepareReceipt(c,owner,menu,operation)
                    else if(request)OperationRequestDrafts.prepareReceipt(c,owner,menu,operation)
                    else if(settings)CompanySettingsDrafts.prepareReceipt(c,owner,menu,operation)
                    else if(procurement)ProjectProcurementDrafts.prepareReceipt(c,owner,menu,operation)
                        else if(material)ProjectMaterialTransitionDrafts.prepareReceipt(c,owner,menu,operation)
                    else if(field)ProjectStageFieldDrafts.prepareReceipt(c,owner,menu,operation)
                    else if(daily)ProjectDailyReportDrafts.prepareReceipt(c,owner,menu,operation)
                    else if(qc)ProjectStageQcDrafts.prepareReceipt(c,owner,menu,operation)
                    else if(marketplace)ProjectMarketplaceRequestDrafts.prepareReceipt(c,owner,menu,operation)
                    else if(lifecycle)ProjectStageLifecycleDrafts.prepareReceipt(c,owner,menu,operation)
                    else if(gate)ProjectGateDrafts.prepareReceipt(c,owner,menu,operation) else ProjectScheduleDrafts.prepareReceipt(c,owner,menu,operation)
                }.get()}.getOrNull()?:continue
                val input=ticket.getJSONObject("row").getJSONObject("input")
                if(!active() || visible || !current() || !PhoneSync.enabled(c,owner) || !SavedWebsite.connected(c))return false
                val result=runCatching {
                    if(stock)api.operationStock(owner,input,operation,true) {
                        active() && current() && PhoneSync.enabled(c,owner) && LocalWork.io.submit<Boolean> {
                            runCatching {OperationStockDrafts.prepareReceipt(c,owner,menu,operation).getString("receiptProof")==ticket.getString("receiptProof")}.getOrDefault(false)
                        }.get()
                    } else if(inspection)api.operationInspection(owner,input,operation,true) {
                        active() && current() && PhoneSync.enabled(c,owner) && LocalWork.io.submit<Boolean> {
                            runCatching {OperationInspectionDrafts.prepareReceipt(c,owner,menu,operation).getString("receiptProof")==ticket.getString("receiptProof")}.getOrDefault(false)
                        }.get()
                    } else if(snag)api.operationSnag(owner,input,operation,true) {
                        active() && current() && PhoneSync.enabled(c,owner) && LocalWork.io.submit<Boolean> {
                            runCatching {OperationSnagDrafts.prepareReceipt(c,owner,menu,operation).getString("receiptProof")==ticket.getString("receiptProof")}.getOrDefault(false)
                        }.get()
                    } else                     if(structure)api.operationStructure(owner,input,operation,true) {
                        active() && current() && PhoneSync.enabled(c,owner) && LocalWork.io.submit<Boolean> {
                            runCatching {OperationStructureDrafts.prepareReceipt(c,owner,menu,operation).getString("receiptProof")==ticket.getString("receiptProof")}.getOrDefault(false)
                        }.get()
                    } else if(plan)api.operationPlan(owner,input,operation,true) {
                        active() && current() && PhoneSync.enabled(c,owner) && LocalWork.io.submit<Boolean> {
                            runCatching {OperationPlanDrafts.prepareReceipt(c,owner,menu,operation).getString("receiptProof")==ticket.getString("receiptProof")}.getOrDefault(false)
                        }.get()
                    } else if(handover)api.operationHandover(owner,input,operation,true) {
                        active() && current() && PhoneSync.enabled(c,owner) && LocalWork.io.submit<Boolean> {
                            runCatching {OperationHandoverDrafts.prepareReceipt(c,owner,menu,operation).getString("receiptProof")==ticket.getString("receiptProof")}.getOrDefault(false)
                        }.get()
                    } else if(request)api.operationRequest(owner,input,operation,true) {
                        active() && current() && PhoneSync.enabled(c,owner) && LocalWork.io.submit<Boolean> {
                            runCatching {OperationRequestDrafts.prepareReceipt(c,owner,menu,operation).getString("receiptProof")==ticket.getString("receiptProof")}.getOrDefault(false)
                        }.get()
                    } else if(workOrder)api.operationWorkOrder(owner,input,operation,true) {
                        active() && current() && PhoneSync.enabled(c,owner) && LocalWork.io.submit<Boolean> {
                            runCatching {OperationWorkOrderDrafts.prepareReceipt(c,owner,menu,operation).getString("receiptProof")==ticket.getString("receiptProof")}.getOrDefault(false)
                        }.get()
                    } else if(settings)api.companySettings(owner,input,operation,true) {
                        active() && current() && PhoneSync.enabled(c,owner) && LocalWork.io.submit<Boolean> {
                            runCatching {CompanySettingsDrafts.prepareReceipt(c,owner,menu,operation).getString("receiptProof")==ticket.getString("receiptProof")}.getOrDefault(false)
                        }.get()
                    } else if(field)api.projectStageField(owner,input,operation,true) {
                        active() && current() && PhoneSync.enabled(c,owner) && LocalWork.io.submit<Boolean> {
                            runCatching {ProjectStageFieldDrafts.prepareReceipt(c,owner,menu,operation).getString("receiptProof")==ticket.getString("receiptProof")}.getOrDefault(false)
                        }.get()
                    } else if(daily)api.projectDailyReport(owner,input,operation,true) {
                        active() && current() && PhoneSync.enabled(c,owner) && LocalWork.io.submit<Boolean> {
                            runCatching {ProjectDailyReportDrafts.prepareReceipt(c,owner,menu,operation).getString("receiptProof")==ticket.getString("receiptProof")}.getOrDefault(false)
                        }.get()
                    } else if(qc)api.projectStageQc(owner,input,operation,true) {
                        active() && current() && PhoneSync.enabled(c,owner) && LocalWork.io.submit<Boolean> {
                            runCatching {ProjectStageQcDrafts.prepareReceipt(c,owner,menu,operation).getString("receiptProof")==ticket.getString("receiptProof")}.getOrDefault(false)
                        }.get()
                    } else if(procurement)api.projectProcurement(owner,input,operation,true) {
                        active() && current() && PhoneSync.enabled(c,owner) && LocalWork.io.submit<Boolean> {
                            runCatching {ProjectProcurementDrafts.prepareReceipt(c,owner,menu,operation).getString("receiptProof")==ticket.getString("receiptProof")}.getOrDefault(false)
                        }.get()
                    } else if(material)api.projectMaterialTransition(owner,input,operation,true) {
                        active() && current() && PhoneSync.enabled(c,owner) && LocalWork.io.submit<Boolean> {
                            runCatching {ProjectMaterialTransitionDrafts.prepareReceipt(c,owner,menu,operation).getString("receiptProof")==ticket.getString("receiptProof")}.getOrDefault(false)
                        }.get()
                    } else if(marketplace)api.projectMarketplaceRequest(owner,input,operation,true) {
                        active() && current() && PhoneSync.enabled(c,owner) && LocalWork.io.submit<Boolean> {
                            runCatching {ProjectMarketplaceRequestDrafts.prepareReceipt(c,owner,menu,operation).getString("receiptProof")==ticket.getString("receiptProof")}.getOrDefault(false)
                        }.get()
                    } else if(lifecycle)api.projectStageLifecycle(owner,input,operation,true) {
                        active() && current() && PhoneSync.enabled(c,owner) && LocalWork.io.submit<Boolean> {
                            runCatching {ProjectStageLifecycleDrafts.prepareReceipt(c,owner,menu,operation).getString("receiptProof")==ticket.getString("receiptProof")}.getOrDefault(false)
                        }.get()
                    } else if(gate)api.projectGate(owner,input,operation,true) else api.projectSchedule(owner,input,operation,true)
                }.getOrDefault(JSONObject())
                if(!active() || !current() || !PhoneSync.enabled(c,owner))return false
                val checked=runCatching {LocalWork.io.submit<JSONObject> {
                    if(stock)OperationStockDrafts.reconcile(c,owner,menu,operation,ticket.getString("receiptProof"),result)
                    else if(inspection)OperationInspectionDrafts.reconcile(c,owner,menu,operation,ticket.getString("receiptProof"),result)
                    else if(snag)OperationSnagDrafts.reconcile(c,owner,menu,operation,ticket.getString("receiptProof"),result)
                    else if(structure)OperationStructureDrafts.reconcile(c,owner,menu,operation,ticket.getString("receiptProof"),result)
                    else if(plan)OperationPlanDrafts.reconcile(c,owner,menu,operation,ticket.getString("receiptProof"),result)
                    else if(handover)OperationHandoverDrafts.reconcile(c,owner,menu,operation,ticket.getString("receiptProof"),result)
                    else if(request)OperationRequestDrafts.reconcile(c,owner,menu,operation,ticket.getString("receiptProof"),result)
                    else if(workOrder)OperationWorkOrderDrafts.reconcile(c,owner,menu,operation,ticket.getString("receiptProof"),result)
                    else if(settings)CompanySettingsDrafts.reconcile(c,owner,menu,operation,ticket.getString("receiptProof"),result)
                    else if(procurement)ProjectProcurementDrafts.reconcile(c,owner,menu,operation,ticket.getString("receiptProof"),result)
                    else if(material)ProjectMaterialTransitionDrafts.reconcile(c,owner,menu,operation,ticket.getString("receiptProof"),result)
                    else if(field)ProjectStageFieldDrafts.reconcile(c,owner,menu,operation,ticket.getString("receiptProof"),result)
                    else if(daily)ProjectDailyReportDrafts.reconcile(c,owner,menu,operation,ticket.getString("receiptProof"),result)
                    else if(qc)ProjectStageQcDrafts.reconcile(c,owner,menu,operation,ticket.getString("receiptProof"),result)
                    else if(marketplace)ProjectMarketplaceRequestDrafts.reconcile(c,owner,menu,operation,ticket.getString("receiptProof"),result)
                    else if(lifecycle)ProjectStageLifecycleDrafts.reconcile(c,owner,menu,operation,ticket.getString("receiptProof"),result)
                    else if(gate)ProjectGateDrafts.reconcile(c,owner,menu,operation,ticket.getString("receiptProof"),result)
                    else ProjectScheduleDrafts.reconcile(c,owner,menu,operation,ticket.getString("receiptProof"),result)
                }.get()}.getOrNull()?:continue
                if(checked.opt("acknowledged")==true) {
                    changed=true
                    if(stock)ModuleRuntime.operationStockChanged(c,owner,menu,OperationStockSources.project(checked))
                    else if(inspection)ModuleRuntime.operationInspectionChanged(c,owner,menu,checked.getString("projectId"))
                    else if(snag)ModuleRuntime.operationSnagChanged(c,owner,menu,checked.getString("projectId"))
                    else if(structure)ModuleRuntime.operationStructureChanged(c,owner,menu,checked.getString("projectId"))
                    else if(plan)ModuleRuntime.operationPlanChanged(c,owner,menu,checked.getString("projectId"))
                    else if(handover)ModuleRuntime.operationHandoverChanged(c,owner,menu,checked.getString("projectId"))
                    else if(request)ModuleRuntime.operationRequestChanged(c,owner,menu,checked.getString("projectId"))
                    else if(workOrder)ModuleRuntime.operationWorkOrderChanged(c,owner,menu,checked.getString("projectId"))
                    else if(settings)OperationRefresh.changedSettings(c,owner,"editor:$owner:$menu:quotation-options")
                    else if(gate)ModuleRuntime.projectGateChanged(c,owner,menu,checked.getString("projectId"))
                    else ModuleRuntime.projectScheduleChanged(c,owner,menu,checked.getString("projectId"))
                }
            }
            repeat(20){
                if(!active() || visible || !current() || !SavedWebsite.connected(c))return true
                val token=UUID.randomUUID().toString()
                var claim:JSONObject?=null
                var quotation:String?=null
                var milestone:String?=null
                var schedule:String?=null
                var gate:String?=null
                var lifecycle:String?=null
                var settings:String?=null
                var snag:String?=null;var stock:String?=null;var inspection:String?=null;var structure:String?=null
                var plan:String?=null
                var handover:String?=null
                var request:String?=null
                var workOrder:String?=null
                var procurement:String?=null
                var material:String?=null
                var marketplace:String?=null
                var qc:String?=null
                var daily:String?=null
                var field:String?=null
                val claimed=mutate { rows->
                    val independent=runCatching {ProjectDailyReportDrafts.independent(c,owner,menu,rows)}.getOrDefault(emptySet())
                    val row=nextIndependent(rows,excluded,independentReport={it.optString("key") in independent},canWrite={ candidate ->
                        !OperationAdminSources.legacy(candidate) && !OperationSnagCommands.legacy(candidate) && !OperationStockCommands.legacy(candidate) && !OperationInspectionCommands.legacy(candidate) && !OperationStructureCommands.legacy(candidate) && !OperationPlanCommands.legacy(candidate) && !OperationHandoverCommands.legacy(candidate) && (!ModuleRuntime.enabled(c) || !CompanySettingsCommands.legacy(candidate) && !OperationWorkOrderCommands.legacy(candidate) && !OperationRequestCommands.legacy(candidate)) && ProjectProcurementCommands.legacyAllowed(candidate,ModuleRuntime.enabled(c)) && ProjectMaterialTransitionCommands.legacyAllowed(candidate,ModuleRuntime.enabled(c)) && ProjectStageFieldCommands.legacyAllowed(candidate,ModuleRuntime.enabled(c)) &&
                            eligible(c,owner,menu,candidate)
                    }) { link ->
                        if(!PhoneSync.enabled(c,owner) || !ModuleRuntime.enabled(c))false else {
                            val policy=EditorAccess.policy(c,owner,menu)
                            val source=LeadWorkspaces.PREFIX+link.getJSONObject("input").getString("leadId")
                            policy.allows(link) && policy.grant(source) &&
                                LocalWork.header(c,"$key:quotation-options:module:$source")
                                    .optJSONObject("leadAccess")?.optJSONObject("permissions")?.opt("convert")==true
                        }
                    }?:return@mutate false
                    if(visible || !active())return@mutate false
                    if(row.optString("kind") in QuotationCommands.kinds) {
                        quotation=row.getString("key")
                        return@mutate false
                    }
                    if(row.optString("kind")=="operation") {
                        milestone=row.getString("key")
                        return@mutate false
                    }
                    if(CompanySettingsCommands.marked(row)) {
                        settings=row.getString("key")
                        return@mutate false
                    }
                    if(OperationStockCommands.marked(row)) {stock=row.getString("key");return@mutate false}
                    if(OperationInspectionCommands.marked(row)) {inspection=row.getString("key");return@mutate false}
                    if(OperationSnagCommands.marked(row)) {snag=row.getString("key");return@mutate false}
                    if(OperationStructureCommands.marked(row)) {structure=row.getString("key");return@mutate false}
                    if(OperationPlanCommands.marked(row)) {plan=row.getString("key");return@mutate false}
                    if(OperationHandoverCommands.marked(row)) {handover=row.getString("key");return@mutate false}
                    if(OperationRequestCommands.marked(row)) {request=row.getString("key");return@mutate false}
                    if(OperationWorkOrderCommands.marked(row)) {workOrder=row.getString("key");return@mutate false}
                    if(ProjectProcurementCommands.marked(row)) {
                        procurement=row.getString("key")
                        return@mutate false
                    }
                    if(ProjectMaterialTransitionCommands.marked(row)) {
                        material=row.getString("key")
                        return@mutate false
                    }
                    if(ProjectStageFieldCommands.marked(row)) {
                        field=row.getString("key")
                        return@mutate false
                    }
                    if(ProjectDailyReportCommands.marked(row)) {
                        daily=row.getString("key")
                        return@mutate false
                    }
                    if(ProjectStageQcCommands.marked(row)) {
                        qc=row.getString("key")
                        return@mutate false
                    }
                    if(ProjectMarketplaceRequestCommands.marked(row)) {
                        marketplace=row.getString("key")
                        return@mutate false
                    }
                    if(ProjectStageLifecycleCommands.marked(row)) {
                        lifecycle=row.getString("key")
                        return@mutate false
                    }
                    if(ProjectScheduleCommands.marked(row)) {
                        schedule=row.getString("key")
                        return@mutate false
                    }
                    if(ProjectGateCommands.marked(row)) {
                        gate=row.getString("key")
                        return@mutate false
                    }
                    if(!eligible(c,owner,menu,row))
                        return@mutate false
                    if(OperationAdminSources.legacy(row) || !OperationSnagCommands.genericAllowed(row,ModuleRuntime.enabled(c)) || !OperationStockCommands.genericAllowed(row,ModuleRuntime.enabled(c)) || !OperationInspectionCommands.genericAllowed(row,ModuleRuntime.enabled(c)) || !OperationStructureCommands.genericAllowed(row,ModuleRuntime.enabled(c)) || !OperationPlanCommands.genericAllowed(row,ModuleRuntime.enabled(c)) || !OperationHandoverCommands.genericAllowed(row,ModuleRuntime.enabled(c)) || !OperationWorkOrderCommands.genericAllowed(row,ModuleRuntime.enabled(c)) || !OperationRequestCommands.genericAllowed(row,ModuleRuntime.enabled(c)) || !ProjectProcurementCommands.genericAllowed(row,ModuleRuntime.enabled(c)) || !CompanySettingsCommands.genericAllowed(row,ModuleRuntime.enabled(c)) || !ProjectMaterialTransitionCommands.legacyAllowed(row,ModuleRuntime.enabled(c)) || !ProjectStageFieldCommands.legacyAllowed(row,ModuleRuntime.enabled(c)))return@mutate false
                    claim=row.put("state","sending").put("claim",token)
                    true
                }
                if(quotation!=null) {
                    val operation=requireNotNull(quotation)
                    val ticket=runCatching {LocalWork.io.submit<JSONObject> {QuotationDrafts.claim(c,owner,menu,operation)}.get()}.getOrNull()
                    if(ticket==null || ticket.optBoolean("held")) {excluded.add(operation);return@repeat}
                    val sending=ticket.getJSONObject("row")
                    val result=if(active() && !visible && current() && SavedWebsite.connected(c))runCatching {
                        api.uploadDocument(owner,sending.getString("kind"),sending.getJSONObject("input"),null)
                    }.getOrDefault(JSONObject()) else JSONObject()
                    if(!current())return true
                    val resolved=runCatching {LocalWork.io.submit<JSONObject> {
                        QuotationDrafts.resolve(c,owner,menu,operation,ticket.getString("claim"),result)
                    }.get()}.getOrNull()?:return true
                    if(resolved.opt("acknowledged")==true) {
                        changed=true
                        ModuleRuntime.quotationChanged(c,owner,menu,resolved.getString("revisionId"))
                    }
                    return@repeat
                }
                if(milestone!=null) {
                    val operation=requireNotNull(milestone)
                    val ticket=runCatching {LocalWork.io.submit<JSONObject> {OperationDrafts.claim(c,owner,menu,operation)}.get()}.getOrNull()
                    if(ticket==null || ticket.optBoolean("held")) {excluded.add(operation);return@repeat}
                    val sending=ticket.getJSONObject("row")
                    val result=if(active() && !visible && current() && SavedWebsite.connected(c))runCatching {
                        api.uploadDocument(owner,"operation",sending.getJSONObject("input"),null) {
                            active() && !visible && current() && PhoneSync.enabled(c,owner) && LocalWork.io.submit<Boolean> {OperationDrafts.dispatchable(c,owner,menu,operation,ticket.getString("claim"))}.get()
                        }
                    }.getOrDefault(JSONObject()) else JSONObject()
                    if(!current())return true
                    val resolved=runCatching {LocalWork.io.submit<JSONObject> {
                        OperationDrafts.resolve(c,owner,menu,operation,ticket.getString("claim"),result)
                    }.get()}.getOrNull()?:return true
                    if(resolved.opt("acknowledged")==true) {
                        changed=true
                        ModuleRuntime.operationChanged(c,owner,menu,resolved.getString("sourceId"),resolved.getString("projectId"),resolved.getString("operation"))
                    }
                    return@repeat
                }
                if(schedule!=null) {
                    val operation=requireNotNull(schedule)
                    val ticket=runCatching {LocalWork.io.submit<JSONObject> {ProjectScheduleDrafts.claim(c,owner,menu,operation)}.get()}.getOrNull()
                    if(ticket==null || ticket.optBoolean("held")) {excluded.add(operation);return@repeat}
                    val sending=ticket.getJSONObject("row")
                    val result=if(active() && !visible && current() && SavedWebsite.connected(c))runCatching {
                        api.projectSchedule(owner,sending.getJSONObject("input"),operation)
                    }.getOrDefault(JSONObject()) else JSONObject()
                    if(!current())return true
                    val resolved=runCatching {LocalWork.io.submit<JSONObject> {
                        ProjectScheduleDrafts.resolve(c,owner,menu,operation,ticket.getString("claim"),result)
                    }.get()}.getOrNull()?:return true
                    if(resolved.opt("acknowledged")==true) {
                        changed=true
                        ModuleRuntime.projectScheduleChanged(c,owner,menu,resolved.getString("projectId"))
                    }
                    return@repeat
                }
                if(gate!=null) {
                    val operation=requireNotNull(gate)
                    val ticket=runCatching {LocalWork.io.submit<JSONObject> {ProjectGateDrafts.claim(c,owner,menu,operation)}.get()}.getOrNull()
                    if(ticket==null || ticket.optBoolean("held")) {excluded.add(operation);return@repeat}
                    val sending=ticket.getJSONObject("row")
                    val result=if(active() && !visible && current() && PhoneSync.enabled(c,owner) && SavedWebsite.connected(c))runCatching {
                        api.projectGate(owner,sending.getJSONObject("input"),operation)
                    }.getOrDefault(JSONObject()) else JSONObject()
                    if(!current())return true
                    val resolved=runCatching {LocalWork.io.submit<JSONObject> {
                        ProjectGateDrafts.resolve(c,owner,menu,operation,ticket.getString("claim"),result)
                    }.get()}.getOrNull()?:return true
                    if(resolved.opt("acknowledged")==true) {changed=true;ModuleRuntime.projectGateChanged(c,owner,menu,resolved.getString("projectId"))}
                    return@repeat
                }
                if(field!=null) {
                    val operation=requireNotNull(field)
                    val ticket=runCatching {LocalWork.io.submit<JSONObject> {ProjectStageFieldDrafts.claim(c,owner,menu,operation)}.get()}.getOrNull()
                    if(ticket==null || ticket.optBoolean("held")) {excluded.add(operation);return@repeat}
                    val sending=ticket.getJSONObject("row");val originalClaim=ticket.getString("claim")
                    val result=if(active() && !visible && current() && PhoneSync.enabled(c,owner) && SavedWebsite.connected(c))runCatching {
                        val file=LocalWork.io.submit<SiteUpload?> {ProjectStageFieldDrafts.upload(c,owner,menu,operation,originalClaim)}.get()
                        api.projectStageField(owner,sending.getJSONObject("input"),operation,false,file) {
                            active() && !visible && current() && PhoneSync.enabled(c,owner) && LocalWork.io.submit<Boolean> {
                                ProjectStageFieldDrafts.dispatchable(c,owner,menu,operation,originalClaim)
                            }.get()
                        }
                    }.getOrDefault(JSONObject()) else JSONObject()
                    if(!current())return true
                    val resolved=runCatching {LocalWork.io.submit<JSONObject> {ProjectStageFieldDrafts.resolve(c,owner,menu,operation,originalClaim,result)}.get()}.getOrNull()?:return true
                    if(resolved.opt("acknowledged")==true) {changed=true;ModuleRuntime.projectScheduleChanged(c,owner,menu,resolved.getString("projectId"))}
                    return@repeat
                }
                if(daily!=null) {
                    val operation=requireNotNull(daily)
                    val ticket=runCatching {LocalWork.io.submit<JSONObject> {ProjectDailyReportDrafts.claim(c,owner,menu,operation)}.get()}.getOrNull()
                    if(ticket==null || ticket.optBoolean("held")) {excluded.add(operation);return@repeat}
                    val sending=ticket.getJSONObject("row");val originalClaim=ticket.getString("claim")
                    val result=if(active() && !visible && current() && PhoneSync.enabled(c,owner) && SavedWebsite.connected(c))runCatching {
                        api.projectDailyReport(owner,sending.getJSONObject("input"),operation) {
                            active() && !visible && current() && PhoneSync.enabled(c,owner) && LocalWork.io.submit<Boolean> {
                                ProjectDailyReportDrafts.dispatchable(c,owner,menu,operation,originalClaim)
                            }.get()
                        }
                    }.getOrDefault(JSONObject()) else JSONObject()
                    if(!current())return true
                    val resolved=runCatching {LocalWork.io.submit<JSONObject> {ProjectDailyReportDrafts.resolve(c,owner,menu,operation,originalClaim,result)}.get()}.getOrNull()?:return true
                    if(resolved.opt("acknowledged")==true) {changed=true;ModuleRuntime.projectScheduleChanged(c,owner,menu,resolved.getString("projectId"))}
                    return@repeat
                }
                if(qc!=null) {
                    val operation=requireNotNull(qc)
                    val ticket=runCatching {LocalWork.io.submit<JSONObject> {ProjectStageQcDrafts.claim(c,owner,menu,operation)}.get()}.getOrNull()
                    if(ticket==null || ticket.optBoolean("held")) {excluded.add(operation);return@repeat}
                    val sending=ticket.getJSONObject("row");val originalClaim=ticket.getString("claim")
                    val result=if(active() && !visible && current() && PhoneSync.enabled(c,owner) && SavedWebsite.connected(c))runCatching {
                        val file=LocalWork.io.submit<SiteUpload?> {ProjectStageQcDrafts.upload(c,owner,menu,operation,originalClaim)}.get()
                        api.projectStageQc(owner,sending.getJSONObject("input"),operation,false,file) {
                            active() && !visible && current() && PhoneSync.enabled(c,owner) && LocalWork.io.submit<Boolean> {
                                ProjectStageQcDrafts.dispatchable(c,owner,menu,operation,originalClaim)
                            }.get()
                        }
                    }.getOrDefault(JSONObject()) else JSONObject()
                    if(!current())return true
                    val resolved=runCatching {LocalWork.io.submit<JSONObject> {ProjectStageQcDrafts.resolve(c,owner,menu,operation,originalClaim,result)}.get()}.getOrNull()?:return true
                    if(resolved.opt("acknowledged")==true) {changed=true;ModuleRuntime.projectScheduleChanged(c,owner,menu,resolved.getString("projectId"))}
                    return@repeat
                }
                if(settings!=null) {
                    val operation=requireNotNull(settings)
                    val ticket=runCatching {LocalWork.io.submit<JSONObject> {CompanySettingsDrafts.claim(c,owner,menu,operation)}.get()}.getOrNull()
                    if(ticket==null || ticket.optBoolean("held")) {excluded.add(operation);return@repeat}
                    val sending=ticket.getJSONObject("row");val originalClaim=ticket.getString("claim")
                    val result=if(active() && !visible && current() && PhoneSync.enabled(c,owner) && SavedWebsite.connected(c))runCatching {
                        api.companySettings(owner,sending.getJSONObject("input"),operation) {
                            active() && !visible && current() && PhoneSync.enabled(c,owner) && LocalWork.io.submit<Boolean> {
                                CompanySettingsDrafts.dispatchable(c,owner,menu,operation,originalClaim)
                            }.get()
                        }
                    }.getOrDefault(JSONObject()) else JSONObject()
                    if(!current())return true
                    val resolved=runCatching {LocalWork.io.submit<JSONObject> {CompanySettingsDrafts.resolve(c,owner,menu,operation,originalClaim,result)}.get()}.getOrNull()?:return true
                    if(resolved.opt("acknowledged")==true) {changed=true;OperationRefresh.changedSettings(c,owner,"editor:$owner:$menu:quotation-options")}
                    return@repeat
                }
                if(request!=null) {
                    val operation=requireNotNull(request)
                    val ticket=runCatching {LocalWork.io.submit<JSONObject> {OperationRequestDrafts.claim(c,owner,menu,operation)}.get()}.getOrNull()
                    if(ticket==null || ticket.optBoolean("held")) {excluded.add(operation);return@repeat}
                    val sending=ticket.getJSONObject("row");val originalClaim=ticket.getString("claim")
                    val result=if(active() && !visible && current() && PhoneSync.enabled(c,owner) && SavedWebsite.connected(c))runCatching {
                        api.operationRequest(owner,sending.getJSONObject("input"),operation) {
                            active() && !visible && current() && PhoneSync.enabled(c,owner) && LocalWork.io.submit<Boolean> {
                                OperationRequestDrafts.dispatchable(c,owner,menu,operation,originalClaim)
                            }.get()
                        }
                    }.getOrDefault(JSONObject()) else JSONObject()
                    if(!current())return true
                    val resolved=runCatching {LocalWork.io.submit<JSONObject> {OperationRequestDrafts.resolve(c,owner,menu,operation,originalClaim,result)}.get()}.getOrNull()?:return true
                    if(resolved.opt("acknowledged")==true) {changed=true;ModuleRuntime.operationRequestChanged(c,owner,menu,resolved.getString("projectId"))}
                    return@repeat
                }
                if(workOrder!=null) {
                    val operation=requireNotNull(workOrder)
                    val ticket=runCatching {LocalWork.io.submit<JSONObject> {OperationWorkOrderDrafts.claim(c,owner,menu,operation)}.get()}.getOrNull()
                    if(ticket==null || ticket.optBoolean("held")) {excluded.add(operation);return@repeat}
                    val sending=ticket.getJSONObject("row");val originalClaim=ticket.getString("claim")
                    val result=if(active() && !visible && current() && PhoneSync.enabled(c,owner) && SavedWebsite.connected(c))runCatching {
                        api.operationWorkOrder(owner,sending.getJSONObject("input"),operation) {
                            active() && !visible && current() && PhoneSync.enabled(c,owner) && LocalWork.io.submit<Boolean> {
                                OperationWorkOrderDrafts.dispatchable(c,owner,menu,operation,originalClaim)
                            }.get()
                        }
                    }.getOrDefault(JSONObject()) else JSONObject()
                    if(!current())return true
                    val resolved=runCatching {LocalWork.io.submit<JSONObject> {OperationWorkOrderDrafts.resolve(c,owner,menu,operation,originalClaim,result)}.get()}.getOrNull()?:return true
                    if(resolved.opt("acknowledged")==true) {changed=true;ModuleRuntime.operationWorkOrderChanged(c,owner,menu,resolved.getString("projectId"))}
                    return@repeat
                }
                if(stock!=null) {
                    val operation=requireNotNull(stock)
                    val ticket=runCatching {LocalWork.io.submit<JSONObject> {OperationStockDrafts.claim(c,owner,menu,operation)}.get()}.getOrNull()
                    if(ticket==null || ticket.optBoolean("held")) {excluded.add(operation);return@repeat}
                    val sending=ticket.getJSONObject("row");val originalClaim=ticket.getString("claim")
                    val result=if(active() && !visible && current() && PhoneSync.enabled(c,owner) && SavedWebsite.connected(c))runCatching {
                        api.operationStock(owner,sending.getJSONObject("input"),operation) {
                            active() && !visible && current() && PhoneSync.enabled(c,owner) && LocalWork.io.submit<Boolean> {
                                OperationStockDrafts.dispatchable(c,owner,menu,operation,originalClaim)
                            }.get()
                        }
                    }.getOrDefault(JSONObject()) else JSONObject()
                    if(!current())return true
                    val resolved=runCatching {LocalWork.io.submit<JSONObject> {OperationStockDrafts.resolve(c,owner,menu,operation,originalClaim,result)}.get()}.getOrNull()?:return true
                    if(resolved.opt("acknowledged")==true) {changed=true;ModuleRuntime.operationStockChanged(c,owner,menu,OperationStockSources.project(resolved))}
                    return@repeat
                }
                if(inspection!=null) {
                    val operation=requireNotNull(inspection)
                    val ticket=runCatching {LocalWork.io.submit<JSONObject> {OperationInspectionDrafts.claim(c,owner,menu,operation)}.get()}.getOrNull()
                    if(ticket==null || ticket.optBoolean("held")) {excluded.add(operation);return@repeat}
                    val sending=ticket.getJSONObject("row");val originalClaim=ticket.getString("claim")
                    val result=if(active() && !visible && current() && PhoneSync.enabled(c,owner) && SavedWebsite.connected(c))runCatching {
                        api.operationInspection(owner,sending.getJSONObject("input"),operation) {
                            active() && !visible && current() && PhoneSync.enabled(c,owner) && LocalWork.io.submit<Boolean> {
                                OperationInspectionDrafts.dispatchable(c,owner,menu,operation,originalClaim)
                            }.get()
                        }
                    }.getOrDefault(JSONObject()) else JSONObject()
                    if(!current())return true
                    val resolved=runCatching {LocalWork.io.submit<JSONObject> {OperationInspectionDrafts.resolve(c,owner,menu,operation,originalClaim,result)}.get()}.getOrNull()?:return true
                    if(resolved.opt("acknowledged")==true) {changed=true;ModuleRuntime.operationInspectionChanged(c,owner,menu,resolved.getString("projectId"))}
                    return@repeat
                }
                if(snag!=null) {
                    val operation=requireNotNull(snag)
                    val ticket=runCatching {LocalWork.io.submit<JSONObject> {OperationSnagDrafts.claim(c,owner,menu,operation)}.get()}.getOrNull()
                    if(ticket==null || ticket.optBoolean("held")) {excluded.add(operation);return@repeat}
                    val sending=ticket.getJSONObject("row");val originalClaim=ticket.getString("claim")
                    val result=if(active() && !visible && current() && PhoneSync.enabled(c,owner) && SavedWebsite.connected(c))runCatching {
                        api.operationSnag(owner,sending.getJSONObject("input"),operation) {
                            active() && !visible && current() && PhoneSync.enabled(c,owner) && LocalWork.io.submit<Boolean> {
                                OperationSnagDrafts.dispatchable(c,owner,menu,operation,originalClaim)
                            }.get()
                        }
                    }.getOrDefault(JSONObject()) else JSONObject()
                    if(!current())return true
                    val resolved=runCatching {LocalWork.io.submit<JSONObject> {OperationSnagDrafts.resolve(c,owner,menu,operation,originalClaim,result)}.get()}.getOrNull()?:return true
                    if(resolved.opt("acknowledged")==true) {changed=true;ModuleRuntime.operationSnagChanged(c,owner,menu,resolved.getString("projectId"))}
                    return@repeat
                }
                if(structure!=null) {
                    val operation=requireNotNull(structure)
                    val ticket=runCatching {LocalWork.io.submit<JSONObject> {OperationStructureDrafts.claim(c,owner,menu,operation)}.get()}.getOrNull()
                    if(ticket==null || ticket.optBoolean("held")) {excluded.add(operation);return@repeat}
                    val sending=ticket.getJSONObject("row");val originalClaim=ticket.getString("claim")
                    val result=if(active() && !visible && current() && PhoneSync.enabled(c,owner) && SavedWebsite.connected(c))runCatching {
                        api.operationStructure(owner,sending.getJSONObject("input"),operation) {
                            active() && !visible && current() && PhoneSync.enabled(c,owner) && LocalWork.io.submit<Boolean> {
                                OperationStructureDrafts.dispatchable(c,owner,menu,operation,originalClaim)
                            }.get()
                        }
                    }.getOrDefault(JSONObject()) else JSONObject()
                    if(!current())return true
                    val resolved=runCatching {LocalWork.io.submit<JSONObject> {OperationStructureDrafts.resolve(c,owner,menu,operation,originalClaim,result)}.get()}.getOrNull()?:return true
                    if(resolved.opt("acknowledged")==true) {changed=true;ModuleRuntime.operationStructureChanged(c,owner,menu,resolved.getString("projectId"))}
                    return@repeat
                }
                if(plan!=null) {
                    val operation=requireNotNull(plan)
                    val ticket=runCatching {LocalWork.io.submit<JSONObject> {OperationPlanDrafts.claim(c,owner,menu,operation)}.get()}.getOrNull()
                    if(ticket==null || ticket.optBoolean("held")) {excluded.add(operation);return@repeat}
                    val sending=ticket.getJSONObject("row");val originalClaim=ticket.getString("claim")
                    val result=if(active() && !visible && current() && PhoneSync.enabled(c,owner) && SavedWebsite.connected(c))runCatching {
                        api.operationPlan(owner,sending.getJSONObject("input"),operation) {
                            active() && !visible && current() && PhoneSync.enabled(c,owner) && LocalWork.io.submit<Boolean> {
                                OperationPlanDrafts.dispatchable(c,owner,menu,operation,originalClaim)
                            }.get()
                        }
                    }.getOrDefault(JSONObject()) else JSONObject()
                    if(!current())return true
                    val resolved=runCatching {LocalWork.io.submit<JSONObject> {OperationPlanDrafts.resolve(c,owner,menu,operation,originalClaim,result)}.get()}.getOrNull()?:return true
                    if(resolved.opt("acknowledged")==true) {changed=true;ModuleRuntime.operationPlanChanged(c,owner,menu,resolved.getString("projectId"))}
                    return@repeat
                }
                if(handover!=null) {
                    val operation=requireNotNull(handover)
                    val ticket=runCatching {LocalWork.io.submit<JSONObject> {OperationHandoverDrafts.claim(c,owner,menu,operation)}.get()}.getOrNull()
                    if(ticket==null || ticket.optBoolean("held")) {excluded.add(operation);return@repeat}
                    val sending=ticket.getJSONObject("row");val originalClaim=ticket.getString("claim")
                    val result=if(active() && !visible && current() && PhoneSync.enabled(c,owner) && SavedWebsite.connected(c))runCatching {
                        api.operationHandover(owner,sending.getJSONObject("input"),operation) {
                            active() && !visible && current() && PhoneSync.enabled(c,owner) && LocalWork.io.submit<Boolean> {
                                OperationHandoverDrafts.dispatchable(c,owner,menu,operation,originalClaim)
                            }.get()
                        }
                    }.getOrDefault(JSONObject()) else JSONObject()
                    if(!current())return true
                    val resolved=runCatching {LocalWork.io.submit<JSONObject> {OperationHandoverDrafts.resolve(c,owner,menu,operation,originalClaim,result)}.get()}.getOrNull()?:return true
                    if(resolved.opt("acknowledged")==true) {changed=true;ModuleRuntime.operationHandoverChanged(c,owner,menu,resolved.getString("projectId"))}
                    return@repeat
                }
                if(procurement!=null) {
                    val operation=requireNotNull(procurement)
                    val ticket=runCatching {LocalWork.io.submit<JSONObject> {ProjectProcurementDrafts.claim(c,owner,menu,operation)}.get()}.getOrNull()
                    if(ticket==null || ticket.optBoolean("held")) {excluded.add(operation);return@repeat}
                    val sending=ticket.getJSONObject("row");val originalClaim=ticket.getString("claim")
                    val result=if(active() && !visible && current() && PhoneSync.enabled(c,owner) && SavedWebsite.connected(c))runCatching {
                        api.projectProcurement(owner,sending.getJSONObject("input"),operation) {
                            active() && !visible && current() && PhoneSync.enabled(c,owner) && LocalWork.io.submit<Boolean> {
                                ProjectProcurementDrafts.dispatchable(c,owner,menu,operation,originalClaim)
                            }.get()
                        }
                    }.getOrDefault(JSONObject()) else JSONObject()
                    if(!current())return true
                    val resolved=runCatching {LocalWork.io.submit<JSONObject> {ProjectProcurementDrafts.resolve(c,owner,menu,operation,originalClaim,result)}.get()}.getOrNull()?:return true
                    if(resolved.opt("acknowledged")==true) {changed=true;ModuleRuntime.projectScheduleChanged(c,owner,menu,resolved.getString("projectId"))}
                    return@repeat
                }
                if(material!=null) {
                    val operation=requireNotNull(material)
                    val ticket=runCatching {LocalWork.io.submit<JSONObject> {ProjectMaterialTransitionDrafts.claim(c,owner,menu,operation)}.get()}.getOrNull()
                    if(ticket==null || ticket.optBoolean("held")) {excluded.add(operation);return@repeat}
                    val sending=ticket.getJSONObject("row");val originalClaim=ticket.getString("claim")
                    val result=if(active() && !visible && current() && PhoneSync.enabled(c,owner) && SavedWebsite.connected(c))runCatching {
                        api.projectMaterialTransition(owner,sending.getJSONObject("input"),operation) {
                            active() && !visible && current() && PhoneSync.enabled(c,owner) && LocalWork.io.submit<Boolean> {
                                ProjectMaterialTransitionDrafts.dispatchable(c,owner,menu,operation,originalClaim)
                            }.get()
                        }
                    }.getOrDefault(JSONObject()) else JSONObject()
                    if(!current())return true
                    val resolved=runCatching {LocalWork.io.submit<JSONObject> {ProjectMaterialTransitionDrafts.resolve(c,owner,menu,operation,originalClaim,result)}.get()}.getOrNull()?:return true
                    if(resolved.opt("acknowledged")==true) {changed=true;ModuleRuntime.projectScheduleChanged(c,owner,menu,resolved.getString("projectId"))}
                    return@repeat
                }
                if(marketplace!=null) {
                    val operation=requireNotNull(marketplace)
                    val ticket=runCatching {LocalWork.io.submit<JSONObject> {ProjectMarketplaceRequestDrafts.claim(c,owner,menu,operation)}.get()}.getOrNull()
                    if(ticket==null || ticket.optBoolean("held")) {excluded.add(operation);return@repeat}
                    val sending=ticket.getJSONObject("row");val originalClaim=ticket.getString("claim")
                    val result=if(active() && !visible && current() && PhoneSync.enabled(c,owner) && SavedWebsite.connected(c))runCatching {
                        api.projectMarketplaceRequest(owner,sending.getJSONObject("input"),operation) {
                            active() && !visible && current() && PhoneSync.enabled(c,owner) && LocalWork.io.submit<Boolean> {
                                ProjectMarketplaceRequestDrafts.dispatchable(c,owner,menu,operation,originalClaim)
                            }.get()
                        }
                    }.getOrDefault(JSONObject()) else JSONObject()
                    if(!current())return true
                    val resolved=runCatching {LocalWork.io.submit<JSONObject> {ProjectMarketplaceRequestDrafts.resolve(c,owner,menu,operation,originalClaim,result)}.get()}.getOrNull()?:return true
                    if(resolved.opt("acknowledged")==true) {changed=true;ModuleRuntime.projectScheduleChanged(c,owner,menu,resolved.getString("projectId"))}
                    return@repeat
                }
                if(lifecycle!=null) {
                    val operation=requireNotNull(lifecycle)
                    val ticket=runCatching {LocalWork.io.submit<JSONObject> {ProjectStageLifecycleDrafts.claim(c,owner,menu,operation)}.get()}.getOrNull()
                    if(ticket==null || ticket.optBoolean("held")) {excluded.add(operation);return@repeat}
                    val sending=ticket.getJSONObject("row");val originalClaim=ticket.getString("claim")
                    val result=if(active() && !visible && current() && PhoneSync.enabled(c,owner) && SavedWebsite.connected(c))runCatching {
                        api.projectStageLifecycle(owner,sending.getJSONObject("input"),operation) {
                            active() && !visible && current() && PhoneSync.enabled(c,owner) && LocalWork.io.submit<Boolean> {
                                ProjectStageLifecycleDrafts.dispatchable(c,owner,menu,operation,originalClaim)
                            }.get()
                        }
                    }.getOrDefault(JSONObject()) else JSONObject()
                    if(!current())return true
                    val resolved=runCatching {LocalWork.io.submit<JSONObject> {
                        ProjectStageLifecycleDrafts.resolve(c,owner,menu,operation,originalClaim,result)
                    }.get()}.getOrNull()?:return true
                    if(resolved.opt("acknowledged")==true) {changed=true;ModuleRuntime.projectScheduleChanged(c,owner,menu,resolved.getString("projectId"))}
                    return@repeat
                }
                if(!claimed)return false
                val row=checkNotNull(claim)
                val send=active() && current() && PhoneSync.enabled(c,owner) && SavedWebsite.connected(c) &&
                    (!needsPolicy(row) || LocalWork.io.submit<Boolean> {
                        current() && eligible(c,owner,menu,row)
                    }.get())
                val result=if(send)runCatching {
                    if(OperationCreation.marked(row))api.operationCreation(owner,row,token) {
                        active() && !visible && current() && PhoneSync.enabled(c,owner) && LocalWork.io.submit<Boolean> {
                            val rows=LocalWork.read(c,key).optJSONArray("rows")?:JSONArray()
                            val retained=(0 until rows.length()).map {rows.getJSONObject(it)}
                                .singleOrNull {it.optString("key")==row.getString("key")}
                            current() && retained!=null && OperationCreation.dispatchable(retained,token) &&
                                EditorRecovery.fingerprint(retained)==EditorRecovery.fingerprint(row) &&
                                eligible(c,owner,menu,retained)
                        }.get()
                    } else if(ReviewedProcurement.marked(row))api.reviewedProcurement(owner,row,token) {
                        active() && !visible && current() && PhoneSync.enabled(c,owner) && LocalWork.io.submit<Boolean> {
                            val rows=LocalWork.read(c,key).optJSONArray("rows")?:JSONArray()
                            val retained=(0 until rows.length()).map {rows.getJSONObject(it)}
                                .singleOrNull {it.optString("key")==row.getString("key")}
                            current() && retained!=null && ReviewedProcurement.dispatchable(retained,token) &&
                                EditorRecovery.fingerprint(retained)==EditorRecovery.fingerprint(row) &&
                                eligible(c,owner,menu,retained)
                        }.get()
                    } else if(siteReceiptKind(row)!=null)api.submitSiteCommand(owner,row,SiteUpload.from(c,key,row)){
                        active() && !visible && current() && PhoneSync.enabled(c,owner) && LocalWork.io.submit<Boolean> {
                            val rows=LocalWork.read(c,key).optJSONArray("rows")?:JSONArray()
                            val retained=(0 until rows.length()).map {rows.getJSONObject(it)}
                                .singleOrNull {it.optString("key")==row.getString("key")}
                            current() && retained!=null && retained.opt("claim")==token &&
                                EditorRecovery.fingerprint(retained)==EditorRecovery.fingerprint(row) &&
                                eligible(c,owner,menu,retained)
                        }.get()
                    } else api.uploadDocument(owner,row.getString("kind"),row.getJSONObject("input"),SiteUpload.from(c,key,row))
                }.getOrDefault(JSONObject()) else null
                if(!mutate { rows->
                    val entry=(0 until rows.length()).map { rows.getJSONObject(it) }
                        .find { it.optString("claim")==token && it.optString("state")=="sending" }?:return@mutate false
                    if(result==null){
                        entry.remove("claim")
                        entry.put("state","pending")
                    } else resolve(entry,result)
                    val retained=CutlistLocalDrafts.protectedKeys(rows)
                    val done=(0 until rows.length()).filter{ rows.getJSONObject(it).optString("state")=="done" && rows.getJSONObject(it).optString("key") !in retained }
                    for(i in done.dropLast(10).asReversed())rows.remove(i)
                    true
                })return false
                if(result==null)return true
                if(result.opt("ok")==true && (!OperationCreation.marked(row) || OperationCreation.acknowledged(row,result))) {
                    changed=true
                    if(OperationCreation.marked(row))ModuleRuntime.operationCreated(c,owner,menu,
                        JSONObject(row.toString()).put("remote",result.getString("id")))
                    if(row.optString("kind")=="sft")ModuleRuntime.quotationChanged(c,owner,menu,row.getJSONObject("input").getString("id"))
                    if(ReviewedProcurement.marked(row) || siteReceiptKind(row)!=null && siteAcknowledged(row,result))ModuleRuntime.projectScheduleChanged(c,owner,menu,row.getJSONObject("input").getString("projectId"))
                } else return true
            }
            return true
        }finally{
            if(changed && current() && SavedWebsite.connected(c)){
                val origin=c.getString(R.string.business_os_origin)
                SavedWebsite.visit(c,android.net.Uri.parse("$origin/dashboard"),
                    android.webkit.WebSettings.getDefaultUserAgent(c),true)
            }
        }
    }
}
