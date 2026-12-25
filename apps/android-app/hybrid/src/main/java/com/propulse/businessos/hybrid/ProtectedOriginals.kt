package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

/** Older menus are storage locators, never grants. Inspection and exact receipt
 * reads use the active owner's independent read authority. No original command,
 * epoch, upload or preparation is moved into the active queue. */
internal object ProtectedOriginals {
    private val hash=Regex("[a-f0-9]{64}")
    private val offset=Regex("0|[1-9][0-9]{0,5}")
    private const val PAGE=4
    private const val EVIDENCE_MENUS=64
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    private fun fields(value:JSONObject)=value.keys().asSequence().toSet()
    private fun historyKey(owner:String)="editor:$owner:menu-history"

    sealed interface Reference {
        val sourceMenu:String
        fun json():JSONObject
    }
    data class Settings(override val sourceMenu:String,val organizationId:String,val key:String):Reference {
        override fun json()=JSONObject().put("family","company_settings").put("sourceMenu",sourceMenu).put("organizationId",organizationId).put("key",key)
    }
    data class Material(override val sourceMenu:String,val projectId:String,val materialId:String):Reference {
        override fun json()=JSONObject().put("family","material_transition").put("sourceMenu",sourceMenu).put("projectId",projectId).put("materialId",materialId)
    }
    data class Procurement(override val sourceMenu:String,val operation:String,val projectId:String,val recordId:String):Reference {
        override fun json()=JSONObject().put("family","project_procurement").put("sourceMenu",sourceMenu).put("operation",operation).put("projectId",projectId).put("recordId",recordId)
        val sourceKey get()=ProjectProcurementSources.sourceId(operation,recordId)
    }
    data class Request(override val sourceMenu:String,val operation:String,val projectId:String,val recordId:String):Reference {
        override fun json()=JSONObject().put("family","operation_request").put("sourceMenu",sourceMenu).put("operation",operation).put("projectId",projectId).put("recordId",recordId)
        val sourceKey get()=OperationRequestSources.sourceId(operation,recordId)
    }
    data class WorkOrder(override val sourceMenu:String,val operation:String,val projectId:String,val recordId:String):Reference {
        override fun json()=JSONObject().put("family","operation_work_order").put("sourceMenu",sourceMenu).put("operation",operation).put("projectId",projectId).put("recordId",recordId)
        val sourceKey get()=OperationWorkOrderSources.sourceId(operation,recordId)
    }
    data class LegacyRequest(override val sourceMenu:String,val projectId:String,val key:String):Reference {
        override fun json()=JSONObject().put("family","legacy_request_creation").put("sourceMenu",sourceMenu).put("projectId",projectId).put("key",key)
    }
    data class LegacyWorkOrder(override val sourceMenu:String,val projectId:String,val key:String):Reference {
        override fun json()=JSONObject().put("family","legacy_work_order_record").put("sourceMenu",sourceMenu).put("projectId",projectId).put("key",key)
    }
    data class Stock(override val sourceMenu:String,val identity:OperationStockSources.Identity):Reference {
        override fun json()=identity.json().put("family","operation_stock").put("sourceMenu",sourceMenu)
        val sourceKey get()=identity.sourceId
        val projectId get()=identity.projectId
    }
    data class LegacyStock(override val sourceMenu:String,val projectId:String?,val key:String):Reference {
        override fun json()=JSONObject().put("family","legacy_stock_record").put("sourceMenu",sourceMenu).put("projectId",projectId?:JSONObject.NULL).put("key",key)
    }
    data class Inspection(override val sourceMenu:String,val identity:OperationInspectionSources.Identity):Reference {
        override fun json()=identity.json().put("family","operation_inspection").put("sourceMenu",sourceMenu)
        val sourceKey get()=identity.sourceId
        val projectId get()=identity.projectId
    }
    data class Snag(override val sourceMenu:String,val identity:OperationSnagSources.Identity):Reference {
        override fun json()=identity.json().put("family","operation_snag").put("sourceMenu",sourceMenu)
        val sourceKey get()=identity.sourceId
        val projectId get()=identity.projectId
    }
    data class Structure(override val sourceMenu:String,val identity:OperationStructureSources.Identity):Reference {
        override fun json()=identity.json().put("family","operation_structure").put("sourceMenu",sourceMenu)
        val sourceKey get()=identity.sourceId
        val projectId get()=identity.projectId
    }
    data class Plan(override val sourceMenu:String,val operation:String,val projectId:String,val recordId:String):Reference {
        override fun json()=JSONObject().put("family","operation_plan").put("sourceMenu",sourceMenu).put("operation",operation).put("projectId",projectId).put("recordId",recordId)
        val sourceKey get()=OperationPlanSources.sourceId(operation,recordId)
    }
    data class Handover(override val sourceMenu:String,val operation:String,val projectId:String,val recordId:String):Reference {
        override fun json()=JSONObject().put("family","operation_handover").put("sourceMenu",sourceMenu).put("operation",operation).put("projectId",projectId).put("recordId",recordId)
        val sourceKey get()=OperationHandoverSources.sourceId(operation,recordId)
    }
    data class LegacyStructure(override val sourceMenu:String,val entity:String,val projectId:String,val key:String,val creation:Boolean):Reference {
        override fun json()=JSONObject().put("family",if(creation)"legacy_structure_creation" else "legacy_structure_record").put("sourceMenu",sourceMenu).put("entity",entity).put("projectId",projectId).put("key",key)
    }
    data class LegacyInspection(override val sourceMenu:String,val projectId:String,val key:String,val creation:Boolean):Reference {
        override fun json()=JSONObject().put("family",if(creation)"legacy_inspection_creation" else "legacy_inspection_record").put("sourceMenu",sourceMenu).put("projectId",projectId).put("key",key)
    }
    data class LegacySnag(override val sourceMenu:String,val projectId:String,val key:String):Reference {
        override fun json()=JSONObject().put("family","legacy_snag_record").put("sourceMenu",sourceMenu).put("projectId",projectId).put("key",key)
    }
    data class LegacyPlan(override val sourceMenu:String,val projectId:String,val key:String,val creation:Boolean):Reference {
        override fun json()=JSONObject().put("family",if(creation)"legacy_plan_creation" else "legacy_plan_record").put("sourceMenu",sourceMenu).put("projectId",projectId).put("key",key)
    }
    data class LegacyHandover(override val sourceMenu:String,val projectId:String,val key:String,val creation:Boolean):Reference {
        override fun json()=JSONObject().put("family",if(creation)"legacy_handover_creation" else "legacy_handover_record").put("sourceMenu",sourceMenu).put("projectId",projectId).put("key",key)
    }
    fun reference(value:JSONObject):Reference {
        val menu=value.getString("sourceMenu");require(hash.matches(menu))
        return when(value.getString("family")) {
            "company_settings" -> {
                require(fields(value)==setOf("family","sourceMenu","organizationId","key") && CompanySettingsSources.uuid(value.optString("organizationId")) && CompanySettingsSources.section(value.optString("key"))!=null)
                Settings(menu,value.getString("organizationId"),value.getString("key"))
            }
            "material_transition" -> {
                require(fields(value)==setOf("family","sourceMenu","projectId","materialId") && ProjectMaterialTransitionSources.uuid(value.optString("projectId")) && ProjectMaterialTransitionSources.uuid(value.optString("materialId")))
                Material(menu,value.getString("projectId"),value.getString("materialId"))
            }
            "project_procurement" -> {
                require(fields(value)==setOf("family","sourceMenu","operation","projectId","recordId"))
                val result=Procurement(menu,value.getString("operation"),value.getString("projectId"),value.getString("recordId"))
                require(ProjectProcurementSources.uuid(result.projectId) && ProjectProcurementSources.validLocator(result.projectId,result.sourceKey));result
            }
            "operation_request" -> {
                require(fields(value)==setOf("family","sourceMenu","operation","projectId","recordId"))
                val result=Request(menu,value.getString("operation"),value.getString("projectId"),value.getString("recordId"))
                require(OperationRequestSources.uuid(result.projectId) && OperationRequestSources.validLocator(result.projectId,result.sourceKey));result
            }
            "operation_work_order" -> {
                require(fields(value)==setOf("family","sourceMenu","operation","projectId","recordId"))
                val result=WorkOrder(menu,value.getString("operation"),value.getString("projectId"),value.getString("recordId"))
                require(OperationWorkOrderSources.uuid(result.projectId) && OperationWorkOrderSources.validLocator(result.projectId,result.sourceKey));result
            }
            "legacy_request_creation" -> {
                require(fields(value)==setOf("family","sourceMenu","projectId","key") && OperationRequestSources.uuid(value.optString("projectId")) && OperationRequestSources.uuid(value.optString("key")))
                LegacyRequest(menu,value.getString("projectId"),value.getString("key"))
            }
            "legacy_work_order_record" -> {
                require(fields(value)==setOf("family","sourceMenu","projectId","key") && OperationWorkOrderSources.uuid(value.optString("projectId")) && OperationWorkOrderSources.uuid(value.optString("key")))
                LegacyWorkOrder(menu,value.getString("projectId"),value.getString("key"))
            }
            "operation_stock" -> {
                require(fields(value)==setOf("family","sourceMenu","operation","projectId","mode","recordId"))
                val identity=copy(value);identity.remove("family");identity.remove("sourceMenu")
                Stock(menu,OperationStockSources.identity(identity))
            }
            "legacy_stock_record" -> {
                require(fields(value)==setOf("family","sourceMenu","projectId","key") && OperationStockSources.uuid(value.optString("key")))
                LegacyStock(menu,OperationStockSources.project(value),value.getString("key"))
            }
            "operation_inspection" -> {
                require(fields(value)==setOf("family","sourceMenu","operation","projectId","mode","recordId"))
                val identity=copy(value);identity.remove("family");identity.remove("sourceMenu")
                Inspection(menu,OperationInspectionSources.identity(identity))
            }
            "operation_snag" -> {
                require(fields(value)==setOf("family","sourceMenu","operation","projectId","mode","recordId"))
                val identity=copy(value);identity.remove("family");identity.remove("sourceMenu")
                Snag(menu,OperationSnagSources.identity(identity))
            }
            "operation_structure" -> {
                require(fields(value)==setOf("family","sourceMenu","operation","projectId","planId","mode","recordId"))
                val identity=copy(value);identity.remove("family");identity.remove("sourceMenu")
                Structure(menu,OperationStructureSources.identity(identity))
            }
            "operation_plan" -> {
                require(fields(value)==setOf("family","sourceMenu","operation","projectId","recordId"))
                val result=Plan(menu,value.getString("operation"),value.getString("projectId"),value.getString("recordId"))
                require(OperationPlanSources.uuid(result.projectId) && OperationPlanSources.validLocator(result.projectId,result.sourceKey));result
            }
            "operation_handover" -> {
                require(fields(value)==setOf("family","sourceMenu","operation","projectId","recordId"))
                val result=Handover(menu,value.getString("operation"),value.getString("projectId"),value.getString("recordId"))
                require(OperationHandoverSources.uuid(result.projectId) && OperationHandoverSources.validLocator(result.projectId,result.sourceKey));result
            }
            "legacy_structure_creation","legacy_structure_record" -> {
                require(fields(value)==setOf("family","sourceMenu","entity","projectId","key") && value.optString("entity") in OperationStructureSources.entities && OperationStructureSources.uuid(value.optString("projectId")) && OperationStructureSources.uuid(value.optString("key")))
                LegacyStructure(menu,value.getString("entity"),value.getString("projectId"),value.getString("key"),value.getString("family")=="legacy_structure_creation")
            }
            "legacy_inspection_creation","legacy_inspection_record" -> {
                require(fields(value)==setOf("family","sourceMenu","projectId","key") && OperationInspectionSources.uuid(value.optString("projectId")) && OperationInspectionSources.uuid(value.optString("key")))
                LegacyInspection(menu,value.getString("projectId"),value.getString("key"),value.getString("family")=="legacy_inspection_creation")
            }
            "legacy_snag_record" -> {
                require(fields(value)==setOf("family","sourceMenu","projectId","key") && OperationSnagSources.uuid(value.optString("projectId")) && OperationSnagSources.uuid(value.optString("key")))
                LegacySnag(menu,value.getString("projectId"),value.getString("key"))
            }
            "legacy_plan_creation","legacy_plan_record" -> {
                require(fields(value)==setOf("family","sourceMenu","projectId","key") && OperationPlanSources.uuid(value.optString("projectId")) && OperationPlanSources.uuid(value.optString("key")))
                LegacyPlan(menu,value.getString("projectId"),value.getString("key"),value.getString("family")=="legacy_plan_creation")
            }
            "legacy_handover_creation","legacy_handover_record" -> {
                require(fields(value)==setOf("family","sourceMenu","projectId","key") && OperationHandoverSources.uuid(value.optString("projectId")) && OperationHandoverSources.uuid(value.optString("key")))
                LegacyHandover(menu,value.getString("projectId"),value.getString("key"),value.getString("family")=="legacy_handover_creation")
            }
            else -> error("Unknown protected original family")
        }
    }
    fun storage(owner:String,ref:Reference):String {
        require(reference(ref.json())==ref)
        return when(ref) {
            is Settings -> CompanySettingsDrafts.key(owner,ref.sourceMenu,ref.organizationId,ref.key)
            is Material -> ProjectMaterialTransitionDrafts.key(owner,ref.sourceMenu,ref.projectId,ref.materialId)
            is Procurement -> ProjectProcurementDrafts.key(owner,ref.sourceMenu,ref.projectId,ref.sourceKey)
            is Request -> OperationRequestDrafts.key(owner,ref.sourceMenu,ref.projectId,ref.sourceKey)
            is WorkOrder -> OperationWorkOrderDrafts.key(owner,ref.sourceMenu,ref.projectId,ref.sourceKey)
            is Stock -> OperationStockDrafts.key(owner,ref.sourceMenu,ref.projectId,ref.sourceKey)
            is Inspection -> OperationInspectionDrafts.key(owner,ref.sourceMenu,ref.projectId,ref.sourceKey)
            is Snag -> OperationSnagDrafts.key(owner,ref.sourceMenu,ref.projectId,ref.sourceKey)
            is Structure -> OperationStructureDrafts.key(owner,ref.sourceMenu,ref.projectId,ref.sourceKey)
            is Plan -> OperationPlanDrafts.key(owner,ref.sourceMenu,ref.projectId,ref.sourceKey)
            is Handover -> OperationHandoverDrafts.key(owner,ref.sourceMenu,ref.projectId,ref.sourceKey)
            is LegacyRequest -> EditorRecovery.store(owner,ref.sourceMenu)
            is LegacyWorkOrder -> EditorRecovery.store(owner,ref.sourceMenu)
            is LegacyStock -> EditorRecovery.store(owner,ref.sourceMenu)
            is LegacyInspection -> EditorRecovery.store(owner,ref.sourceMenu)
            is LegacySnag -> EditorRecovery.store(owner,ref.sourceMenu)
            is LegacyStructure -> EditorRecovery.store(owner,ref.sourceMenu)
            is LegacyPlan -> EditorRecovery.store(owner,ref.sourceMenu)
            is LegacyHandover -> EditorRecovery.store(owner,ref.sourceMenu)
        }
    }
    fun menus(owner:String,value:JSONObject):List<String> {
        require(owner.length==73 && CompanySettingsSources.uuid(owner.substringBefore(':')) && CompanySettingsSources.uuid(owner.substringAfter(':')))
        if(value.length()==0)return emptyList()
        require(fields(value)==setOf("format","owner","menus") && value.opt("format")==1 && value.getString("owner")==owner)
        val raw=value.getJSONArray("menus");require(raw.length()<=10000)
        val result=(0 until raw.length()).map {raw.getString(it)}
        require(result.all(hash::matches) && result.distinct().size==result.size);return result.sorted()
    }
    fun references(menu:String,queue:JSONObject):List<Reference> {
        require(hash.matches(menu));val result=mutableListOf<Reference>()
        val settings=CompanySettingsDrafts.sourceIndex(queue)
        for(id in settings.keys().asSequence().sorted())settings.getJSONObject(id).let {result.add(Settings(menu,it.getString("organizationId"),it.getString("sourceKey")))}
        val materials=ProjectMaterialTransitionDrafts.sourceIndex(queue)
        for(id in materials.keys().asSequence().sorted())materials.getJSONObject(id).let {result.add(Material(menu,it.getString("projectId"),it.getString("materialId")))}
        val procurement=ProjectProcurementDrafts.sourceIndex(queue)
        for(id in procurement.keys().asSequence().sorted())procurement.getJSONObject(id).let {
            val (operation,record)=ProjectProcurementSources.locator(it.getString("sourceKey"));result.add(Procurement(menu,operation,it.getString("projectId"),record))
        }
        val requests=OperationRequestDrafts.sourceIndex(queue)
        for(id in requests.keys().asSequence().sorted())requests.getJSONObject(id).let {
            val (operation,record)=OperationRequestSources.locator(it.getString("sourceKey"));result.add(Request(menu,operation,it.getString("projectId"),record))
        }
        val workOrders=OperationWorkOrderDrafts.sourceIndex(queue)
        for(id in workOrders.keys().asSequence().sorted())workOrders.getJSONObject(id).let {
            val (operation,record)=OperationWorkOrderSources.locator(it.getString("sourceKey"));result.add(WorkOrder(menu,operation,it.getString("projectId"),record))
        }
        result.addAll(OperationRequestLegacyOriginals.references(menu,queue))
        result.addAll(OperationWorkOrderLegacyOriginals.references(menu,queue))
        val stocks=OperationStockDrafts.sourceIndex(queue)
        for(id in stocks.keys().asSequence().sorted())stocks.getJSONObject(id).let {result.add(Stock(menu,OperationStockSources.locator(OperationStockSources.project(it),it.getString("sourceKey"))))}
        result.addAll(OperationStockLegacyOriginals.references(menu,queue))
        val inspections=OperationInspectionDrafts.sourceIndex(queue)
        for(id in inspections.keys().asSequence().sorted())inspections.getJSONObject(id).let {result.add(Inspection(menu,OperationInspectionSources.locator(it.getString("projectId"),it.getString("sourceKey"))))}
        val snags=OperationSnagDrafts.sourceIndex(queue)
        for(id in snags.keys().asSequence().sorted())snags.getJSONObject(id).let {result.add(Snag(menu,OperationSnagSources.locator(it.getString("projectId"),it.getString("sourceKey"))))}
        val structures=OperationStructureDrafts.sourceIndex(queue)
        for(id in structures.keys().asSequence().sorted())structures.getJSONObject(id).let {result.add(Structure(menu,OperationStructureSources.locator(it.getString("projectId"),it.getString("sourceKey"))))}
        val plans=OperationPlanDrafts.sourceIndex(queue)
        for(id in plans.keys().asSequence().sorted())plans.getJSONObject(id).let {
            val (operation,record)=OperationPlanSources.locator(it.getString("sourceKey"));result.add(Plan(menu,operation,it.getString("projectId"),record))
        }
        result.addAll(OperationInspectionLegacyOriginals.references(menu,queue))
        result.addAll(OperationSnagLegacyOriginals.references(menu,queue))
        result.addAll(OperationStructureLegacyOriginals.references(menu,queue))
        result.addAll(OperationPlanLegacyOriginals.references(menu,queue))
        val handovers=OperationHandoverDrafts.sourceIndex(queue)
        for(id in handovers.keys().asSequence().sorted())handovers.getJSONObject(id).let {
            val (operation,record)=OperationHandoverSources.locator(it.getString("sourceKey"));result.add(Handover(menu,operation,it.getString("projectId"),record))
        }
        result.addAll(OperationHandoverLegacyOriginals.references(menu,queue))
        require(result.distinct().size==result.size);return result
    }
    fun document(owner:String,ref:Reference,value:JSONObject):JSONObject {
        require(value.length()>0);storage(owner,ref)
        return when(ref) {
            is Settings -> CompanySettingsDrafts.document(owner,ref.sourceMenu,ref.organizationId,ref.key,value)
            is Material -> ProjectMaterialTransitionDrafts.document(owner,ref.sourceMenu,ref.projectId,ref.materialId,value)
            is Procurement -> ProjectProcurementDrafts.document(owner,ref.sourceMenu,ref.projectId,ref.sourceKey,value)
            is Request -> OperationRequestDrafts.document(owner,ref.sourceMenu,ref.projectId,ref.sourceKey,value)
            is WorkOrder -> OperationWorkOrderDrafts.document(owner,ref.sourceMenu,ref.projectId,ref.sourceKey,value)
            is Stock -> OperationStockDrafts.document(owner,ref.sourceMenu,ref.projectId,ref.sourceKey,value)
            is Inspection -> OperationInspectionDrafts.document(owner,ref.sourceMenu,ref.projectId,ref.sourceKey,value)
            is Snag -> OperationSnagDrafts.document(owner,ref.sourceMenu,ref.projectId,ref.sourceKey,value)
            is Structure -> OperationStructureDrafts.document(owner,ref.sourceMenu,ref.projectId,ref.sourceKey,value)
            is Plan -> OperationPlanDrafts.document(owner,ref.sourceMenu,ref.projectId,ref.sourceKey,value)
            is Handover -> OperationHandoverDrafts.document(owner,ref.sourceMenu,ref.projectId,ref.sourceKey,value)
            is LegacyRequest -> copy(value).also {require(it.optString("owner")==owner && it.optString("menu")==ref.sourceMenu)}
            is LegacyWorkOrder -> copy(value).also {require(it.optString("owner")==owner && it.optString("menu")==ref.sourceMenu)}
            is LegacyStock -> copy(value).also {require(it.optString("owner")==owner && it.optString("menu")==ref.sourceMenu)}
            is LegacyInspection -> copy(value).also {require(it.optString("owner")==owner && it.optString("menu")==ref.sourceMenu)}
            is LegacySnag -> copy(value).also {require(it.optString("owner")==owner && it.optString("menu")==ref.sourceMenu)}
            is LegacyStructure -> copy(value).also {require(it.optString("owner")==owner && it.optString("menu")==ref.sourceMenu)}
            is LegacyPlan -> copy(value).also {require(it.optString("owner")==owner && it.optString("menu")==ref.sourceMenu)}
            is LegacyHandover -> copy(value).also {require(it.optString("owner")==owner && it.optString("menu")==ref.sourceMenu)}
        }
    }
    fun inspect(ref:Reference,data:JSONObject,queue:JSONObject):JSONObject {
        document(data.getString("owner"),ref,data)
        return when(ref) {
            is Settings -> CompanySettingsDrafts.inspectOriginal(data,queue)
            is Material -> ProjectMaterialTransitionDrafts.inspectOriginal(data,queue)
            is Procurement -> ProjectProcurementDrafts.inspectOriginal(data,queue)
            is Request -> OperationRequestDrafts.inspectOriginal(data,queue)
            is WorkOrder -> OperationWorkOrderDrafts.inspectOriginal(data,queue)
            is Stock -> OperationStockDrafts.inspectOriginal(data,queue)
            is Inspection -> OperationInspectionDrafts.inspectOriginal(data,queue)
            is Snag -> OperationSnagDrafts.inspectOriginal(data,queue)
            is Structure -> OperationStructureDrafts.inspectOriginal(data,queue)
            is Plan -> OperationPlanDrafts.inspectOriginal(data,queue)
            is Handover -> OperationHandoverDrafts.inspectOriginal(data,queue)
            is LegacyRequest -> OperationRequestLegacyOriginals.inspect(ref,queue)
            is LegacyWorkOrder -> OperationWorkOrderLegacyOriginals.inspect(ref,queue)
            is LegacyStock -> OperationStockLegacyOriginals.inspect(ref,queue)
            is LegacyInspection -> OperationInspectionLegacyOriginals.inspect(ref,queue)
            is LegacySnag -> OperationSnagLegacyOriginals.inspect(ref,queue)
            is LegacyStructure -> OperationStructureLegacyOriginals.inspect(ref,queue)
            is LegacyPlan -> OperationPlanLegacyOriginals.inspect(ref,queue)
            is LegacyHandover -> OperationHandoverLegacyOriginals.inspect(ref,queue)
        }
    }
    private fun slot(ref:Reference,data:JSONObject):JSONObject?=when(ref) {
        is Settings -> CompanySettingsDrafts.originalSlot(data)
        is Material -> ProjectMaterialTransitionDrafts.originalSlot(data)
        is Procurement -> ProjectProcurementDrafts.originalSlot(data)
        is Request -> OperationRequestDrafts.originalSlot(data)
        is WorkOrder -> OperationWorkOrderDrafts.originalSlot(data)
        is Stock -> OperationStockDrafts.originalSlot(data)
        is Inspection -> OperationInspectionDrafts.originalSlot(data)
        is Snag -> OperationSnagDrafts.originalSlot(data)
        is Structure -> OperationStructureDrafts.originalSlot(data)
        is Plan -> OperationPlanDrafts.originalSlot(data)
        is Handover -> OperationHandoverDrafts.originalSlot(data)
        is LegacyRequest -> null
        is LegacyWorkOrder -> null
        is LegacyStock -> null
        is LegacyInspection -> null
        is LegacySnag -> null
        is LegacyStructure -> null
        is LegacyPlan -> null
        is LegacyHandover -> null
    }
    fun history(ref:Reference,data:JSONObject,id:String,meta:JSONObject,archive:JSONObject):JSONObject {
        document(data.getString("owner"),ref,data)
        return when(ref) {
            is Settings -> CompanySettingsDrafts.originalHistory(data,id,meta,archive)
            is Material -> ProjectMaterialTransitionDrafts.originalHistory(data,id,meta,archive)
            is Procurement -> ProjectProcurementDrafts.originalHistory(data,id,meta,archive)
            is Request -> OperationRequestDrafts.originalHistory(data,id,meta,archive)
            is WorkOrder -> OperationWorkOrderDrafts.originalHistory(data,id,meta,archive)
            is Stock -> OperationStockDrafts.originalHistory(data,id,meta,archive)
            is Inspection -> OperationInspectionDrafts.originalHistory(data,id,meta,archive)
            is Snag -> OperationSnagDrafts.originalHistory(data,id,meta,archive)
            is Structure -> OperationStructureDrafts.originalHistory(data,id,meta,archive)
            is Plan -> OperationPlanDrafts.originalHistory(data,id,meta,archive)
            is Handover -> OperationHandoverDrafts.originalHistory(data,id,meta,archive)
            is LegacyRequest -> error("Legacy request evidence has no typed receipt or archive")
            is LegacyWorkOrder -> error("Legacy work order evidence has no typed receipt or archive")
            is LegacyStock -> error("Legacy stock evidence has no typed receipt or archive")
            is LegacyInspection -> error("Legacy inspection evidence has no typed receipt or archive")
            is LegacySnag -> error("Legacy snag evidence has no typed receipt or archive")
            is LegacyStructure -> error("Legacy structure evidence has no typed receipt or archive")
            is LegacyPlan -> error("Legacy plan evidence has no typed receipt or archive")
            is LegacyHandover -> error("Legacy handover evidence has no typed receipt or archive")
        }
    }
    private fun archived(ref:Reference,data:JSONObject,id:String,meta:JSONObject,archive:JSONObject):JSONObject=when(ref) {
        is Settings -> CompanySettingsDrafts.archived(data,id,meta,archive)
        is Material -> ProjectMaterialTransitionDrafts.archived(data,id,meta,archive)
        is Procurement -> ProjectProcurementDrafts.archived(data,id,meta,archive)
        is Request -> OperationRequestDrafts.archived(data,id,meta,archive)
        is WorkOrder -> OperationWorkOrderDrafts.archived(data,id,meta,archive)
        is Stock -> OperationStockDrafts.archived(data,id,meta,archive)
        is Inspection -> OperationInspectionDrafts.archived(data,id,meta,archive)
        is Snag -> OperationSnagDrafts.archived(data,id,meta,archive)
        is Structure -> OperationStructureDrafts.archived(data,id,meta,archive)
        is Plan -> OperationPlanDrafts.archived(data,id,meta,archive)
        is Handover -> OperationHandoverDrafts.archived(data,id,meta,archive)
        is LegacyRequest -> error("Legacy request evidence has no typed receipt or archive")
        is LegacyWorkOrder -> error("Legacy work order evidence has no typed receipt or archive")
        is LegacyStock -> error("Legacy stock evidence has no typed receipt or archive")
        is LegacyInspection -> error("Legacy inspection evidence has no typed receipt or archive")
        is LegacySnag -> error("Legacy snag evidence has no typed receipt or archive")
        is LegacyStructure -> error("Legacy structure evidence has no typed receipt or archive")
        is LegacyPlan -> error("Legacy plan evidence has no typed receipt or archive")
        is LegacyHandover -> error("Legacy handover evidence has no typed receipt or archive")
    }
    fun prepareReceipt(ref:Reference,data:JSONObject,queue:JSONObject,operation:String,stamps:Map<String,String>,activeMenu:String):JSONObject {
        require(ref.sourceMenu!=activeMenu);document(data.getString("owner"),ref,data)
        return when(ref) {
            is Settings -> CompanySettingsDrafts.prepareReceipt(data,queue,operation,stamps,activeMenu)
            is Material -> ProjectMaterialTransitionDrafts.prepareReceipt(data,queue,operation,stamps,activeMenu)
            is Procurement -> ProjectProcurementDrafts.prepareReceipt(data,queue,operation,stamps,activeMenu)
            is Request -> OperationRequestDrafts.prepareReceipt(data,queue,operation,stamps,activeMenu)
            is WorkOrder -> OperationWorkOrderDrafts.prepareReceipt(data,queue,operation,stamps,activeMenu)
            is Stock -> OperationStockDrafts.prepareReceipt(data,queue,operation,stamps,activeMenu)
            is Inspection -> OperationInspectionDrafts.prepareReceipt(data,queue,operation,stamps,activeMenu)
            is Snag -> OperationSnagDrafts.prepareReceipt(data,queue,operation,stamps,activeMenu)
            is Structure -> OperationStructureDrafts.prepareReceipt(data,queue,operation,stamps,activeMenu)
            is Plan -> OperationPlanDrafts.prepareReceipt(data,queue,operation,stamps,activeMenu)
            is Handover -> OperationHandoverDrafts.prepareReceipt(data,queue,operation,stamps,activeMenu)
            is LegacyRequest -> error("Legacy request evidence has no typed receipt or archive")
            is LegacyWorkOrder -> error("Legacy work order evidence has no typed receipt or archive")
            is LegacyStock -> error("Legacy stock evidence has no typed receipt or archive")
            is LegacyInspection -> error("Legacy inspection evidence has no typed receipt or archive")
            is LegacySnag -> error("Legacy snag evidence has no typed receipt or archive")
            is LegacyStructure -> error("Legacy structure evidence has no typed receipt or archive")
            is LegacyPlan -> error("Legacy plan evidence has no typed receipt or archive")
            is LegacyHandover -> error("Legacy handover evidence has no typed receipt or archive")
        }
    }
    data class Acknowledgement(val data:JSONObject,val queue:JSONObject,val acknowledged:Boolean,val capacityHold:Boolean=false)
    fun reconcile(ref:Reference,data:JSONObject,queue:JSONObject,operation:String,proof:String,result:JSONObject,stamps:Map<String,String>,activeMenu:String):Acknowledgement {
        require(ref.sourceMenu!=activeMenu);document(data.getString("owner"),ref,data)
        return when(ref) {
            is Settings -> CompanySettingsDrafts.reconcile(data,queue,operation,proof,result,stamps,activeMenu).let {Acknowledgement(it.data,it.queue,it.acknowledged)}
            is Material -> ProjectMaterialTransitionDrafts.reconcile(data,queue,operation,proof,result,stamps,activeMenu).let {Acknowledgement(it.data,it.queue,it.acknowledged)}
            is Procurement -> ProjectProcurementDrafts.reconcile(data,queue,operation,proof,result,stamps,activeMenu).let {Acknowledgement(it.data,it.queue,it.acknowledged)}
            is Request -> OperationRequestDrafts.reconcile(data,queue,operation,proof,result,stamps,activeMenu).let {Acknowledgement(it.data,it.queue,it.acknowledged)}
            is WorkOrder -> OperationWorkOrderDrafts.reconcile(data,queue,operation,proof,result,stamps,activeMenu).let {Acknowledgement(it.data,it.queue,it.acknowledged)}
            is Stock -> OperationStockDrafts.reconcile(data,queue,operation,proof,result,stamps,activeMenu).let {Acknowledgement(it.data,it.queue,it.acknowledged,it.capacityHold)}
            is Inspection -> OperationInspectionDrafts.reconcile(data,queue,operation,proof,result,stamps,activeMenu).let {Acknowledgement(it.data,it.queue,it.acknowledged)}
            is Snag -> OperationSnagDrafts.reconcile(data,queue,operation,proof,result,stamps,activeMenu).let {Acknowledgement(it.data,it.queue,it.acknowledged,it.capacityHold)}
            is Structure -> OperationStructureDrafts.reconcile(data,queue,operation,proof,result,stamps,activeMenu).let {Acknowledgement(it.data,it.queue,it.acknowledged)}
            is Plan -> OperationPlanDrafts.reconcile(data,queue,operation,proof,result,stamps,activeMenu).let {Acknowledgement(it.data,it.queue,it.acknowledged)}
            is Handover -> OperationHandoverDrafts.reconcile(data,queue,operation,proof,result,stamps,activeMenu).let {Acknowledgement(it.data,it.queue,it.acknowledged)}
            is LegacyRequest -> error("Legacy request evidence has no typed receipt or archive")
            is LegacyWorkOrder -> error("Legacy work order evidence has no typed receipt or archive")
            is LegacyStock -> error("Legacy stock evidence has no typed receipt or archive")
            is LegacyInspection -> error("Legacy inspection evidence has no typed receipt or archive")
            is LegacySnag -> error("Legacy snag evidence has no typed receipt or archive")
            is LegacyStructure -> error("Legacy structure evidence has no typed receipt or archive")
            is LegacyPlan -> error("Legacy plan evidence has no typed receipt or archive")
            is LegacyHandover -> error("Legacy handover evidence has no typed receipt or archive")
        }
    }

