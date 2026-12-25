package com.propulse.businessos.hybrid

import android.content.Context
import org.json.JSONObject
import java.util.UUID

/** Durable acknowledgements request fresh target/register/project snapshots.
 * They never renew a lease and an older fetch cannot clear a newer hint. */
internal object OperationRefresh {
    private val stockRegisters=setOf("inventory_transactions","inventory_lots","inventory_movements","inventory_counts","inventory_lot_costs")
    private val workOrderRegisters=setOf("subcontractor_work_orders","work_measurements")
    private fun known(name:String)=name in OperationWorkspaces.entities+OperationCreation.entities+setOf("operations","projects","leads","settings","execution_plans","execution_plan_revisions","project_snags") ||
        name==OperationAdminSources.RECOVERY || OperationAdminSources.module(name)!=null || name in OperationAdminSources.actions.map {it.removePrefix("save_")} || OperationSnagWorkspaces.id(name)!=null || OperationStockWorkspaces.id(name)!=null || OperationStockBalances.id(name)!=null || name in stockRegisters || name in workOrderRegisters || OperationInspectionWorkspaces.id(name)!=null || OperationStructureWorkspaces.id(name)!=null || OperationPlanWorkspaces.id(name)!=null || OperationHandoverWorkspaces.id(name)!=null || OperationWorkOrderWorkspaces.id(name)!=null || OperationRequestWorkspaces.id(name)!=null || OperationWorkspaces.id(name)!=null || ProjectWorkspaces.id(name)!=null || LeadWorkspaces.id(name)!=null
    private fun checked(value:JSONObject):JSONObject {
        require(value.length()<=30006)
        for(name in value.keys())require(known(name) && NativeCallUiPolicy.validConnection(value.getString(name)))
        return value
    }
    fun record(value:JSONObject,id:String,project:String,token:String,action:String=OperationWorkspaces.ACTION):JSONObject {
        val type=OperationWorkspaces.definition(action)
        require(NativeCallUiPolicy.validConnection(id) && NativeCallUiPolicy.validConnection(project) && NativeCallUiPolicy.validConnection(token))
        val next=JSONObject(checked(value).toString())
        for(name in listOf(type.entity,"operations","projects",ProjectWorkspaces.PREFIX+project)+OperationWorkspaces.actionsForEntity(type.entity).map {it.name(id)})next.put(name,token)
        return checked(next)
    }
    fun recordProject(value:JSONObject,project:String,token:String):JSONObject {
        require(NativeCallUiPolicy.validConnection(project) && NativeCallUiPolicy.validConnection(token))
        val next=JSONObject(checked(value).toString())
        for(name in listOf("projects",ProjectWorkspaces.PREFIX+project))next.put(name,token)
        return checked(next)
    }
    fun recordRequest(value:JSONObject,project:String,token:String):JSONObject {
        require(OperationRequestSources.uuid(project) && OperationRequestSources.uuid(token))
        val next=JSONObject(checked(value).toString())
        for(name in listOf("projects","operations","material_issue_requests",OperationRequestWorkspaces.PREFIX+project))next.put(name,token)
        return checked(next)
    }
    fun recordWorkOrder(value:JSONObject,project:String,token:String):JSONObject {
        require(OperationWorkOrderSources.uuid(project) && OperationWorkOrderSources.uuid(token))
        val next=JSONObject(checked(value).toString())
        for(name in workOrderRegisters+setOf("projects","operations",OperationWorkOrderWorkspaces.PREFIX+project))next.put(name,token)
        return checked(next)
    }
    fun recordStructure(value:JSONObject,project:String,token:String):JSONObject {
        require(OperationStructureSources.uuid(project) && OperationStructureSources.uuid(token));val next=recordPlan(value,project,token)
        for(entity in OperationStructureSources.entities)next.put(entity,token).put(OperationStructureSources.module(entity,project),token)
        return checked(next)
    }
    fun recordPlan(value:JSONObject,project:String,token:String):JSONObject {
        require(OperationPlanSources.uuid(project) && OperationPlanSources.uuid(token))
        val next=JSONObject(checked(value).toString())
        for(name in listOf("projects","operations","execution_plans","execution_plan_revisions",OperationPlanWorkspaces.PREFIX+project))next.put(name,token)
        return checked(next)
    }
    fun recordStock(value:JSONObject,project:String?,token:String,modules:List<String> = emptyList()):JSONObject {
        require((project==null || OperationStockSources.uuid(project)) && OperationStockSources.uuid(token))
        require(modules.size<=5000 && modules.all {OperationStockWorkspaces.id(it)!=null || OperationStockBalances.id(it)!=null})
        val next=JSONObject(checked(value).toString())
        for(name in stockRegisters+setOf("operations",OperationStockSources.module(project))+modules)next.put(name,token)
        if(project!=null)for(name in listOf("material_issue_requests",OperationRequestWorkspaces.PREFIX+project))next.put(name,token)
        return checked(next)
    }
    fun recordInspection(value:JSONObject,project:String,token:String):JSONObject {
        require(OperationInspectionSources.uuid(project) && OperationInspectionSources.uuid(token))
        val next=recordHandover(recordPlan(value,project,token),project,token)
        for(name in listOf("projects","operations","project_inspections",OperationInspectionWorkspaces.PREFIX+project))next.put(name,token)
        return checked(next)
    }
    fun recordAdmin(value:JSONObject,scope:OperationAdminSources.Scope,token:String,scopes:List<OperationAdminSources.Scope> = emptyList()):JSONObject {
        require(OperationAdminSources.validId(token));val next=JSONObject(checked(value).toString());val affected=if(scope.operation=="save_project_execution_members")setOf(scope.operation,"save_inventory_locations") else setOf(scope.operation)
        for(name in listOf("operations",scope.operation.removePrefix("save_"),scope.module,OperationAdminSources.RECOVERY)+scopes.filter {it.operation in affected}.map {it.module})next.put(name,token);return checked(next)
    }
    fun recordSnag(value:JSONObject,project:String,token:String):JSONObject {
        require(OperationSnagSources.uuid(project) && OperationSnagSources.uuid(token))
        val next=recordHandover(recordPlan(value,project,token),project,token)
        for(name in listOf("projects","operations","project_snags",OperationSnagWorkspaces.PREFIX+project,ProjectWorkspaces.PREFIX+project))next.put(name,token)
        return checked(next)
    }
    fun recordHandover(value:JSONObject,project:String,token:String):JSONObject {
        require(OperationHandoverSources.uuid(project) && OperationHandoverSources.uuid(token))
        val next=JSONObject(checked(value).toString())
        for(name in listOf("projects","operations","handover_records",OperationHandoverWorkspaces.PREFIX+project))next.put(name,token)
        return checked(next)
    }
    fun recordLead(value:JSONObject,id:String,token:String):JSONObject {
        require(NativeCallUiPolicy.validConnection(id) && NativeCallUiPolicy.validConnection(token))
        val next=JSONObject(checked(value).toString())
        for(name in listOf("leads",LeadWorkspaces.PREFIX+id))next.put(name,token)
        return checked(next)
    }
    fun recordSettings(value:JSONObject,token:String):JSONObject {
        require(NativeCallUiPolicy.validConnection(token));return checked(JSONObject(checked(value).toString()).put("settings",token))
    }
    fun token(value:JSONObject,module:String):String?=checked(value).optString(module).takeIf {known(module) && it.isNotEmpty()}
    fun targets(value:JSONObject,action:String=OperationWorkspaces.ACTION)=checked(value).keys().asSequence()
        .filter {OperationWorkspaces.forModule(it)?.action==action}.mapNotNull(OperationWorkspaces::id).toList()
    fun projects(value:JSONObject)=checked(value).keys().asSequence().mapNotNull(ProjectWorkspaces::id).toList()
    fun structures(value:JSONObject,entity:String)=checked(value).keys().asSequence().mapNotNull(OperationStructureWorkspaces::id).filter {it.first==entity}.map {it.second}.toList()
    fun plans(value:JSONObject)=checked(value).keys().asSequence().mapNotNull(OperationPlanWorkspaces::id).toList()
    fun stocks(value:JSONObject)=checked(value).keys().asSequence().mapNotNull(OperationStockWorkspaces::id).toList()
    fun stockBalances(value:JSONObject)=checked(value).keys().asSequence().mapNotNull(OperationStockBalances::id).toList()
    fun inspections(value:JSONObject)=checked(value).keys().asSequence().mapNotNull(OperationInspectionWorkspaces::id).toList()
    fun snags(value:JSONObject)=checked(value).keys().asSequence().mapNotNull(OperationSnagWorkspaces::id).toList()
    fun handovers(value:JSONObject)=checked(value).keys().asSequence().mapNotNull(OperationHandoverWorkspaces::id).toList()
    fun workOrders(value:JSONObject)=checked(value).keys().asSequence().mapNotNull(OperationWorkOrderWorkspaces::id).toList()
    fun requests(value:JSONObject)=checked(value).keys().asSequence().mapNotNull(OperationRequestWorkspaces::id).toList()
    fun leads(value:JSONObject)=checked(value).keys().asSequence().mapNotNull(LeadWorkspaces::id).toList()
    fun complete(value:JSONObject,module:String,expected:String):JSONObject {
        val next=JSONObject(checked(value).toString())
        if(known(module) && next.optString(module)==expected)next.remove(module)
        return next
    }
    private fun current(c:Context,owner:String,base:String)=owner.length==73 && owner==ChatFiles.scope(c) && base==QuotationRuntime.key(c)
    private fun key(base:String)="$base:operation-refresh"
    @Synchronized fun changed(c:Context,owner:String,base:String,id:String,project:String,action:String=OperationWorkspaces.ACTION) {
        if(!current(c,owner,base))return
        val next=record(LocalWork.read(c,key(base)),id,project,UUID.randomUUID().toString(),action)
        if(current(c,owner,base))LocalWork.save(c,key(base),next)
    }
    @Synchronized fun created(c:Context,owner:String,base:String,row:JSONObject) {
        if(!current(c,owner,base))return
        require(OperationCreation.valid(row))
        val project=OperationCreation.project(row)
        val entity=requireNotNull(OperationCreation.entity(row))
        val id=row.getString("remote")
        require(NativeCallUiPolicy.validConnection(id))
        val token=UUID.randomUUID().toString()
        val next=recordProject(LocalWork.read(c,key(base)),project,token)
        next.put("operations",token).put(entity,token)
        for(type in OperationWorkspaces.actionsForEntity(entity))next.put(type.name(id),token)
        if(current(c,owner,base))LocalWork.save(c,key(base),checked(next))
    }
    @Synchronized fun changedProject(c:Context,owner:String,base:String,project:String) {
        if(!current(c,owner,base))return
        val next=recordProject(LocalWork.read(c,key(base)),project,UUID.randomUUID().toString())
        if(current(c,owner,base))LocalWork.save(c,key(base),next)
    }
    @Synchronized fun changedRequest(c:Context,owner:String,base:String,project:String) {
        if(!current(c,owner,base))return
        val next=recordRequest(LocalWork.read(c,key(base)),project,UUID.randomUUID().toString())
        if(current(c,owner,base))LocalWork.save(c,key(base),next)
    }
    @Synchronized fun changedWorkOrder(c:Context,owner:String,base:String,project:String) {
        if(!current(c,owner,base))return
        val next=recordWorkOrder(LocalWork.read(c,key(base)),project,UUID.randomUUID().toString())
        if(current(c,owner,base))LocalWork.save(c,key(base),next)
    }
    @Synchronized fun changedStructure(c:Context,owner:String,base:String,project:String) {
        if(!current(c,owner,base))return
        val next=recordStructure(LocalWork.read(c,key(base)),project,UUID.randomUUID().toString())
        if(current(c,owner,base))LocalWork.save(c,key(base),next)
    }
    @Synchronized fun changedPlan(c:Context,owner:String,base:String,project:String) {
        if(!current(c,owner,base))return
        val next=recordPlan(LocalWork.read(c,key(base)),project,UUID.randomUUID().toString())
        if(current(c,owner,base))LocalWork.save(c,key(base),next)
    }
    @Synchronized fun changedStock(c:Context,owner:String,base:String,project:String?) {
        if(!current(c,owner,base))return
        val menu=base.removePrefix("editor:$owner:").removeSuffix(":quotation-options")
        val retained=OperationStockWorkspaces.retainedScopes(owner,menu,LocalWork.read(c,"editor:$owner:menu-history")) {LocalWork.editorSnapshot(c,it).value}.map(OperationStockSources::module)
        val modules=(OperationStockWorkspaces.cachedModules(c,base)+retained).distinct()
        val next=recordStock(LocalWork.read(c,key(base)),project,UUID.randomUUID().toString(),modules)
        if(current(c,owner,base))LocalWork.save(c,key(base),next)
    }
    @Synchronized fun changedInspection(c:Context,owner:String,base:String,project:String) {
        if(!current(c,owner,base))return
        val next=recordInspection(LocalWork.read(c,key(base)),project,UUID.randomUUID().toString())
        if(current(c,owner,base))LocalWork.save(c,key(base),next)
    }
    @Synchronized fun changedSnag(c:Context,owner:String,base:String,project:String) {
        if(!current(c,owner,base))return
        val next=recordSnag(LocalWork.read(c,key(base)),project,UUID.randomUUID().toString())
        if(current(c,owner,base))LocalWork.save(c,key(base),next)
    }
    @Synchronized fun changedHandover(c:Context,owner:String,base:String,project:String) {
        if(!current(c,owner,base))return
        val next=recordHandover(LocalWork.read(c,key(base)),project,UUID.randomUUID().toString())
        if(current(c,owner,base))LocalWork.save(c,key(base),next)
    }
    @Synchronized fun changedLead(c:Context,owner:String,base:String,id:String) {
        if(!current(c,owner,base))return
        val next=recordLead(LocalWork.read(c,key(base)),id,UUID.randomUUID().toString())
        if(current(c,owner,base))LocalWork.save(c,key(base),next)
    }
    @Synchronized fun changedSettings(c:Context,owner:String,base:String) {
        if(!current(c,owner,base))return
        val next=recordSettings(LocalWork.read(c,key(base)),UUID.randomUUID().toString())
        if(current(c,owner,base))LocalWork.save(c,key(base),next)
    }
    @Synchronized fun snapshot(c:Context,owner:String,base:String):JSONObject =
        if(current(c,owner,base))checked(LocalWork.read(c,key(base))) else JSONObject()
    @Synchronized fun acknowledge(c:Context,owner:String,base:String,module:String,expected:String?) {
        if(expected==null || !current(c,owner,base))return
        val prior=LocalWork.read(c,key(base));val next=complete(prior,module,expected)
        if(next.length()!=prior.length() && current(c,owner,base))LocalWork.save(c,key(base),next)
    }
}
