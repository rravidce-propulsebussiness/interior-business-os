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
class OperationHandoverSourcesTest {
    private val f=HandoverFixture
    @Test fun targetBindsOnePlanAndTheExactCreationOrExistingHandoverIdentity() {
        for(op in OperationHandoverSources.operations){val t=f.target(op);assertEquals(t,OperationHandoverSources.target(t.json()))}
        assertThrows(Exception::class.java){OperationHandoverSources.selected(OperationHandoverSources.CREATE,f.project,f.plan2,f.target().publicJson())}
        assertThrows(Exception::class.java){OperationHandoverSources.selected(OperationHandoverSources.SAVE,f.project,f.handover2,f.target(OperationHandoverSources.SAVE).publicJson())}
        for(value in listOf(f.target().publicJson().put("version",1),f.target().publicJson().put("planVersion",0),f.target().publicJson().put("context","not-an-original"),f.target().publicJson().put("extra",true)))
            assertThrows(Exception::class.java){OperationHandoverSources.publicTarget(value)}
    }
    @Test fun sourcePreservesFrozenCheckOrderLabelsAndRequiredWhileNormalizingOnlyActionOrder() {
        val source=f.source(f.target(OperationHandoverSources.SAVE)).put("actions",JSONArray().put(OperationHandoverSources.APPROVE).put(OperationHandoverSources.SAVE))
        val checked=OperationHandoverSources.source(source);f.same(source.getJSONArray("checklist"),checked.getJSONArray("checklist"))
        assertEquals(OperationHandoverSources.SAVE,checked.getJSONArray("actions").getString(0))
        val changed=f.copy(source);changed.getJSONObject("values").getJSONArray("results").getJSONObject(0).put("note","different original")
        assertThrows(Exception::class.java){OperationHandoverSources.source(changed)}
    }
    @Test fun incompleteOrInconsistentFullContextCannotProduceWriteAuthority() {
        val good=f.module().getJSONObject("options").getJSONObject("props");OperationHandoverWorkspaces.context(good,f.owner,f.project)
        val bad=f.copy(good);bad.getJSONArray("sources").getJSONObject(0).put("readiness",f.ready(false))
        assertThrows(Exception::class.java){OperationHandoverWorkspaces.context(bad,f.owner,f.project)}
        val duplicate=f.copy(good);duplicate.getJSONArray("sources").getJSONObject(0).getJSONObject("target").put("planId",f.plan)
        assertThrows(Exception::class.java){OperationHandoverWorkspaces.context(duplicate,f.owner,f.project)}
        val denied=f.module(JSONArray(),JSONArray(),JSONArray(),false,true,false).getJSONObject("options").getJSONObject("props")
        OperationHandoverWorkspaces.context(denied,f.owner,f.project)
        assertThrows(Exception::class.java){OperationHandoverWorkspaces.context(f.copy(denied).put("templates",f.templates()),f.owner,f.project)}
    }
    @Test fun headerReadAuthorityNeedsExactOwnerOrganizationProjectLeaseAndView() {
        val h=RecordStore.moduleHeader(f.module(),false){error("inline")}
        assertTrue(OperationHandoverSources.readable(h,f.owner,f.project,f.now+1))
        for((key,value) in listOf("mobileScope" to f.claim+":"+f.owner.substringAfter(':'),"operationHandoverOrganizationId" to f.claim,"operationHandoverProjectId" to f.claim,"module" to "operations","version" to ""))
            assertFalse(OperationHandoverSources.readable(f.copy(h).put(key,value),f.owner,f.project,f.now+1))
        assertFalse(OperationHandoverSources.readable(h,f.owner,f.project,f.now+OfflineGrant.DAY))
        assertFalse(OperationHandoverSources.readable(f.copy(h).put("leaseMs",OfflineGrant.DAY+1),f.owner,f.project,f.now+1))
        val denied=f.copy(h);denied.getJSONObject("operationHandoverAccess").put("view",false).put("complete",false).put("submit",false)
        assertFalse(OperationHandoverSources.readable(denied,f.owner,f.project,f.now+1))
        assertEquals(setOf(f.moduleKey),OperationHandoverSources.authorityKeys(f.owner,f.menu,f.project))
    }
    @Test fun indexedCreationReadsOneSourceAndCompleteTemplatesWhileExistingReadsOnlyFrozenSource() {
        val source=f.module();val (envelope,bodies)=RecordStore.split(f.moduleKey,source);var reads=0
        val header=RecordStore.moduleHeader(envelope,false){reads++;bodies.getValue(it)};assertEquals(0,reads)
        val create=RecordStore.operationHandover(envelope,f.target().id,true){reads++;bodies.getValue(it)};assertEquals(2,reads)
        val grant=OperationHandoverSources.grant(create,f.owner,f.project,f.target().id,f.now+1)!!;assertTrue(grant.writable);f.same(f.templates(),grant.templates())
        reads=0;val existing=f.target(OperationHandoverSources.SAVE,planId=f.plan2)
        val selected=RecordStore.operationHandover(envelope,existing.id,true){reads++;bodies.getValue(it)};assertEquals(1,reads)
        val saved=OperationHandoverSources.grant(selected,f.owner,f.project,existing.id,f.now+1)!!;assertTrue(saved.writable);assertEquals(0,saved.templates().length())
        assertEquals(1,header.getJSONArray("operationHandoverCreations").length())
    }
    @Test fun changedSelectedBodyOrTemplateHashIsRejectedBeforeOpeningAForm() {
        val (envelope,bodies)=RecordStore.split(f.moduleKey,f.module())
        assertThrows(Exception::class.java){RecordStore.operationHandover(envelope,f.target().id,true){revision->
            val value=JSONObject(String(bodies.getValue(revision)));if(value.has("target"))value.put("planNumber","tampered") else value.put("label","tampered");value.toString().toByteArray()}}
        val valid=RecordStore.operationHandover(envelope,f.target().id,true){bodies.getValue(it)}
        valid.getJSONArray("operationHandoverTemplateBodies").getJSONObject(0).put("version",3)
        assertNull(OperationHandoverSources.grant(valid,f.owner,f.project,f.target().id,f.now+1))
    }
    @Test fun laterTemplateEditsDoNotReplaceOrInvalidateAnExistingFrozenChecklist() {
        val existing=f.target(OperationHandoverSources.SAVE,planId=f.plan2)
        fun grant(module:JSONObject):OperationHandoverSources.Grant {val (env,bodies)=RecordStore.split(f.moduleKey,module);return OperationHandoverSources.grant(RecordStore.operationHandover(env,existing.id,true){bodies.getValue(it)},f.owner,f.project,existing.id,f.now+1)!!}
        val first=grant(f.module());val changed=f.templates();changed.getJSONObject(0).put("version",3).getJSONArray("checklist").getJSONObject(0).put("label","Later template").put("required",false)
        val second=grant(f.module(templates=changed));assertEquals(first,second);f.same(first.source(),second.source());assertEquals(0,second.templates().length())
    }
    @Test fun exactRoutesDistinguishProjectChooserPlanPickerAndChosenSource() {
        val path="/dashboard/operations/command/handover_create"
        assertEquals(OperationHandoverWorkspaces.CHOOSER,ModuleRuntime.module(Uri.parse(path),true))
        val picker=Uri.parse("$path?project=${f.project}");assertNull(OperationHandoverWorkspaces.route(picker)!!.recordId)
        assertFalse(OperationHandoverSources.route(picker,f.project,"save",OperationHandoverSources.CREATE,f.plan))
        val selected=Uri.parse("$path?project=${f.project}&plan=${f.plan}")
        assertEquals(f.plan,OperationHandoverWorkspaces.route(selected)!!.recordId);assertTrue(OperationHandoverSources.route(selected,f.project,"save",OperationHandoverSources.CREATE,f.plan))
        assertTrue(OperationHandoverWorkspaces.select(f.module().getJSONObject("options").getJSONObject("props"),picker,f.owner)!!.isNull("recordId"))
        for(url in listOf("$path?project=${f.project}&plan=${f.plan}&plan=${f.plan}","$path?project=${f.project}&extra=1","$path?plan=${f.plan}","$path?project=${f.project}#x","$path/?project=${f.project}","/dashboard/operations/command/handover_save?id=${f.handover}"))assertNull(ModuleRuntime.module(Uri.parse(url),true))
        assertEquals(f.handover,OperationHandoverWorkspaces.route(Uri.parse("/dashboard/operations/command/handover_approve?id=${f.handover}&project=${f.project}"))!!.recordId)
    }
    @Test fun chooserIsNavigationOnlyAndCannotSupplyScopedReadGrant() {
        val projects=JSONArray().put(JSONObject().put("id",f.project).put("label","Exact project label"))
        val directory=JSONObject().put("mobileScope",f.owner).put("version","b".repeat(64)).put("verified",f.now).put("leaseMs",OfflineGrant.DAY)
            .put("module",OperationHandoverWorkspaces.DIRECTORY).put("handoverProjectOrganizationId",f.owner.substringAfter(':')).put("handoverProjectAccess",JSONObject().put("schemaVersion",1).put("complete",true).put("view",true)).put("handoverProjectMembers",projects)
        assertTrue(OperationHandoverWorkspaces.directoryReadable(directory,f.owner,f.now+1));assertFalse(OperationHandoverSources.readable(directory,f.owner,f.project,f.now+1))
        assertFalse(OperationHandoverWorkspaces.directoryReadable(directory,f.owner,f.now+OfflineGrant.DAY));assertEquals("Exact project label",OperationHandoverWorkspaces.projectChoices(projects).getJSONArray("projects").getJSONObject(0).getString("label"))
        assertThrows(Exception::class.java){OperationHandoverWorkspaces.projectInventory(JSONArray().put(projects.getJSONObject(0)).put(projects.getJSONObject(0)))}
        assertTrue(OperationHandoverWorkspaces.invalidated(OperationHandoverWorkspaces.CHOOSER,OperationHandoverWorkspaces.DIRECTORY));assertFalse(OperationHandoverWorkspaces.invalidated(OperationHandoverWorkspaces.PREFIX+f.project,OperationHandoverWorkspaces.DIRECTORY))
    }
    @Test fun activityResumeAndRefreshHintsIncludeHandoverRecordAndPlanWithoutFinancialFinality() {
        for(name in listOf(OperationHandoverWorkspaces.CHOOSER,OperationHandoverWorkspaces.PREFIX+f.project,"handover_records"))assertTrue(OperationHandoverWorkspaces.revalidate(name))
        assertTrue(OperationHandoverWorkspaces.invalidated("handover_records",OperationHandoverWorkspaces.PREFIX+f.project))
        val hints=OperationRefresh.recordHandover(JSONObject(),f.project,f.key)
        assertEquals(setOf("projects","operations","handover_records",OperationHandoverWorkspaces.PREFIX+f.project),hints.keys().asSequence().toSet());assertEquals(listOf(f.project),OperationRefresh.handovers(hints))
    }
}