    data class Observation(val value:JSONObject,val stamp:String)
    private fun observe(c:Context,key:String)=LocalWork.editorSnapshot(c,key).let {Observation(it.value,it.stamp)}
    data class Evidence(val pending:Boolean=false,val acknowledgedVersion:Long=-1) {
        fun allows(version:Long)=!pending && acknowledgedVersion<version
        fun merge(other:Evidence)=Evidence(pending || other.pending,maxOf(acknowledgedVersion,other.acknowledgedVersion))
    }
    data class EvidenceScan(val evidence:Evidence,val expected:Map<String,String>)
    /** A bounded incomplete or malformed lineage holds dispatch. It does not block raw preparation. */
    fun scan(owner:String,activeMenu:String,ref:Reference,target:JSONObject,input:JSONObject?=null,load:(String)->Observation):EvidenceScan {
        require(ref.sourceMenu==activeMenu);storage(owner,ref)
        val expected=linkedMapOf<String,String>();var found=Evidence()
        return try {
            val lineage=load(historyKey(owner));expected[historyKey(owner)]=lineage.stamp
            val known=menus(owner,lineage.value);require(activeMenu in known)
            val older=known.filter {it!=activeMenu}
            require(older.size<=EVIDENCE_MENUS)
            for(menu in older) {
                val old=reference(copy(ref.json()).put("sourceMenu",menu));val queueKey=EditorRecovery.store(owner,menu)
                val queue=load(queueKey);expected[queueKey]=queue.stamp
                val locators=references(menu,queue.value);val sourceKey=storage(owner,old);val source=load(sourceKey);expected[sourceKey]=source.stamp
                require(old !in locators || source.value.length()>0)
                val data=if(source.value.length()==0)null else document(owner,old,source.value).also {
                    require(old in locators);inspect(old,it,queue.value)
                }
                val evidence=when(ref) {
                    is Settings -> {
                        val selected=CompanySettingsSources.target(target)
                        require(selected.organizationId==ref.organizationId && selected.id==ref.key)
                        val e=if(data==null)CompanySettingsCommands.evidence(queue.value,selected) else CompanySettingsDrafts.evidence(data,queue.value,selected,null)
                        Evidence(e.pending,e.acknowledgedVersion)
                    }
                    is Material -> {
                        val selected=ProjectMaterialTransitionSources.target(target)
                        require(selected.projectId==ref.projectId && selected.id==ref.materialId)
                        val e=if(data==null)ProjectMaterialTransitionCommands.evidence(queue.value,selected) else ProjectMaterialTransitionDrafts.evidence(data,queue.value,selected,null)
                        Evidence(e.pending,e.acknowledgedVersion)
                    }
                    is Procurement -> {
                        val selected=ProjectProcurementSources.target(target)
                        require(selected.projectId==ref.projectId && selected.id==ref.sourceKey)
                        val e=if(data==null)ProjectProcurementCommands.evidence(queue.value,selected) else ProjectProcurementDrafts.evidence(data,queue.value,selected,null)
                        Evidence(e.pending,e.acknowledgedVersion)
                    }
                    is Request -> {
                        val selected=OperationRequestSources.target(target)
                        require(selected.projectId==ref.projectId && selected.id==ref.sourceKey)
                        val checked=OperationRequestDrafts.queueEvidence(owner,menu,queue.value,selected,null,input,load)
                        expected.putAll(checked.expected);checked.evidence
                    }
                    is WorkOrder -> {
                        val selected=OperationWorkOrderSources.target(target)
                        require(selected.projectId==ref.projectId && selected.id==ref.sourceKey)
                        val checked=OperationWorkOrderDrafts.queueEvidence(owner,menu,queue.value,selected,null,input,load)
                        expected.putAll(checked.expected);checked.evidence
                    }
                    is Stock -> {
                        val selected=OperationStockSources.target(target);require(selected.identity==ref.identity)
                        val checked=OperationStockDrafts.queueEvidence(owner,menu,queue.value,selected,null,input,load)
                        expected.putAll(checked.expected);checked.evidence
                    }
                    is Inspection -> {
                        val selected=OperationInspectionSources.target(target);require(selected.identity==ref.identity)
                        val checked=OperationInspectionDrafts.queueEvidence(owner,menu,queue.value,selected,null,input,load)
                        expected.putAll(checked.expected);checked.evidence
                    }
                    is Snag -> {
                        val selected=OperationSnagSources.target(target);require(selected.identity==ref.identity)
                        val checked=OperationSnagDrafts.queueEvidence(owner,menu,queue.value,selected,null,input,load)
                        expected.putAll(checked.expected);checked.evidence
                    }
                    is Structure -> {
                        val selected=OperationStructureSources.target(target);require(selected.identity==ref.identity)
                        val checked=OperationStructureDrafts.queueEvidence(owner,menu,queue.value,selected,null,input,load)
                        expected.putAll(checked.expected);checked.evidence
                    }
                    is Plan -> {
                        val selected=OperationPlanSources.target(target)
                        require(selected.projectId==ref.projectId && selected.id==ref.sourceKey)
                        val checked=OperationPlanDrafts.queueEvidence(owner,menu,queue.value,selected,null,input,load)
                        expected.putAll(checked.expected);checked.evidence
                    }
                    is Handover -> {
                        val selected=OperationHandoverSources.target(target)
                        require(selected.projectId==ref.projectId && selected.id==ref.sourceKey)
                        val checked=OperationHandoverDrafts.queueEvidence(owner,menu,queue.value,selected,null,input,load)
                        expected.putAll(checked.expected);checked.evidence
                    }
                    is LegacyRequest -> error("Legacy request evidence never authorizes a submission")
                    is LegacyWorkOrder -> error("Legacy work order evidence never authorizes a submission")
                    is LegacyStock -> error("Legacy stock evidence never authorizes a submission")
                    is LegacyInspection -> error("Legacy inspection evidence never authorizes a submission")
                    is LegacySnag -> error("Legacy snag evidence never authorizes a submission")
                    is LegacyStructure -> error("Legacy structure evidence never authorizes a submission")
                    is LegacyPlan -> error("Legacy plan evidence never authorizes a submission")
                    is LegacyHandover -> error("Legacy handover evidence never authorizes a submission")
                }
                // Older generic commands are held by the ordinary editor, but
                // their unresolved outcome must not disappear at a menu change.
                val rows=queue.value.optJSONArray("rows")?:JSONArray()
                val legacyPending=(0 until rows.length()).any {index->
                    val row=rows.getJSONObject(index);val input=row.optJSONObject("input")
                    row.optString("state") in setOf("pending","sending","review") && when(ref) {
                        is Settings -> CompanySettingsCommands.legacy(row) &&
                            (row.optString("kind")=="workflow" && CompanySettingsSources.section(ref.key)=="workflow" ||
                                row.optString("kind")=="record" && CompanySettingsSources.section(ref.key) in setOf("branding","draft_branding"))
                        is Material -> ProjectMaterialTransitionCommands.legacy(row) &&
                            (input?.optString("projectId").isNullOrBlank() || input?.optString("projectId")==ref.projectId)
                        is Procurement -> ProjectProcurementCommands.legacy(row) &&
                            (input?.optString("projectId").isNullOrBlank() || input?.optString("projectId")==ref.projectId)
                        is Request -> OperationRequestCommands.legacy(row) &&
                            (input?.optString("projectId").isNullOrBlank() || input?.optString("projectId")==ref.projectId)
                        is WorkOrder -> OperationWorkOrderCommands.legacy(row) &&
                            (input?.optString("projectId").isNullOrBlank() || input?.optString("projectId")==ref.projectId)
                        is Stock -> false
                        is Inspection -> false
                        is Snag -> false
                        is Structure -> false
                        is Plan -> false // Its typed scan applies the exact plan/record legacy interlocks.
                        is Handover -> false // Its typed scan applies the exact plan/record legacy interlocks.
                        is LegacyRequest -> false
                        is LegacyWorkOrder -> false
                        is LegacyStock -> false
                        is LegacyInspection -> false
                        is LegacySnag -> false
                        is LegacyStructure -> false
                        is LegacyPlan -> false
                        is LegacyHandover -> false
                    }
                }
                found=found.merge(evidence).merge(Evidence(pending=legacyPending))
            }
            EvidenceScan(found,expected)
        } catch(_:Exception) {EvidenceScan(found.merge(Evidence(pending=true)),expected)}
    }
    data class EvidenceGuard(val owner:String,val menu:String,val session:String,val evidence:Evidence,val expected:Map<String,String>) {
        fun current(c:Context)=EditorRecovery.current(c,owner,menu) && LocalWork.session(c)==session &&
            expected.all {(key,stamp)->LocalWork.editorSnapshot(c,key).stamp==stamp}
        fun allows(version:Long)=evidence.allows(version)
    }
    private fun evidence(c:Context,owner:String,menu:String,ref:Reference,target:JSONObject,input:JSONObject?=null):EvidenceGuard {
        require(EditorRecovery.current(c,owner,menu));val session=LocalWork.session(c)
        val scanned=scan(owner,menu,ref,target,input) {observe(c,it)}
        return EvidenceGuard(owner,menu,session,scanned.evidence,scanned.expected).also {require(it.current(c))}
    }
    fun evidence(c:Context,owner:String,menu:String,target:CompanySettingsSources.Target)=evidence(c,owner,menu,Settings(menu,target.organizationId,target.id),target.json())
    fun evidence(c:Context,owner:String,menu:String,target:ProjectMaterialTransitionSources.Target)=evidence(c,owner,menu,Material(menu,target.projectId,target.id),target.json())
    fun evidence(c:Context,owner:String,menu:String,target:ProjectProcurementSources.Target)=evidence(c,owner,menu,Procurement(menu,target.operation,target.projectId,target.recordId),target.json())
    fun evidence(c:Context,owner:String,menu:String,target:OperationRequestSources.Target,input:JSONObject?=null)=evidence(c,owner,menu,Request(menu,target.operation,target.projectId,target.recordId),target.json(),input)
    fun evidence(c:Context,owner:String,menu:String,target:OperationWorkOrderSources.Target,input:JSONObject?=null)=evidence(c,owner,menu,WorkOrder(menu,target.operation,target.projectId,target.recordId),target.json(),input)
    fun evidence(c:Context,owner:String,menu:String,target:OperationStockSources.Selection,input:JSONObject?=null)=evidence(c,owner,menu,Stock(menu,target.identity),target.json(),input)
    fun evidence(c:Context,owner:String,menu:String,target:OperationInspectionSources.Selection,input:JSONObject?=null)=evidence(c,owner,menu,Inspection(menu,target.identity),target.json(),input)
    fun evidence(c:Context,owner:String,menu:String,target:OperationSnagSources.Selection,input:JSONObject?=null)=evidence(c,owner,menu,Snag(menu,target.identity),target.json(),input)
    fun evidence(c:Context,owner:String,menu:String,target:OperationStructureSources.Selection,input:JSONObject?=null)=evidence(c,owner,menu,Structure(menu,target.identity),target.json(),input)
    fun evidence(c:Context,owner:String,menu:String,target:OperationPlanSources.Target,input:JSONObject?=null)=evidence(c,owner,menu,Plan(menu,target.operation,target.projectId,target.recordId),target.json(),input)
    fun evidence(c:Context,owner:String,menu:String,target:OperationHandoverSources.Target,input:JSONObject?=null)=evidence(c,owner,menu,Handover(menu,target.operation,target.projectId,target.recordId),target.json(),input)
    fun held(view:JSONObject,evidence:Evidence,version:Long):JSONObject {
        if(evidence.allows(version))return view
        return view.put("canSubmit",false).put("canStartCurrent",false).put("canStartFresh",false)
            .put("message","An earlier workspace has an unresolved or already acknowledged original. Review its exact saved work before another submission.")
    }

