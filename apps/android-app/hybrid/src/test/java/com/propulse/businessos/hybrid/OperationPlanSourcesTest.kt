package com.propulse.businessos.hybrid

import android.app.Application
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class OperationPlanSourcesTest {
    private val f=PlanFixture
    @Test fun exactIdentityDistinguishesContractPlanAndRevisionWithoutCoercion() {
        for(op in OperationPlanSources.operations) {val t=f.target(op);assertEquals(t,OperationPlanSources.target(t.json()));assertEquals(t.recordId,t.publicJson().getString(OperationPlanSources.identity(op)))}
        val t=f.target(OperationPlanSources.APPROVE)
        for(v in listOf(t.publicJson().put("revisionId",JSONObject.NULL),t.publicJson().put("planVersion",0),t.publicJson().put("context","unverified"),t.publicJson().put("extra",true),t.publicJson().put("revisionVersion",2147483648L)))assertThrows(Exception::class.java){OperationPlanSources.selected(t.operation,f.project,t.recordId,v)}
        assertThrows(Exception::class.java){OperationPlanSources.selected(OperationPlanSources.CREATE,f.project,f.contract2,f.target().publicJson())}
    }
    @Test fun completeSnapshotRejectsCrossProjectBrokenLinksDuplicateRowsAndFinancialAdditions() {
        val t=f.target(OperationPlanSources.APPROVE);val base=f.snapshot(t);OperationPlanSnapshots.snapshot(base)
        val cases=listOf(f.copy(base).put("payments",JSONArray()),f.copy(base).also {it.getJSONArray("tasks").getJSONObject(0).put("project_id",f.plan)},f.copy(base).also {it.getJSONArray("tasks").getJSONObject(0).put("work_package_id",f.manager)},f.copy(base).also {it.getJSONArray("tasks").put(it.getJSONArray("tasks").getJSONObject(0))},f.copy(base).also {it.getJSONArray("dependencies").put(f.row(f.key).put("task_id",f.prior).put("predecessor_id",f.prior))})
        for(bad in cases)assertThrows(Exception::class.java){OperationPlanSnapshots.snapshot(bad)}
    }
    @Test fun frozenSnapshotKeepsOriginalArrayOrderAndLabels() {
        val source=f.source(f.target(OperationPlanSources.APPROVE));val tasks=source.getJSONObject("review").getJSONArray("tasks");tasks.put(f.copy(tasks.getJSONObject(0)).put("id",f.key).put("title","Second original item"))
        val parsed=OperationPlanSources.source(source);f.same(tasks,parsed.getJSONObject("review").getJSONArray("tasks"));assertEquals("Inspect original scope",parsed.getJSONObject("review").getJSONArray("tasks").getJSONObject(0).getString("title"))
        val swapped=f.copy(source);swapped.getJSONObject("review").getJSONObject("plan").put("notes","Different current plan")
        assertThrows(Exception::class.java){OperationPlanSources.source(swapped)}
    }
    @Test fun approvedAndSupersededRevisionSourcesKeepImmutableSavedSnapshotsReadOnly() {
        val t=f.target(OperationPlanSources.APPROVE);val s=f.source(t,false);s.put("revision",f.revision(status="approved")).put("draftRevision",JSONObject.NULL).put("savedSnapshot",f.snapshot(t))
        OperationPlanSources.source(s);assertThrows(Exception::class.java){OperationPlanSources.source(f.copy(s).put("savedSnapshot",JSONObject.NULL))}
        val old=f.copy(s);old.getJSONObject("savedSnapshot").getJSONObject("plan").put("contract_id",f.contract2);assertThrows(Exception::class.java){OperationPlanSources.source(old)}
    }
    @Test fun readAuthorityRequiresExactOwnerModuleProjectOrganizationLeaseAndView() {
        val h=RecordStore.moduleHeader(f.module(),false){error("inline")};assertTrue(OperationPlanSources.readable(h,f.owner,f.project,f.now+1))
        for((k,v) in listOf("mobileScope" to f.claim+":"+f.owner.substringAfter(':'),"module" to "operations","operationPlanOrganizationId" to f.claim,"operationPlanProjectId" to f.claim,"version" to ""))assertFalse(OperationPlanSources.readable(f.copy(h).put(k,v),f.owner,f.project,f.now+1))
        assertFalse(OperationPlanSources.readable(h,f.owner,f.project,f.now+OfflineGrant.DAY));assertFalse(OperationPlanSources.readable(f.copy(h).put("leaseMs",OfflineGrant.DAY+1),f.owner,f.project,f.now+1))
        val denied=f.copy(h);denied.getJSONObject("operationPlanAccess").put("view",false).put("complete",false).put("submit",false);assertFalse(OperationPlanSources.readable(denied,f.owner,f.project,f.now+1));assertEquals(setOf(f.moduleKey),OperationPlanSources.authorityKeys(f.owner,f.menu,f.project))
    }
    @Test fun indexedGrantReadsOnlySelectedSourceAndProvesItsFullBodyHash() {
        val (envelope,bodies)=RecordStore.split(f.moduleKey,f.module());var reads=0;val h=RecordStore.moduleHeader(envelope,false){reads++;bodies.getValue(it)};assertEquals(0,reads)
        val selected=RecordStore.operationPlan(envelope,f.target().id,true){reads++;bodies.getValue(it)};assertEquals(1,reads)
        val grant=OperationPlanSources.grant(selected,f.owner,f.project,f.target().id,f.now+1)!!;assertTrue(grant.writable);f.same(f.managers(),grant.managers())
        assertThrows(Exception::class.java){RecordStore.operationPlan(envelope,f.target().id,true){id->JSONObject(String(bodies.getValue(id))).put("blockers",JSONArray().put("tampered")).toString().toByteArray()}}
        assertEquals(1,h.getJSONArray("operationPlanCreations").length())
    }
    @Test fun managerInventoryChangesAffectOnlyCreationAndNeverRewriteExistingReview() {
        val t=f.target(OperationPlanSources.STATUS,contractId=f.contract2)
        fun grant(m:JSONArray):OperationPlanSources.Grant {val (env,bodies)=RecordStore.split(f.moduleKey,f.module(managers=m));return OperationPlanSources.grant(RecordStore.operationPlan(env,t.id,true){bodies.getValue(it)},f.owner,f.project,t.id,f.now+1)!!}
        val changed=f.managers();changed.getJSONObject(0).put("label","Later manager label");assertEquals(grant(f.managers()),grant(changed));assertEquals(0,grant(changed).managers().length())
    }
    @Test fun incompleteReadOnlyAndInconsistentContextsNeverManufactureSubmitAuthority() {
        OperationPlanWorkspaces.context(f.module().getJSONObject("options").getJSONObject("props"),f.owner,f.project)
        val denied=f.module(JSONArray(),JSONArray(),JSONArray(),false,true,false).getJSONObject("options").getJSONObject("props");OperationPlanWorkspaces.context(denied,f.owner,f.project)
        assertThrows(Exception::class.java){OperationPlanWorkspaces.context(f.copy(denied).put("managers",f.managers()),f.owner,f.project)}
        val partial=f.module().getJSONObject("options").getJSONObject("props");partial.getJSONArray("sources").getJSONObject(0).put("readiness",f.ready(false));assertThrows(Exception::class.java){OperationPlanWorkspaces.context(partial,f.owner,f.project)}
        val readOnly=f.module(JSONArray().put(f.source(allowed=false)),JSONArray(),JSONArray(),submit=false);val h=RecordStore.operationPlan(readOnly,f.target().id,true){error("inline")};assertFalse(OperationPlanSources.grant(h,f.owner,f.project,f.target().id,f.now+1)!!.writable)
    }
    @Test fun aggregateBudgetHoldsOversizedCurrentContextsWithoutRejectingStructuralHistory() {
        val t=f.target(OperationPlanSources.APPROVE);val source=f.source(t);val tasks=source.getJSONObject("review").getJSONArray("tasks");val first=f.copy(tasks.getJSONObject(0)).put("notes","x".repeat(19000));tasks.put(0,first)
        for(i in 1..60)tasks.put(f.copy(first).put("id","%08x-0000-4000-8000-000000000001".format(i)))
        OperationPlanSources.source(source);assertTrue(source.toString().toByteArray().size>OperationPlanSources.MAX_CONTEXT_BYTES)
        val module=f.module(JSONArray(),JSONArray().put(f.parent(source)).put(source));assertThrows(Exception::class.java){OperationPlanWorkspaces.context(module.getJSONObject("options").getJSONObject("props"),f.owner,f.project)}
        assertNull(OperationPlanSources.grant(RecordStore.operationPlan(module,t.id,true){error("inline")},f.owner,f.project,t.id,f.now+1))
    }
    @Test fun strictRoutesSeparateChooserContractPickerAndExactChosenAction() {
        val path="/dashboard/operations/command/plan_create";assertEquals(OperationPlanWorkspaces.CHOOSER,ModuleRuntime.module(Uri.parse(path),true))
        val picker=Uri.parse("$path?project=${f.project}");assertNull(OperationPlanWorkspaces.route(picker)!!.recordId);assertFalse(OperationPlanSources.route(picker,f.project,"save",OperationPlanSources.CREATE,f.contract))
        val selected=Uri.parse("$path?project=${f.project}&contract=${f.contract}");assertEquals(f.contract,OperationPlanWorkspaces.route(selected)!!.recordId);assertTrue(OperationPlanSources.route(selected,f.project,"save",OperationPlanSources.CREATE,f.contract))
        for(url in listOf("$path?project=${f.project}&contract=${f.contract}&contract=${f.contract}","$path?project=${f.project}&extra=1","$path?contract=${f.contract}","$path?project=${f.project}#x","$path/?project=${f.project}","/dashboard/operations/command/plan_approve?id=${f.revision}"))assertNull(ModuleRuntime.module(Uri.parse(url),true))
        for(op in OperationPlanSources.operations-OperationPlanSources.CREATE)assertEquals(f.target(op).recordId,OperationPlanWorkspaces.route(Uri.parse("/dashboard/operations/command/$op?project=${f.project}&id=${f.target(op).recordId}"))!!.recordId)
    }
    @Test fun navigationChooserCannotSupplyScopedAuthorityAndActivityRevalidatesBothRegisters() {
        val rows=JSONArray().put(JSONObject().put("id",f.project).put("label","Exact project label"));val h=JSONObject().put("mobileScope",f.owner).put("version","b".repeat(64)).put("verified",f.now).put("leaseMs",OfflineGrant.DAY).put("module",OperationPlanWorkspaces.DIRECTORY).put("planProjectOrganizationId",f.owner.substringAfter(':')).put("planProjectAccess",JSONObject().put("schemaVersion",1).put("complete",true).put("view",true)).put("planProjectMembers",rows)
        assertTrue(OperationPlanWorkspaces.directoryReadable(h,f.owner,f.now+1));assertFalse(OperationPlanSources.readable(h,f.owner,f.project,f.now+1));assertFalse(OperationPlanWorkspaces.directoryReadable(h,f.owner,f.now+OfflineGrant.DAY))
        for(name in listOf(OperationPlanWorkspaces.CHOOSER,OperationPlanWorkspaces.PREFIX+f.project,"execution_plans","execution_plan_revisions"))assertTrue(OperationPlanWorkspaces.revalidate(name))
        assertTrue(OperationPlanWorkspaces.invalidated("execution_plan_revisions",OperationPlanWorkspaces.PREFIX+f.project));assertFalse(OperationPlanWorkspaces.invalidated(OperationPlanWorkspaces.PREFIX+f.project,OperationPlanWorkspaces.DIRECTORY))
        val hints=OperationRefresh.recordPlan(JSONObject(),f.project,f.key);assertEquals(setOf("projects","operations","execution_plans","execution_plan_revisions",OperationPlanWorkspaces.PREFIX+f.project),hints.keys().asSequence().toSet())
    }
    @Test fun physicalStatusEligibilityRequiresApprovedRevisionReadinessAgreementAndHandoverIndependently() {
        fun source(from:String,to:String,ready:Boolean=true,revision:Boolean=true,agreement:Boolean=true,handover:Boolean=true):JSONObject {
            val value=f.source(f.target(OperationPlanSources.STATUS));value.getJSONObject("plan").put("status",from);value.getJSONObject("review").put("plan",f.copy(value.getJSONObject("plan")))
            return value.put("allowedStatuses",JSONArray().put(to)).put("readiness",f.ready(ready)).put("approvedRevision",if(revision)f.revision(status="approved") else JSONObject.NULL).put("agreementAuthorized",agreement).put("hasApprovedHandover",handover)
        }
        OperationPlanSources.source(source("planning","in_progress"));OperationPlanSources.source(source("handed_over","completed"))
        for(value in listOf(source("planning","in_progress",revision=false),source("planning","in_progress",agreement=false),source("punch_list","ready_for_handover",ready=false),source("handed_over","completed",handover=false),source("planning","completed")))assertThrows(Exception::class.java){OperationPlanSources.source(value)}
    }
    @Test fun snapshotCompleteDependenciesKeepOrderAndValidateEveryReferencedCollection() {
        val t=f.target(OperationPlanSources.APPROVE);val snapshot=f.snapshot(t)
        val work=f.row(f.manager).put("plan_id",f.plan).put("area_id",JSONObject.NULL).put("scope_id",JSONObject.NULL).put("name","Original work package").put("source_type","manual").put("source_id",JSONObject.NULL).put("scope_state","estimated").put("weight","1.000001").put("notes","")
        val milestone=f.row(f.estimate).put("plan_id",f.plan).put("name","Original milestone").put("description","").put("sequence",-1).put("owner_id",JSONObject.NULL).put("status","in_progress").put("completion_percentage","12.500001").put("notes","")
        for(key in listOf("planned_start","planned_end","actual_start","actual_end"))milestone.put(key,JSONObject.NULL)
        snapshot.getJSONArray("work_packages").put(work);snapshot.getJSONArray("milestones").put(milestone)
        val tasks=snapshot.getJSONArray("tasks");tasks.getJSONObject(0).put("work_package_id",f.manager).put("milestone_id",f.estimate);tasks.put(f.copy(tasks.getJSONObject(0)).put("id",f.claim))
        val dependency=f.row(f.restart).put("task_id",f.claim).put("predecessor_id",f.prior);snapshot.getJSONArray("dependencies").put(dependency)
        f.same(snapshot,OperationPlanSnapshots.snapshot(snapshot));assertThrows(Exception::class.java){OperationPlanSnapshots.snapshot(f.copy(snapshot).also {it.getJSONArray("dependencies").put(dependency)})}
        for((collection,field,value) in listOf(Triple("work_packages","weight","0"),Triple("milestones","completion_percentage","100.000001"),Triple("tasks","plan_id",f.plan2)))assertThrows(Exception::class.java){OperationPlanSnapshots.snapshot(f.copy(snapshot).also {it.getJSONArray(collection).getJSONObject(0).put(field,value)})}
    }
    @Test fun snapshotByteAccountingUsesSharedCompactJsonAndDoesNotDoubleCountSlashes() {
        val base=f.snapshot();val first=f.copy(base);first.getJSONArray("tasks").getJSONObject(0).put("notes","/");val second=f.copy(base);second.getJSONArray("tasks").getJSONObject(0).put("notes","x")
        assertEquals(OperationPlanSnapshots.compactBytes(first),OperationPlanSnapshots.compactBytes(second));assertEquals(8L,OperationPlanSnapshots.compactBytes("😀😀" )-2)
        assertEquals(8L,OperationPlanSnapshots.compactBytes("\u0000"));assertEquals(4L,OperationPlanSnapshots.compactBytes("\n"))
    }

    @Test fun completeContextBindsEveryRevisionToItsParentAndExactSiblingInventory() {
        val target=f.target(OperationPlanSources.APPROVE);val revision=f.source(target);val parent=f.parent(revision)
        val module=f.module(JSONArray(),JSONArray().put(parent).put(revision));val props=module.getJSONObject("options").getJSONObject("props")
        OperationPlanWorkspaces.context(props,f.owner,f.project)
        val (env,bodies)=RecordStore.split(f.moduleKey,module);val selected=RecordStore.operationPlan(env,target.id,true){bodies.getValue(it)}
        assertTrue(OperationPlanSources.grant(selected,f.owner,f.project,target.id,f.now+1)!!.writable)
        assertThrows(Exception::class.java){OperationPlanWorkspaces.context(f.copy(props).put("sources",JSONArray().put(revision)),f.owner,f.project)}
        val mixed=f.copy(props);mixed.getJSONArray("sources").getJSONObject(1).getJSONObject("review").getJSONArray("tasks").getJSONObject(0).put("title","Mixed sibling")
        assertThrows(Exception::class.java){OperationPlanWorkspaces.context(mixed,f.owner,f.project)}
        val drift=f.copy(props);drift.getJSONArray("sources").getJSONObject(0).put("nextRevisionNumber",4)
        assertThrows(Exception::class.java){OperationPlanWorkspaces.context(drift,f.owner,f.project)}
        val missing=f.copy(selected);missing.put("operationPlanMembers",JSONArray().put(missing.getJSONArray("operationPlanMembers").getJSONObject(1)))
        assertNull(OperationPlanSources.grant(missing,f.owner,f.project,target.id,f.now+1))
        val duplicateContract=f.copy(props).put("creations",JSONArray().put(f.source()));assertThrows(Exception::class.java){OperationPlanWorkspaces.context(duplicateContract,f.owner,f.project)}
    }

}
