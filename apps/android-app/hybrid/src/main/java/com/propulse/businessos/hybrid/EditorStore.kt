package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

/** All requests are serialized on LocalWork.io. Compare-and-swap protects
 * pending documents against a stale WebView and simultaneous sync attempts. */
internal object EditorStore {
    fun handle(c:Context,scope:String,raw:String,page:Uri):String {
        val result=JSONObject()
        return runCatching {
            require(raw.length<=6*1024*1024)
            val request=JSONObject(raw)
            result.put("id",request.getString("id").take(64))
            require(scope.length==73 && request.getString("owner")==scope && ChatFiles.scope(c)==scope)
            val prefs=c.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE)
            val menu=prefs.getString("menu",null)
            require(!menu.isNullOrBlank())
            fun current()=ChatFiles.scope(c)==scope && prefs.getString("menu",null)==menu
            fun access():EditorAccess.Policy {
                require(current())
                return EditorAccess.policy(c,scope,menu).also { require(it.route(page)) }
            }
            val key="editor:$scope:$menu"
            val generation=EditorRecovery.generation(key)
            if(request.has("operationAdminDraft") || request.has("protectedOriginal") || request.has("rows") || request.has("contactDraft") || request.has("part") || request.has("localCutlistDraft") || request.has("projectStageLifecycleDraft") || request.has("projectStageLifecycleCancellation") ||
                request.has("projectMarketplaceRequestDraft") || request.has("projectMarketplaceRequestCancellation") ||
                request.has("projectStageQcDraft") || request.has("projectStageQcAttachment") || request.has("projectStageQcCancellation") ||
                request.has("companySettingsDraft") || request.has("companySettingsAttachment") || request.has("companySettingsCancellation") ||
                request.has("projectMaterialTransitionDraft") || request.has("projectMaterialTransitionCancellation") ||
                request.has("projectProcurementDraft") || request.has("projectProcurementCancellation") ||
                request.has("operationSnagDraft") || request.has("operationSnagCancellation") || request.has("operationStockDraft") || request.has("operationStockCancellation") || request.has("operationInspectionDraft") || request.has("operationInspectionCancellation") || request.has("operationStructureDraft") || request.has("operationStructureCancellation") || request.has("operationPlanDraft") || request.has("operationPlanCancellation") || request.has("operationHandoverDraft") || request.has("operationHandoverCancellation") ||
                request.has("operationRequestDraft") || request.has("operationRequestCancellation") ||
                request.has("operationWorkOrderDraft") || request.has("operationWorkOrderCancellation") ||
                request.has("projectDailyReportDraft") || request.has("projectDailyReportCancellation") ||
                request.has("projectStageFieldDraft") || request.has("projectStageFieldAttachment") || request.has("projectStageFieldCancellation") ||
                request.has("projectGateCommand") || request.optJSONObject("projectGateDraft")?.optString("action") in setOf("save","submit","startAnother","writeNext") ||
                request.has("projectScheduleCommand") || request.optJSONObject("projectScheduleDraft")?.optString("action") in setOf("save","submit","start","startFresh") ||
                request.has("operationCommand") || request.optJSONObject("operationDraft")?.optString("action") in setOf("save","submit","start","startFresh") ||
                request.has("conditionsCommand") || request.has("quotationCommand") || request.optJSONObject("quotationDraft")?.optString("action") in setOf("save","submit","start") ||
                request.optJSONObject("recovery")?.optString("action") in setOf("restore","release","contact_restore"))
                require(request.optString("generation")==generation) { "Workspace changed. Reopen before saving." }
            for(envelope in listOf("operationAdminDraft","operationWorkOrderDraft","operationWorkOrderCancellation","operationSnagDraft","operationSnagCancellation","operationStockDraft","operationStockCancellation","operationInspectionDraft","operationInspectionCancellation","operationStructureDraft","operationStructureCancellation","operationRequestDraft","operationRequestCancellation","operationHandoverDraft","operationHandoverCancellation","operationPlanDraft","operationPlanCancellation"))if(request.has(envelope))
                require(request.keys().asSequence().toSet()==setOf("id","owner","generation",envelope))
            if(request.has("protectedOriginal"))require(request.keys().asSequence().toSet()==setOf("id","owner","generation","protectedOriginal"))
            if(request.optJSONObject("projectScheduleCommand")?.optString("action") in setOf("prepareReceipt","reconcile"))
                require(PhoneSync.enabled(c,scope)) { "Turn on Sync to check the original planning receipt. Saved dates and notes remain on this phone." }
            if(request.has("projectGateCommand"))require(PhoneSync.enabled(c,scope)) {"Turn on Sync to submit or check the original gate entry. Its text remains on this phone."}
            val policy=access()
            result.put("projectRoleReview",if(ModuleRuntime.enabled(c))1 else 0)
            result.put("operationAdminDrafts",if(ModuleRuntime.enabled(c))1 else 0)
            result.put("generation",generation).put("attachmentIntegrity",true).put("protectedOriginals",if(ModuleRuntime.enabled(c))1 else 0)
                .put("protectedOriginalsAvailable",ModuleRuntime.enabled(c) && ProtectedOriginals.available(c,scope,menu))
                .put("localCutlistDrafts",if(ModuleRuntime.enabled(c))1 else 0)
                .put("projectStageLifecycleDrafts",if(ModuleRuntime.enabled(c))1 else 0)
                .put("projectStageLifecycleCancellations",if(ModuleRuntime.enabled(c))1 else 0)
                .put("projectMarketplaceRequestDrafts",if(ModuleRuntime.enabled(c))1 else 0)
                .put("projectMarketplaceRequestCancellations",if(ModuleRuntime.enabled(c))1 else 0)
                .put("projectStageQcDrafts",if(ModuleRuntime.enabled(c))1 else 0)
                .put("projectStageQcAttachments",if(ModuleRuntime.enabled(c))1 else 0)
                .put("projectStageQcCancellations",if(ModuleRuntime.enabled(c))1 else 0)
                .put("companySettingsDrafts",if(ModuleRuntime.enabled(c))1 else 0)
                .put("companySettingsAttachments",if(ModuleRuntime.enabled(c))1 else 0)
                .put("companySettingsCancellations",if(ModuleRuntime.enabled(c))1 else 0)
                .put("operationStockDrafts",if(ModuleRuntime.enabled(c))1 else 0)
                .put("operationInspectionDrafts",if(ModuleRuntime.enabled(c))1 else 0)
                .put("operationSnagDrafts",if(ModuleRuntime.enabled(c))1 else 0)
                .put("operationStructureDrafts",if(ModuleRuntime.enabled(c))1 else 0)
                .put("operationPlanDrafts",if(ModuleRuntime.enabled(c))1 else 0)
                .put("operationHandoverDrafts",if(ModuleRuntime.enabled(c))1 else 0)
                .put("operationRequestDrafts",if(ModuleRuntime.enabled(c))1 else 0)
                .put("operationWorkOrderDrafts",if(ModuleRuntime.enabled(c))1 else 0)
                .put("operationStockCancellations",if(ModuleRuntime.enabled(c))1 else 0)
                .put("operationInspectionCancellations",if(ModuleRuntime.enabled(c))1 else 0)
                .put("operationSnagCancellations",if(ModuleRuntime.enabled(c))1 else 0)
                .put("operationStructureCancellations",if(ModuleRuntime.enabled(c))1 else 0)
                .put("operationPlanCancellations",if(ModuleRuntime.enabled(c))1 else 0)
                .put("operationHandoverCancellations",if(ModuleRuntime.enabled(c))1 else 0)
                .put("operationRequestCancellations",if(ModuleRuntime.enabled(c))1 else 0)
                .put("operationWorkOrderCancellations",if(ModuleRuntime.enabled(c))1 else 0)
                .put("projectProcurementDrafts",if(ModuleRuntime.enabled(c))1 else 0)
                .put("projectProcurementCancellations",if(ModuleRuntime.enabled(c))1 else 0)
                .put("projectMaterialTransitionDrafts",if(ModuleRuntime.enabled(c))1 else 0)
                .put("projectMaterialTransitionCancellations",if(ModuleRuntime.enabled(c))1 else 0)
                .put("projectDailyReportDrafts",if(ModuleRuntime.enabled(c))1 else 0)
                .put("projectDailyReportCancellations",if(ModuleRuntime.enabled(c))1 else 0)
                .put("projectStageFieldDrafts",if(ModuleRuntime.enabled(c))1 else 0)
                .put("projectStageFieldAttachments",if(ModuleRuntime.enabled(c))1 else 0)
                .put("projectStageFieldCancellations",if(ModuleRuntime.enabled(c))1 else 0)
            if(request.has("rows") || request.has("contactDraft") || request.has("part") || request.has("localCutlistDraft") || request.has("quotationDraft") || request.has("operationDraft") || request.has("projectScheduleDraft") || request.has("projectGateDraft") || request.has("projectStageLifecycleDraft") ||
                request.optJSONObject("projectMarketplaceRequestDraft")?.optString("action") in setOf("save","submit","start","startFresh") ||
                request.optJSONObject("projectStageQcDraft")?.optString("action") in setOf("save","submit","start","startFresh") ||
                request.optJSONObject("companySettingsDraft")?.optString("action") in setOf("save","submit","start","startFresh") ||
                request.optJSONObject("companySettingsAttachment")?.optString("action") in setOf("begin","part","seal","prepare","clear") ||
                request.optJSONObject("projectMaterialTransitionDraft")?.optString("action") in setOf("save","submit","start","startFresh") ||
                request.optJSONObject("projectProcurementDraft")?.optString("action") in setOf("save","submit","start","startFresh") ||
                request.optJSONObject("operationStockDraft")?.optString("action") in setOf("save","submit","review") ||
                request.optJSONObject("operationInspectionDraft")?.optString("action") in setOf("save","submit","start","review") ||
                request.optJSONObject("operationSnagDraft")?.optString("action") in setOf("save","submit","start","review") ||
                request.optJSONObject("operationStructureDraft")?.optString("action") in setOf("save","submit","start","startFresh") ||
                request.optJSONObject("operationPlanDraft")?.optString("action") in setOf("save","submit","start","startFresh") ||
                request.optJSONObject("operationHandoverDraft")?.optString("action") in setOf("save","submit","start","startFresh") ||
                request.optJSONObject("operationRequestDraft")?.optString("action") in setOf("save","submit","start","startFresh") ||
                request.optJSONObject("operationWorkOrderDraft")?.optString("action") in setOf("save","submit","start","startFresh") ||
                request.optJSONObject("projectDailyReportDraft")?.optString("action") in setOf("save","submit","start","startFresh") ||
                request.optJSONObject("projectStageFieldDraft")?.optString("action") in setOf("save","submit","start","startFresh") ||
                request.optJSONObject("projectStageFieldAttachment")?.optString("action") in setOf("begin","part","seal") ||
                request.optJSONObject("projectStageQcAttachment")?.optString("action") in setOf("begin","part","seal") || request.optJSONObject("recovery")?.optString("action")=="contact_restore")
                EditorLineage.capture(c,scope,setOf(menu))
            val snapshot=LocalWork.editorSnapshot(c,key)
            val stored=snapshot.value
            result.put("projectStageLifecycleCancellationAvailable",ProjectStageLifecycleCancellation.available(stored))
                .put("projectMarketplaceRequestCancellationAvailable",ProjectMarketplaceRequestCancellation.available(stored))
                .put("projectMarketplaceRequestSavedAvailable",ProjectMarketplaceRequestDrafts.available(stored))
                .put("projectStageQcSavedAvailable",ProjectStageQcDrafts.available(stored))
                .put("projectStageQcCancellationAvailable",ProjectStageQcCancellation.available(stored))
                .put("companySettingsSavedAvailable",CompanySettingsDrafts.available(stored))
                .put("companySettingsCancellationAvailable",CompanySettingsCancellation.available(stored))
                .put("operationStockSavedAvailable",OperationStockDrafts.available(stored))
                .put("operationInspectionSavedAvailable",OperationInspectionDrafts.available(stored))
                .put("operationSnagSavedAvailable",OperationSnagDrafts.available(stored))
                .put("operationStructureSavedAvailable",OperationStructureDrafts.available(stored))
                .put("operationPlanSavedAvailable",OperationPlanDrafts.available(stored))
                .put("operationHandoverSavedAvailable",OperationHandoverDrafts.available(stored))
                .put("operationRequestSavedAvailable",OperationRequestDrafts.available(stored))
                .put("operationWorkOrderSavedAvailable",OperationWorkOrderDrafts.available(stored))
                .put("operationStockCancellationAvailable",OperationStockCancellation.available(stored))
                .put("operationInspectionCancellationAvailable",OperationInspectionCancellation.available(stored))
                .put("operationSnagCancellationAvailable",OperationSnagCancellation.available(stored))
                .put("operationStructureCancellationAvailable",OperationStructureCancellation.available(stored))
                .put("operationPlanCancellationAvailable",OperationPlanCancellation.available(stored))
                .put("operationHandoverCancellationAvailable",OperationHandoverCancellation.available(stored))
                .put("operationRequestCancellationAvailable",OperationRequestCancellation.available(stored))
                .put("operationWorkOrderCancellationAvailable",OperationWorkOrderCancellation.available(stored))
                .put("projectProcurementSavedAvailable",ProjectProcurementDrafts.available(stored))
                .put("projectProcurementCancellationAvailable",ProjectProcurementCancellation.available(stored))
                .put("projectMaterialTransitionSavedAvailable",ProjectMaterialTransitionDrafts.available(stored))
                .put("projectMaterialTransitionCancellationAvailable",ProjectMaterialTransitionCancellation.available(stored))
                .put("projectDailyReportSavedAvailable",ProjectDailyReportDrafts.available(stored))
                .put("projectDailyReportCancellationAvailable",ProjectDailyReportCancellation.available(stored))
                .put("projectStageFieldSavedAvailable",ProjectStageFieldDrafts.available(stored))
                .put("projectStageFieldCancellationAvailable",ProjectStageFieldCancellation.available(stored))
            val prior=stored.optJSONArray("rows")?:JSONArray()
            val version=stored.optLong("version",0)
            fun rowAllowed(row:JSONObject,p:EditorAccess.Policy)=p.allows(row) && CutlistLocalDrafts.readable(row,prior) &&
                (!row.has("recovery") || RecoveryAccess.allowed(c,scope,menu,row))
            if(request.has("localCutlistDraft")) {
                require(ModuleRuntime.enabled(c) && request.keys().asSequence().toSet()==setOf("id","owner","generation","version","localCutlistDraft") &&
                    request.getLong("version")==version) {"This saved project draft changed. Reopen it before continuing."}
                val command=request.getJSONObject("localCutlistDraft")
                val plan=CutlistLocalDrafts.promote(prior,command,access()::allows) {remote,revision,creation->
                    CutlistLocalDrafts.currentProject(c,scope,menu,remote,revision,creation)
                }
                val original=(0 until prior.length()).map {prior.getJSONObject(it)}.single {it.optString("key")==command.getString("key")}
                val creation=original.getJSONObject("input").getJSONObject("creation")
                stored.put("version",version+1).put("rows",plan.rows)
                require(stored.toString().length<=6*1024*1024 && LocalWork.editorTransaction(c,mapOf(key to snapshot.stamp),mapOf(key to stored)) {
                    val active=access()
                    active.allows(original) && active.allows(plan.row) && CutlistLocalDrafts.currentProject(c,scope,menu,
                        command.getString("remote"),command.getLong("version"),creation)
                }) {"The saved project changed before this draft could be opened. Its original copy is retained."}
                result.put("version",version+1).put("localCutlistDraft",plan.reply)
            }else if(request.has("companySettingsCancellation")) {
                val reply=CompanySettingsCancellation.handle(c,scope,menu,page,request.getJSONObject("companySettingsCancellation"))
                result.put("companySettingsCancellation",reply)
                if(reply.optString("status")=="cancelled")result.put("companySettingsCancellationAvailable",true)
            }else if(request.has("companySettingsAttachment")) {
                result.put("companySettingsAttachment",CompanySettingsFiles.handle(c,scope,menu,page,request.getJSONObject("companySettingsAttachment")))
                if(request.getJSONObject("companySettingsAttachment").optString("action")=="begin")result.put("companySettingsSavedAvailable",true)
            }else if(request.has("protectedOriginal")) {
                require(request.keys().asSequence().toSet()==setOf("id","owner","generation","protectedOriginal"))
                result.put("protectedOriginal",ProtectedOriginals.handle(c,scope,menu,page,request.getJSONObject("protectedOriginal")))
            }else if(request.has("companySettingsDraft")) {
                result.put("companySettingsDraft",CompanySettingsDrafts.handle(c,scope,menu,page,request.getJSONObject("companySettingsDraft")))
                if(request.getJSONObject("companySettingsDraft").optString("action") in setOf("save","submit","start","startFresh"))result.put("companySettingsSavedAvailable",true)
            }else if(request.has("operationRequestCancellation")) {
                val reply=OperationRequestCancellation.handle(c,scope,menu,page,request.getJSONObject("operationRequestCancellation"))
                result.put("operationRequestCancellation",reply)
                if(reply.optString("status")=="cancelled")result.put("operationRequestCancellationAvailable",true)
            }else if(request.has("operationWorkOrderCancellation")) {
                val reply=OperationWorkOrderCancellation.handle(c,scope,menu,page,request.getJSONObject("operationWorkOrderCancellation"))
                result.put("operationWorkOrderCancellation",reply)
                if(reply.optString("status")=="cancelled")result.put("operationWorkOrderCancellationAvailable",true)
            }else if(request.has("operationRequestDraft")) {
                result.put("operationRequestDraft",OperationRequestDrafts.handle(c,scope,menu,page,request.getJSONObject("operationRequestDraft")))
                if(request.getJSONObject("operationRequestDraft").optString("action") in setOf("save","submit","start","startFresh"))result.put("operationRequestSavedAvailable",true)
            }else if(request.has("operationWorkOrderDraft")) {
                result.put("operationWorkOrderDraft",OperationWorkOrderDrafts.handle(c,scope,menu,page,request.getJSONObject("operationWorkOrderDraft")))
                if(request.getJSONObject("operationWorkOrderDraft").optString("action") in setOf("save","submit","start","startFresh"))result.put("operationWorkOrderSavedAvailable",true)
            }else if(request.has("operationStockCancellation")) {
                val reply=OperationStockCancellation.handle(c,scope,menu,page,request.getJSONObject("operationStockCancellation"))
                result.put("operationStockCancellation",reply)
                if(reply.optString("status")=="cancelled")result.put("operationStockCancellationAvailable",true)
            }else if(request.has("operationStockDraft")) {
                result.put("operationStockDraft",OperationStockDrafts.handle(c,scope,menu,page,request.getJSONObject("operationStockDraft")))
                if(request.getJSONObject("operationStockDraft").optString("action") in setOf("save","submit","review"))result.put("operationStockSavedAvailable",true)
            }else if(request.has("operationInspectionCancellation")) {
                val reply=OperationInspectionCancellation.handle(c,scope,menu,page,request.getJSONObject("operationInspectionCancellation"))
                result.put("operationInspectionCancellation",reply)
                if(reply.optString("status")=="cancelled")result.put("operationInspectionCancellationAvailable",true)
            }else if(request.has("operationInspectionDraft")) {
                result.put("operationInspectionDraft",OperationInspectionDrafts.handle(c,scope,menu,page,request.getJSONObject("operationInspectionDraft")))
                if(request.getJSONObject("operationInspectionDraft").optString("action") in setOf("save","submit","start","review"))result.put("operationInspectionSavedAvailable",true)
            }else if(request.has("operationAdminDraft")) {
                result.put("operationAdminDraft",OperationAdminDrafts.handle(c,scope,menu,page,request.getJSONObject("operationAdminDraft")))
            }else if(request.has("operationSnagCancellation")) {
                val reply=OperationSnagCancellation.handle(c,scope,menu,page,request.getJSONObject("operationSnagCancellation"))
                result.put("operationSnagCancellation",reply)
                if(reply.optString("status")=="cancelled")result.put("operationSnagCancellationAvailable",true)
            }else if(request.has("operationSnagDraft")) {
                result.put("operationSnagDraft",OperationSnagDrafts.handle(c,scope,menu,page,request.getJSONObject("operationSnagDraft")))
                if(request.getJSONObject("operationSnagDraft").optString("action") in setOf("save","submit","start","review"))result.put("operationSnagSavedAvailable",true)
            }else if(request.has("operationStructureCancellation")) {
                val reply=OperationStructureCancellation.handle(c,scope,menu,page,request.getJSONObject("operationStructureCancellation"))
                result.put("operationStructureCancellation",reply)
                if(reply.optString("status")=="cancelled")result.put("operationStructureCancellationAvailable",true)
            }else if(request.has("operationStructureDraft")) {
                result.put("operationStructureDraft",OperationStructureDrafts.handle(c,scope,menu,page,request.getJSONObject("operationStructureDraft")))
                if(request.getJSONObject("operationStructureDraft").optString("action") in setOf("save","submit","start","startFresh"))result.put("operationStructureSavedAvailable",true)
            }else if(request.has("operationPlanCancellation")) {
                val reply=OperationPlanCancellation.handle(c,scope,menu,page,request.getJSONObject("operationPlanCancellation"))
                result.put("operationPlanCancellation",reply)
                if(reply.optString("status")=="cancelled")result.put("operationPlanCancellationAvailable",true)
            }else if(request.has("operationPlanDraft")) {
                result.put("operationPlanDraft",OperationPlanDrafts.handle(c,scope,menu,page,request.getJSONObject("operationPlanDraft")))
                if(request.getJSONObject("operationPlanDraft").optString("action") in setOf("save","submit","start","startFresh"))result.put("operationPlanSavedAvailable",true)
            }else if(request.has("operationHandoverCancellation")) {
                val reply=OperationHandoverCancellation.handle(c,scope,menu,page,request.getJSONObject("operationHandoverCancellation"))
                result.put("operationHandoverCancellation",reply)
                if(reply.optString("status")=="cancelled")result.put("operationHandoverCancellationAvailable",true)
            }else if(request.has("operationHandoverDraft")) {
                result.put("operationHandoverDraft",OperationHandoverDrafts.handle(c,scope,menu,page,request.getJSONObject("operationHandoverDraft")))
                if(request.getJSONObject("operationHandoverDraft").optString("action") in setOf("save","submit","start","startFresh"))result.put("operationHandoverSavedAvailable",true)
            }else if(request.has("projectProcurementCancellation")) {
                val reply=ProjectProcurementCancellation.handle(c,scope,menu,page,request.getJSONObject("projectProcurementCancellation"))
                result.put("projectProcurementCancellation",reply)
                if(reply.optString("status")=="cancelled")result.put("projectProcurementCancellationAvailable",true)
            }else if(request.has("projectProcurementDraft")) {
                result.put("projectProcurementDraft",ProjectProcurementDrafts.handle(c,scope,menu,page,request.getJSONObject("projectProcurementDraft")))
                if(request.getJSONObject("projectProcurementDraft").optString("action") in setOf("save","submit","start","startFresh"))result.put("projectProcurementSavedAvailable",true)
            }else if(request.has("projectMaterialTransitionCancellation")) {
                val reply=ProjectMaterialTransitionCancellation.handle(c,scope,menu,page,request.getJSONObject("projectMaterialTransitionCancellation"))
                result.put("projectMaterialTransitionCancellation",reply)
                if(reply.optString("status")=="cancelled")result.put("projectMaterialTransitionCancellationAvailable",true)
            }else if(request.has("projectMaterialTransitionDraft")) {
                result.put("projectMaterialTransitionDraft",ProjectMaterialTransitionDrafts.handle(c,scope,menu,page,request.getJSONObject("projectMaterialTransitionDraft")))
                if(request.getJSONObject("projectMaterialTransitionDraft").optString("action") in setOf("save","submit","start","startFresh"))result.put("projectMaterialTransitionSavedAvailable",true)
            }else if(request.has("projectStageFieldCancellation")) {
                val reply=ProjectStageFieldCancellation.handle(c,scope,menu,page,request.getJSONObject("projectStageFieldCancellation"))
                result.put("projectStageFieldCancellation",reply)
                if(reply.optString("status")=="cancelled")result.put("projectStageFieldCancellationAvailable",true)
            }else if(request.has("projectStageFieldAttachment")) {
                result.put("projectStageFieldAttachment",ProjectStageFieldFiles.handle(c,scope,menu,page,request.getJSONObject("projectStageFieldAttachment")))
                if(request.getJSONObject("projectStageFieldAttachment").optString("action")=="begin")result.put("projectStageFieldSavedAvailable",true)
            }else if(request.has("projectStageFieldDraft")) {
                result.put("projectStageFieldDraft",ProjectStageFieldDrafts.handle(c,scope,menu,page,request.getJSONObject("projectStageFieldDraft")))
                if(request.getJSONObject("projectStageFieldDraft").optString("action") in setOf("save","submit","start","startFresh"))result.put("projectStageFieldSavedAvailable",true)
            }else if(request.has("projectDailyReportCancellation")) {
                val reply=ProjectDailyReportCancellation.handle(c,scope,menu,page,request.getJSONObject("projectDailyReportCancellation"))
                result.put("projectDailyReportCancellation",reply)
                if(reply.optString("status")=="cancelled")result.put("projectDailyReportCancellationAvailable",true)
            }else if(request.has("projectDailyReportDraft")) {
                result.put("projectDailyReportDraft",ProjectDailyReportDrafts.handle(c,scope,menu,page,request.getJSONObject("projectDailyReportDraft")))
                if(request.getJSONObject("projectDailyReportDraft").optString("action") in setOf("save","submit","start","startFresh"))result.put("projectDailyReportSavedAvailable",true)
            }else if(request.has("projectStageQcCancellation")) {
                val reply=ProjectStageQcCancellation.handle(c,scope,menu,page,request.getJSONObject("projectStageQcCancellation"))
                result.put("projectStageQcCancellation",reply)
                if(reply.optString("status")=="cancelled")result.put("projectStageQcCancellationAvailable",true)
            }else if(request.has("projectStageQcAttachment")) {
                result.put("projectStageQcAttachment",ProjectStageQcFiles.handle(c,scope,menu,page,request.getJSONObject("projectStageQcAttachment")))
                if(request.getJSONObject("projectStageQcAttachment").optString("action")=="begin")result.put("projectStageQcSavedAvailable",true)
            }else if(request.has("projectStageQcDraft")) {
                result.put("projectStageQcDraft",ProjectStageQcDrafts.handle(c,scope,menu,page,request.getJSONObject("projectStageQcDraft")))
                if(request.getJSONObject("projectStageQcDraft").optString("action") in setOf("save","submit","start","startFresh"))result.put("projectStageQcSavedAvailable",true)
            }else if(request.has("projectMarketplaceRequestCancellation")) {
                val reply=ProjectMarketplaceRequestCancellation.handle(c,scope,menu,page,request.getJSONObject("projectMarketplaceRequestCancellation"))
                result.put("projectMarketplaceRequestCancellation",reply)
                if(reply.optString("status")=="cancelled")result.put("projectMarketplaceRequestCancellationAvailable",true)
            }else if(request.has("projectMarketplaceRequestDraft")) {
                result.put("projectMarketplaceRequestDraft",ProjectMarketplaceRequestDrafts.handle(c,scope,menu,page,request.getJSONObject("projectMarketplaceRequestDraft")))
                if(request.getJSONObject("projectMarketplaceRequestDraft").optString("action") in setOf("save","submit","start","startFresh"))
                    result.put("projectMarketplaceRequestSavedAvailable",true)
            }else if(request.has("projectStageLifecycleCancellation")) {
                val reply=ProjectStageLifecycleCancellation.handle(c,scope,menu,page,request.getJSONObject("projectStageLifecycleCancellation"))
                result.put("projectStageLifecycleCancellation",reply)
                if(reply.optString("status")=="cancelled")result.put("projectStageLifecycleCancellationAvailable",true)
            }else if(request.has("projectStageLifecycleDraft")) {
                require(ModuleRuntime.enabled(c))
                result.put("projectStageLifecycleDraft",ProjectStageLifecycleDrafts.handle(c,scope,menu,page,request.getJSONObject("projectStageLifecycleDraft")))
            }else if(request.has("projectGateDraft")) {
                result.put("projectGateDraft",ProjectGateDrafts.handle(c,scope,menu,page,request.getJSONObject("projectGateDraft")))
            }else if(request.has("projectGateCommand")) {
                val command=request.getJSONObject("projectGateCommand");val operation=command.getString("key");require(NativeCallUiPolicy.validConnection(operation))
                val answer=when(command.getString("action")) {
                    "claim" -> ProjectGateDrafts.claim(c,scope,menu,operation)
                    "resolve" -> ProjectGateDrafts.resolve(c,scope,menu,operation,command.getString("claim"),command.getJSONObject("result"))
                    "prepareReceipt" -> ProjectGateDrafts.prepareReceipt(c,scope,menu,operation)
                    "reconcile" -> ProjectGateDrafts.reconcile(c,scope,menu,operation,command.getString("receiptProof"),command.getJSONObject("result"))
                    else -> error("Unknown gate-entry command action")
                }
                if(answer.opt("acknowledged")==true)ModuleRuntime.projectGateChanged(c,scope,menu,answer.getString("projectId"))
                result.put("projectGateCommand",answer)
            }else if(request.has("projectScheduleDraft")) {
                result.put("projectScheduleDraft",ProjectScheduleDrafts.handle(c,scope,menu,page,request.getJSONObject("projectScheduleDraft")))
            }else if(request.has("projectScheduleCommand")) {
                val command=request.getJSONObject("projectScheduleCommand");val operation=command.getString("key")
                require(NativeCallUiPolicy.validConnection(operation))
                val answer=when(command.getString("action")) {
                    "claim" -> ProjectScheduleDrafts.claim(c,scope,menu,operation)
                    "resolve" -> ProjectScheduleDrafts.resolve(c,scope,menu,operation,command.getString("claim"),command.getJSONObject("result"))
                    "prepareReceipt" -> ProjectScheduleDrafts.prepareReceipt(c,scope,menu,operation)
                    "reconcile" -> ProjectScheduleDrafts.reconcile(c,scope,menu,operation,command.getString("receiptProof"),command.getJSONObject("result"))
                    else -> error("Unknown planning command action")
                }
                if(answer.opt("acknowledged")==true)ModuleRuntime.projectScheduleChanged(c,scope,menu,answer.getString("projectId"))
                result.put("projectScheduleCommand",answer)
            }else if(request.has("operationDraft")) {
                result.put("operationDraft",OperationDrafts.handle(c,scope,menu,page,request.getJSONObject("operationDraft")))
            }else if(request.has("operationCommand")) {
                val command=request.getJSONObject("operationCommand")
                val operation=command.getString("key");require(NativeCallUiPolicy.validConnection(operation))
                val answer=when(command.getString("action")) {
                    "claim" -> OperationDrafts.claim(c,scope,menu,operation)
                    "resolve" -> OperationDrafts.resolve(c,scope,menu,operation,command.getString("claim"),command.getJSONObject("result"))
                    else -> error("Unknown operation command action")
                }
                if(answer.opt("acknowledged")==true)ModuleRuntime.operationChanged(c,scope,menu,answer.getString("sourceId"),answer.getString("projectId"),answer.getString("operation"))
                result.put("operationCommand",answer)
            }else if(request.has("quotationDraft")) {
                result.put("quotationDraft",QuotationDrafts.handle(c,scope,menu,page,request.getJSONObject("quotationDraft")))
            }else if(request.has("conditionsCommand") || request.has("quotationCommand")) {
                require(!(request.has("conditionsCommand") && request.has("quotationCommand")))
                val field=if(request.has("quotationCommand"))"quotationCommand" else "conditionsCommand"
                val command=request.getJSONObject(field)
                val operation=command.getString("key")
                require(NativeCallUiPolicy.validConnection(operation))
                val answer=when(command.getString("action")) {
                    "claim" -> QuotationDrafts.claim(c,scope,menu,operation,field=="conditionsCommand")
                    "resolve" -> QuotationDrafts.resolve(c,scope,menu,operation,command.getString("claim"),command.getJSONObject("result"),field=="conditionsCommand")
                    else -> error("Unknown quotation command action")
                }
                if(answer.opt("acknowledged")==true)ModuleRuntime.quotationChanged(c,scope,menu,answer.getString("revisionId"))
                result.put(field,answer)
            }else if(request.has("recovery")) {
                val recovery=request.getJSONObject("recovery")
                when(recovery.getString("action")) {
                    "list" -> result.put("recovery",EditorRecovery.page(c,scope,menu,recovery.optString("cursor")))
                    "inspect" -> {
                        val view=EditorRecovery.inspect(c,scope,menu,recovery)
                        result.put("recoveryRow",view.getJSONObject("row"))
                            .put("recovery",JSONObject().put("conflict",view.getBoolean("conflict")))
                    }
                    "restore" -> result.put("recovery",EditorRecovery.restore(c,scope,menu,recovery))
                    "release" -> {
                        result.put("recovery",EditorRecovery.release(c,scope,menu,recovery))
                        runCatching { Edits.schedule(c) }
                    }
                    "contact_list" -> result.put("recovery",ContactRecovery.page(c,scope,menu,recovery.optString("cursor")))
                    "contact_inspect" -> result.put("contactRecovery",ContactRecovery.inspect(c,scope,menu,recovery))
                    "contact_restore" -> result.put("recovery",ContactRecovery.restore(c,scope,menu,recovery))
                    else -> error("Unknown recovery action")
                }
            }else if(request.has("contactDraft")){
                require(policy.contact())
                val draft=request.getJSONObject("contactDraft")
                val next=ContactDrafts.write(key,stored,draft,request.getString("contactToken"))
                require(LocalWork.editorTransaction(c,mapOf(key to snapshot.stamp),mapOf(key to next)) {
                    access().contact() && ContactDrafts.writable(stored,draft) {value,historical->
                        ContactDrafts.allowed(c,scope,menu,value,historical)
                    }
                }) { "The contact draft changed before save. Reopen before replacing it." }
                result.put("contactToken",ContactDrafts.token(key,next))
            }else if(request.has("part")){
                val visible=EditorAccess.visible(prior) {rowAllowed(it,policy)}
                // Keep every attachment reference here so a visible editor
                // cannot append chunks to an expired row's existing file.
                EditorFiles.handle(c,key,stored,request,result) {
                    val active=access()
                    if(!request.has("data")) {
                        val id=request.getString("part")
                        require((0 until visible.length()).any { i->
                            val row=visible.getJSONObject(i)
                            val file=row.optJSONObject("file")
                            file!=null && file.optString("key",row.optString("key"))==id && rowAllowed(row,active)
                        })
                    }
                    current()
                }
            }else if(request.has("rows")){
                val rows=request.getJSONArray("rows")
                require(rows.length()<=250 && request.getLong("version")==version)
                val priorKeys=(0 until prior.length()).map {prior.getJSONObject(it).getString("key")}.toSet()
                val newQuotes=(0 until rows.length()).map {rows.getJSONObject(it)}.filter {
                    it.optString("kind")=="quote" && it.optString("key") !in priorKeys
                }
                val fromContact=if(newQuotes.isNotEmpty() && (page.encodedPath==QuotationRuntime.PATH || request.has("contactToken"))) {
                    require(newQuotes.size==1)
                    ContactDrafts.creation(key,stored,newQuotes.single(),request.getString("contactToken"))
                } else null
                val historicalContact=stored.optBoolean("contactRecovered")
                EditorFiles.validate(c,key,rows,prior) { rowAllowed(it,policy) }
                QuotationEdits.validateChanges(c,scope,menu,prior,rows)
                fun mergeRows()=CutlistLocalDrafts.merge(prior,rows,access()::allows,ModuleRuntime.enabled(c)) {source,receipt->
                    CutlistLocalDrafts.currentProject(c,scope,menu,receipt.getString("remote"),receipt.getJSONObject("input").getLong("version"),
                        source.getJSONObject("input"),false)
                }
                mergeRows()
                ContactDrafts.consume(stored,rows,fromContact)
                // Recheck after attachment validation and immediately before
                // the transaction. A revoked or newly expired row stays saved.
                val next=mergeRows()
                ReviewedProcurement.admit(prior,next,ModuleRuntime.enabled(c)) { row ->
                    PhoneSync.enabled(c,scope) && SavedWebsite.internet(c) && access().allows(row)
                }
                ReviewedProjectRole.admit(prior,next,ModuleRuntime.enabled(c)) { row ->
                    PhoneSync.enabled(c,scope) && SavedWebsite.internet(c) && access().allows(row)
                }
                OperationCreation.admit(prior,next,ModuleRuntime.enabled(c)) {access().allows(it)}
                require(next.toString().length<=6*1024*1024)
                stored.put("version",version+1).put("rows",next)
                QuotationEdits.validateChanges(c,scope,menu,prior,rows)
                if(fromContact!=null) {
                    require(LocalWork.editorTransaction(c,mapOf(key to snapshot.stamp),mapOf(key to stored)) {
                        QuotationEdits.validateChanges(c,scope,menu,prior,rows)
                        access().contact() && ContactDrafts.allowed(c,scope,menu,fromContact,
                            historicalContact || fromContact.getString("leadId").isEmpty())
                    }) { "This contact form changed. Reopen before creating a quotation." }
                    result.put("contactToken",ContactDrafts.token(key,stored))
                } else LocalWork.save(c,key,stored)
                for(i in 0 until prior.length()) {
                    val before=prior.getJSONObject(i)
                    if(before.optString("kind")!="sft" || before.optString("state")!="sending")continue
                    val after=(0 until next.length()).map {next.getJSONObject(it)}.singleOrNull {it.optString("key")==before.optString("key")}
                    if(after?.optString("state")=="done")ModuleRuntime.quotationChanged(c,scope,menu,before.getJSONObject("input").getString("id"))
                }
                runCatching { EditorFiles.collect(c,key,prior,next) }
                if(runCatching { DocumentSync.hasPending(next) }.getOrDefault(false))runCatching { Edits.schedule(c) }
                result.put("version",version+1)
            }else{
                val active=access()
                result.put("reviewedProcurement",if(ModuleRuntime.enabled(c))1 else 0)
                    .put("syncConnected",PhoneSync.enabled(c,scope) && SavedWebsite.internet(c))
                    .put("version",version).put("rows",EditorAccess.visible(prior) {rowAllowed(it,active)})
                    .put("recoveryAvailable",ContactRecovery.available(c,scope,menu))
            }
            require(current())
            JsonUtf8.text(result.put("ok",true))
        }.getOrElse { JsonUtf8.text(result.put("ok",false).put("message",it.message?.take(240) ?: "Saved work could not be changed. Reopen to review.")) }
    }
}