    private data class Read(val owner:String,val activeMenu:String,val session:String,val ref:Reference,val data:JSONObject,val queue:JSONObject,
                            val shown:JSONObject,val expected:Map<String,String>,val authority:Map<String,String>) {
        val source get()=storage(owner,ref)
        val queueKey get()=EditorRecovery.store(owner,ref.sourceMenu)
        fun receiptStamps()=expected.filterKeys {it==source || it==queueKey || it==historyKey(owner) || it in authority}
    }
    private fun authority(c:Context,owner:String,menu:String,ref:Reference):Map<String,String> = when(ref) {
        is Settings -> CompanySettingsSources.readSection(c,owner,menu,ref.organizationId,ref.key).expected
        is Material -> ProjectScheduleSources.readProject(c,owner,menu,ref.projectId).expected
        is Procurement -> ProjectScheduleSources.readProject(c,owner,menu,ref.projectId).expected
        is Request -> OperationRequestSources.readProject(c,owner,menu,ref.projectId).expected
        is WorkOrder -> OperationWorkOrderSources.readProject(c,owner,menu,ref.projectId).expected
        is Stock -> OperationStockSources.readScope(c,owner,menu,ref.projectId).expected
        is Inspection -> OperationInspectionSources.readProject(c,owner,menu,ref.projectId).expected
        is Snag -> OperationSnagSources.readProject(c,owner,menu,ref.projectId).expected
        is Structure -> OperationStructureSources.readProject(c,owner,menu,ref.identity.entity,ref.projectId).expected
        is Plan -> OperationPlanSources.readProject(c,owner,menu,ref.projectId).expected
        is Handover -> OperationHandoverSources.readProject(c,owner,menu,ref.projectId).expected
        is LegacyRequest -> OperationRequestSources.readProject(c,owner,menu,ref.projectId).expected
        is LegacyWorkOrder -> OperationWorkOrderSources.readProject(c,owner,menu,ref.projectId).expected
        is LegacyStock -> OperationStockSources.readScope(c,owner,menu,ref.projectId).expected
        is LegacyInspection -> OperationInspectionSources.readProject(c,owner,menu,ref.projectId).expected
        is LegacySnag -> OperationSnagSources.readProject(c,owner,menu,ref.projectId).expected
        is LegacyStructure -> OperationStructureSources.readProject(c,owner,menu,ref.entity,ref.projectId).expected
        is LegacyPlan -> OperationPlanSources.readProject(c,owner,menu,ref.projectId).expected
        is LegacyHandover -> OperationHandoverSources.readProject(c,owner,menu,ref.projectId).expected
    }
    private fun current(c:Context,read:Read):Boolean=runCatching {
        ModuleRuntime.enabled(c) && EditorRecovery.current(c,read.owner,read.activeMenu) && LocalWork.session(c)==read.session &&
            authority(c,read.owner,read.activeMenu,read.ref)==read.authority &&
            read.expected.all {(key,stamp)->(if(key in read.authority)LocalWork.moduleSnapshot(c,key) else LocalWork.editorSnapshot(c,key)).stamp==stamp}
    }.getOrDefault(false)
    private fun attachments(c:Context,owner:String,ref:Reference,value:JSONObject?):CompanySettingsFiles.Snapshots =
        if(ref is Settings && value!=null)CompanySettingsFiles.read(c,owner,ref.sourceMenu,value) else CompanySettingsFiles.Snapshots(JSONObject(),emptyMap())
    private fun read(c:Context,owner:String,activeMenu:String,ref:Reference):Read {
        require(ModuleRuntime.enabled(c) && EditorRecovery.current(c,owner,activeMenu) && ref.sourceMenu!=activeMenu)
        val session=LocalWork.session(c);val lineage=observe(c,historyKey(owner));require(ref.sourceMenu in menus(owner,lineage.value))
        val access=authority(c,owner,activeMenu,ref)
        val queueKey=EditorRecovery.store(owner,ref.sourceMenu);val queue=observe(c,queueKey);require(ref is LegacySnag || ref is LegacyInspection || ref is LegacyPlan || ref in references(ref.sourceMenu,queue.value))
        if(ref is LegacyStock) {
            val data=JSONObject().put("owner",owner).put("menu",ref.sourceMenu)
            val shown=OperationStockLegacyOriginals.inspect(ref,queue.value)
            return Read(owner,activeMenu,session,ref,data,queue.value,shown,mapOf(historyKey(owner) to lineage.stamp,queueKey to queue.stamp)+access,access).also {require(current(c,it))}
        }
        if(ref is LegacyRequest) {
            val data=JSONObject().put("owner",owner).put("menu",ref.sourceMenu)
            val shown=OperationRequestLegacyOriginals.inspect(ref,queue.value)
            return Read(owner,activeMenu,session,ref,data,queue.value,shown,mapOf(historyKey(owner) to lineage.stamp,queueKey to queue.stamp)+access,access).also {require(current(c,it))}
        }
        if(ref is LegacyWorkOrder) {
            val data=JSONObject().put("owner",owner).put("menu",ref.sourceMenu)
            val shown=OperationWorkOrderLegacyOriginals.inspect(ref,queue.value)
            return Read(owner,activeMenu,session,ref,data,queue.value,shown,mapOf(historyKey(owner) to lineage.stamp,queueKey to queue.stamp)+access,access).also {require(current(c,it))}
        }
        if(ref is LegacyPlan) {
            val header=OperationPlanSources.readProject(c,owner,activeMenu,ref.projectId).header
            require(OperationPlanLegacyOriginals.matches(OperationPlanLegacyOriginals.row(ref,queue.value),header,ref.projectId))
            val data=JSONObject().put("owner",owner).put("menu",ref.sourceMenu)
            val shown=OperationPlanLegacyOriginals.inspect(ref,queue.value)
            return Read(owner,activeMenu,session,ref,data,queue.value,shown,mapOf(historyKey(owner) to lineage.stamp,queueKey to queue.stamp)+access,access).also {require(current(c,it))}
        }
        if(ref is LegacyInspection) {
            val header=OperationInspectionSources.readProject(c,owner,activeMenu,ref.projectId).header
            require(OperationInspectionLegacyOriginals.matches(OperationInspectionLegacyOriginals.row(ref,queue.value),header,ref.projectId))
            val data=JSONObject().put("owner",owner).put("menu",ref.sourceMenu);val shown=OperationInspectionLegacyOriginals.inspect(ref,queue.value)
            return Read(owner,activeMenu,session,ref,data,queue.value,shown,mapOf(historyKey(owner) to lineage.stamp,queueKey to queue.stamp)+access,access).also {require(current(c,it))}
        }
        if(ref is LegacySnag) {
            val header=OperationSnagSources.readProject(c,owner,activeMenu,ref.projectId).header
            val retained=requireNotNull(OperationSnagLegacyOriginals.proof(c,owner,activeMenu,OperationSnagLegacyOriginals.row(ref,queue.value),header,ref.projectId))
            val data=JSONObject().put("owner",owner).put("menu",ref.sourceMenu);val shown=OperationSnagLegacyOriginals.inspect(ref,queue.value)
            return Read(owner,activeMenu,session,ref,data,queue.value,shown,mapOf(historyKey(owner) to lineage.stamp,queueKey to queue.stamp)+access+retained,access).also {require(current(c,it))}
        }
        if(ref is LegacyStructure) {
            val data=JSONObject().put("owner",owner).put("menu",ref.sourceMenu);val shown=OperationStructureLegacyOriginals.inspect(ref,queue.value)
            return Read(owner,activeMenu,session,ref,data,queue.value,shown,mapOf(historyKey(owner) to lineage.stamp,queueKey to queue.stamp)+access,access).also {require(current(c,it))}
        }
        if(ref is LegacyHandover) {
            val data=JSONObject().put("owner",owner).put("menu",ref.sourceMenu)
            val shown=OperationHandoverLegacyOriginals.inspect(ref,queue.value)
            return Read(owner,activeMenu,session,ref,data,queue.value,shown,mapOf(historyKey(owner) to lineage.stamp,queueKey to queue.stamp)+access,access).also {require(current(c,it))}
        }
        val source=storage(owner,ref);val before=observe(c,source);val data=document(owner,ref,before.value)
        val shown=inspect(ref,data,queue.value);val files=attachments(c,owner,ref,slot(ref,data))
        shown.put("attachments",if(ref is Settings)files.descriptors else JSONObject.NULL)
        val expected=mapOf(historyKey(owner) to lineage.stamp,queueKey to queue.stamp,source to before.stamp)+access+files.expected
        return Read(owner,activeMenu,session,ref,data,queue.value,shown,expected,access).also {require(current(c,it))}
    }
    fun token(owner:String,activeMenu:String,session:String,ref:Reference,shown:JSONObject,expected:Map<String,String>):String {
        require(ref.sourceMenu!=activeMenu && hash.matches(activeMenu));storage(owner,ref)
        val stamps=JSONObject();expected.forEach {(key,value)->stamps.put(key,value)}
        return LocalWork.digest("protected-original-v1\u0000"+owner+"\u0000"+activeMenu+"\u0000"+session+"\u0000"+
            EditorRecovery.fingerprint(ref.json())+"\u0000"+EditorRecovery.fingerprint(shown)+"\u0000"+EditorRecovery.fingerprint(stamps))
    }
    private fun view(c:Context,read:Read):JSONObject=copy(read.shown)
        .put("supported",true).put("ref",read.ref.json()).put("token",token(read.owner,read.activeMenu,read.session,read.ref,read.shown,read.expected))
        .put("readOnly",true).put("canSave",false).put("canSubmit",false).put("canCancel",false)
        .put("canCheckReceipt",read.shown.getBoolean("canCheckReceipt") && PhoneSync.enabled(c,read.owner))
        .put("message",if(read.ref is Stock && OperationStockDrafts.capacityHeld(read.data))OperationStockBudget.RECEIPT_MESSAGE else if(read.ref is Snag && OperationSnagDrafts.capacityHeld(read.data))OperationSnagBudget.RECEIPT_MESSAGE else if(read.ref is LegacySnag || read.ref is LegacyStock || read.ref is LegacyInspection || read.ref is LegacyStructure || read.ref is LegacyWorkOrder || read.ref is LegacyRequest || read.ref is LegacyPlan || read.ref is LegacyHandover)"This is the exact earlier input and stored legacy evidence. It has no verified typed receipt and cannot be restored, replayed, cancelled, or checked here." else when(read.shown.getString("status")) {
            "history" -> "This original source has saved history. Its earlier inputs remain in their original workspace."
            "done" -> "The exact original receipt is retained. Opening the current source does not repeat this command."
            "pending" -> "This earlier queued original remains held. It is not copied or dispatched from the current workspace."
            "sending","review" -> "The original outcome needs review. Only its exact receipt can be checked here; no command is sent again."
            else -> "The original raw preparation is read-only here. Open the current source to review a separate current preparation."
        })
    fun available(c:Context,owner:String,menu:String)=runCatching {menus(owner,observe(c,historyKey(owner)).value).any {it!=menu}}.getOrDefault(false)
    private fun cursor(raw:String?,token:String,maximum:Int):Int {
        if(raw==null)return 0
        require(raw.length<=200);val parts=raw.split(':');require(parts.size==2 && parts[0]==token && offset.matches(parts[1]))
        return parts[1].toInt().also {require(it in 0..maximum)}
    }
    private fun list(c:Context,owner:String,menu:String,request:JSONObject):JSONObject {
        require(fields(request)==setOf("action") || fields(request)==setOf("action","cursor"))
        val session=LocalWork.session(c);val lineage=observe(c,historyKey(owner));val sources=menus(owner,lineage.value).filter {it!=menu}
        val stamp=LocalWork.digest("protected-original-list-v1\u0000"+owner+"\u0000"+menu+"\u0000"+session+"\u0000"+lineage.stamp)
        val parts=if(request.has("cursor"))request.getString("cursor").also {require(it.length<=200)}.split(':') else listOf(stamp,"0","0","-")
        require(parts.size==4 && parts[0]==stamp && offset.matches(parts[1]) && offset.matches(parts[2]) && (parts[3]=="-" || hash.matches(parts[3])))
        var m=parts[1].toInt();var i=parts[2].toInt();require(m in 0..sources.size && i in 0..10000)
        val items=JSONArray();val observed=linkedMapOf<String,String>();val retained=mutableListOf<Read>();var visited=0;var candidates=0;var nextStamp="-"
        while(m<sources.size && visited++<4 && candidates<16 && items.length()<PAGE) {
            val queueKey=EditorRecovery.store(owner,sources[m]);val queue=observe(c,queueKey);observed[queueKey]=queue.stamp
            if(i>0)require(parts[3]==queue.stamp || nextStamp==queue.stamp)
            val baseRefs=runCatching {references(sources[m],queue.value)}.getOrDefault(emptyList())
            val legacyPlans=runCatching {OperationPlanLegacyOriginals.references(c,owner,menu,sources[m],queue.value)}.getOrDefault(emptyList())
            val legacyInspections=runCatching {OperationInspectionLegacyOriginals.references(c,owner,menu,sources[m],queue.value)}.getOrDefault(emptyList())
            val legacySnags=runCatching {OperationSnagLegacyOriginals.references(c,owner,menu,sources[m],queue.value)}.getOrDefault(emptyList())
            val refs=(baseRefs.filterNot {it is LegacyPlan || it is LegacyInspection || it is LegacySnag}+legacyPlans+legacyInspections+legacySnags).distinct().sortedBy {it.json().toString()};require(i<=refs.size)
            while(i<refs.size && candidates++<16 && items.length()<PAGE) {
                val ref=refs[i++];val item=runCatching {
                    val original=read(c,owner,menu,ref);val target=original.shown.optJSONObject("target")
                    val title=target?.optString(if(ref is Settings)"title" else "item").orEmpty().ifBlank {
                        when(ref) {is Settings->ref.key;is Material->"Material original";is Procurement->if(ref.operation==ProjectProcurementSources.PERMISSION)"Ordering authority original" else "Supplier cash original";is WorkOrder->"Work order original";is Request->if(ref.operation==OperationRequestSources.CREATE)"New material request original" else "Material request original";is LegacyRequest->"Legacy material request original";is LegacyWorkOrder->"Legacy work order original";is LegacyStock->"Legacy stock original";is Stock->"Stock original";is LegacyInspection->"Legacy inspection original";is Inspection->"Inspection original";is LegacySnag->"Legacy snag original";is Snag->"Snag original";is LegacyStructure->"Legacy structure original";is Structure->"Structure original";is Plan->"Execution plan original";is LegacyPlan->"Legacy execution plan original";is Handover->"Handover original";is LegacyHandover->"Legacy handover original"}
                    }
                    require(current(c,original));retained.add(original)
                    JSONObject().put("ref",ref.json()).put("title",title).put("status",original.shown.getString("status")).put("hasHistory",original.shown.getBoolean("hasHistory"))
                }.getOrNull()
                if(item!=null)items.put(item)
            }
            if(i==refs.size) {m++;i=0;nextStamp="-"} else nextStamp=queue.stamp
        }
        require(EditorRecovery.current(c,owner,menu) && LocalWork.session(c)==session && observe(c,historyKey(owner)).stamp==lineage.stamp &&
            observed.all {(key,value)->observe(c,key).stamp==value} && retained.all {current(c,it)})
        return JSONObject().put("supported",true).put("saved",JSONObject().put("items",items).put("nextCursor",if(m<sources.size)"$stamp:$m:$i:$nextStamp" else JSONObject.NULL))
    }
    fun requestReference(request:JSONObject):Reference? {
        val action=request.getString("action")
        if(request.has("token"))require(request.opt("token") is String && hash.matches(request.getString("token")))
        if(request.has("cursor")) {
            require(request.opt("cursor") is String && request.getString("cursor").length<=200)
            val parts=request.getString("cursor").split(':')
            if(action=="list")require(parts.size==4 && hash.matches(parts[0]) && offset.matches(parts[1]) && offset.matches(parts[2]) && (parts[3]=="-" || hash.matches(parts[3])))
            else require(action=="history" && parts.size==2 && hash.matches(parts[0]) && offset.matches(parts[1]))
        }
        if(action=="list") {require(fields(request) in setOf(setOf("action"),setOf("action","cursor")));return null}
        val extra=when(action) {"read"->emptySet();"history"->if(request.has("cursor"))setOf("cursor") else emptySet();"checkReceipt"->setOf("token");else->error("Unknown protected original action")}
        require(fields(request)==setOf("action","ref")+extra)
        return reference(request.getJSONObject("ref"))
    }
    fun handle(c:Context,owner:String,menu:String,page:Uri,request:JSONObject):JSONObject {
        require(ModuleRuntime.enabled(c) && EditorRecovery.current(c,owner,menu) && (page.encodedPath=="/dashboard" || page.encodedPath?.startsWith("/dashboard/")==true))
        val action=request.getString("action");val requestedReference=requestReference(request);if(action=="list")return list(c,owner,menu,request)
        val read=read(c,owner,menu,requireNotNull(requestedReference))
        if(action=="history") {
            val entries=read.data.optJSONObject("archives")?:JSONObject();require(entries.length()<=128)
            val ids=entries.keys().asSequence().sorted().toList();val token=token(owner,menu,read.session,read.ref,read.shown,read.expected)
            var position=cursor(if(request.has("cursor"))request.getString("cursor") else null,token,ids.size);val items=JSONArray();val stamps=linkedMapOf<String,String>()
            while(position<ids.size && items.length()<PAGE) {
                val id=ids[position];require(hash.matches(id));val archiveKey=read.source+":archive:"+id;val archive=observe(c,archiveKey);stamps[archiveKey]=archive.stamp
                val meta=entries.getJSONObject(id);val value=archived(read.ref,read.data,id,meta,archive.value);val files=attachments(c,owner,read.ref,value);stamps.putAll(files.expected)
                val item=history(read.ref,read.data,id,meta,archive.value).put("attachments",if(read.ref is Settings)files.descriptors else JSONObject.NULL)
                if(read.ref is Snag || read.ref is Inspection || read.ref is Stock) {if(!OperationInspectionBudget.append(items,item) {page->JSONObject().put("supported",true).put("ref",read.ref.json()).put("history",JSONObject().put("items",page).put("nextCursor","$token:${position+1}"))})break} else items.put(item)
                position++
            }
            require(current(c,read) && stamps.all {(key,value)->observe(c,key).stamp==value})
            return JSONObject().put("supported",true).put("ref",read.ref.json()).put("history",JSONObject().put("items",items).put("nextCursor",if(position<ids.size)"$token:$position" else JSONObject.NULL))
        }
        val shown=view(c,read)
        if(action=="checkReceipt") {
            require(request.getString("token")==shown.getString("token") && shown.getBoolean("canCheckReceipt") && current(c,read)) {"Review this exact original with Sync enabled before checking its receipt."}
            wakeReceipt(c,read);shown.put("receiptRequested",true)
        }
        require(current(c,read));return shown
    }

    private val wake=StageReceiptWake {work->Edits.network.execute(work)}
    private fun immutable(read:Read):String {
        val value=requireNotNull(slot(read.ref,read.data));val submitted=value.getJSONObject("submission")
        val identity=JSONObject().put("target",value.getJSONObject("target")).put("values",value.getJSONObject("values"))
            .put("epoch",value.getString("epoch")).put("submission",submitted.getString("key"))
        if(read.ref is Snag || read.ref is Inspection || read.ref is Stock)identity.put("source",value.getJSONObject("source")).put("review",value.getJSONObject("review"))
        if(read.ref is Structure)identity.put("source",value.getJSONObject("source")).put("choices",value.getJSONObject("choices"))
        if(read.ref is Plan)identity.put("source",value.getJSONObject("source")).put("managers",value.getJSONArray("managers"))
        if(read.ref is Handover)identity.put("source",value.getJSONObject("source")).put("templates",value.getJSONArray("templates"))
        return EditorRecovery.fingerprint(identity)
    }
    private fun wakeReceipt(c:Context,original:Read) {
        val app=c.applicationContext;val owner=original.owner;val menu=original.activeMenu;val ref=original.ref
        val operation=original.shown.getString("submissionId");val identity=immutable(original)
        fun connected()=ModuleRuntime.enabled(app) && EditorRecovery.current(app,owner,menu) && LocalWork.session(app)==original.session && PhoneSync.enabled(app,owner)
        wake.request("${original.source}:$operation",::connected) {
            runCatching {
                val prepared=LocalWork.io.submit<Pair<Read,JSONObject>> {
                    require(connected());val current=read(app,owner,menu,ref);require(current.shown.getBoolean("canCheckReceipt") && immutable(current)==identity)
                    current to prepareReceipt(ref,current.data,current.queue,operation,current.receiptStamps(),menu)
                }.get()
                val context=prepared.first;val proof=prepared.second
                fun eligible()=connected() && LocalWork.io.submit<Boolean> {current(app,context)}.get()
                require(eligible());val api=NativeCallApi(app,"");val input=proof.getJSONObject("row").getJSONObject("input")
                val result=when(ref) {
                    is Settings -> api.companySettings(owner,input,operation,true,::eligible)
                    is Material -> api.projectMaterialTransition(owner,input,operation,true,::eligible)
                    is Procurement -> api.projectProcurement(owner,input,operation,true,::eligible)
                    is Request -> api.operationRequest(owner,input,operation,true,::eligible)
                    is WorkOrder -> api.operationWorkOrder(owner,input,operation,true,::eligible)
                    is Stock -> api.operationStock(owner,input,operation,true,::eligible)
                    is Inspection -> api.operationInspection(owner,input,operation,true,::eligible)
                    is Snag -> api.operationSnag(owner,input,operation,true,::eligible)
                    is Structure -> api.operationStructure(owner,input,operation,true,::eligible)
                    is Plan -> api.operationPlan(owner,input,operation,true,::eligible)
                    is Handover -> api.operationHandover(owner,input,operation,true,::eligible)
                    is LegacyRequest -> error("Legacy request evidence has no typed receipt lookup")
                    is LegacyWorkOrder -> error("Legacy work order evidence has no typed receipt lookup")
                    is LegacyStock -> error("Legacy stock evidence has no typed receipt lookup")
                    is LegacyInspection -> error("Legacy inspection evidence has no typed receipt lookup")
                    is LegacySnag -> error("Legacy snag evidence has no typed receipt lookup")
                    is LegacyStructure -> error("Legacy structure evidence has no typed receipt lookup")
                    is LegacyPlan -> error("Legacy plan evidence has no typed receipt lookup")
                    is LegacyHandover -> error("Legacy handover evidence has no typed receipt lookup")
                }
                LocalWork.io.submit<Unit> {
                    require(connected() && current(app,context))
                    val next=reconcile(ref,context.data,context.queue,operation,proof.getString("receiptProof"),result,context.receiptStamps(),menu)
                    if(next.acknowledged || next.capacityHold)require(LocalWork.editorTransaction(app,context.expected,mapOf(context.source to next.data,context.queueKey to next.queue)) {
                        connected() && authority(app,owner,menu,ref)==context.authority
                    }) {"The original changed before its receipt could be recorded. Its saved inputs remain retained."}
                }.get()
            }
        }
    }
}
