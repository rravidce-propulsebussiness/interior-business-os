package com.propulse.businessos.hybrid

import android.app.Application
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class OperationStructureAuthorityTest {
    private val f=StructureFixture
    private fun grant(header:JSONObject,selected:OperationStructureSources.Selection=f.selected())=OperationStructureSources.grant(header,f.owner,f.project,selected.id,f.now)
    @Test fun selectedEncryptedSourceRequiresItsCompleteIndexAndExactBodyHash() {
        val selected=f.selected();val module=f.module();val key=f.moduleKey();val (envelope,bodies)=RecordStore.split(key,module)
        var opened=0;val header=RecordStore.operationStructure(envelope,selected.id,true){opened++;bodies.getValue(it)}
        assertEquals(1,opened);assertTrue(requireNotNull(grant(header)).writable)
        val changed=f.copy(header);changed.getJSONObject("operationStructureSource").getJSONObject("plan").put("status","active")
        assertNull(grant(changed))
        val altered=f.copy(header);altered.getJSONArray("operationStructureCreations").getJSONObject(0).put("sourceHash","c".repeat(64))
        assertNull(grant(altered))
        val absent=f.copy(header);absent.put("operationStructureCreations",JSONArray());assertNull(grant(absent))
    }
    @Test fun currentEntityReadLeaseIsIndependentOfBroaderNavigationAndEditChoices() {
        val original=f.prepared();val selected=f.selection(original)
        val narrow=f.header(f.module(selected,execution=false,submit=false),selected)
        val access=requireNotNull(grant(narrow));assertFalse(access.writable);assertNull(access.source());assertNull(access.seed())
        assertTrue(OperationStructureSources.readable(narrow,f.owner,"project_tasks",f.project,f.now))
        val shown=OperationStructureDrafts.view(f.storage(selected),original,access,OperationStructureCommands.Evidence())
        assertNull(shown.optJSONObject("currentSource"));assertTrue(shown.isNull("currentValues"));assertFalse(shown.getBoolean("canSubmit"));assertFalse(shown.getBoolean("canSave"))
        for(kind in OperationStructureSources.categories)assertTrue(shown.getJSONObject("currentChoices").isNull(kind))
        assertEquals(setOf("entity","record","fieldPolicy"),OperationStructureSources.fields(shown.getJSONObject("source")))
    }
    @Test fun deniedExpiredWrongScopeOrDifferentEntityNeverAuthorizesOriginalInspection() {
        val header=f.header(f.module(),f.selected())
        val mutations=listOf<(JSONObject)->Unit>(
            {it.put("mobileScope",f.id(71)+":"+f.org)}, {it.put("operationStructureOrganizationId",f.id(72))},
            {it.put("operationStructureProjectId",f.id(73))}, {it.put("operationStructureEntity","project_milestones")},
            {it.put("module",OperationStructureSources.module("project_milestones",f.project))},
            {it.getJSONObject("operationStructureAccess").put("view",false)}, {it.put("version","unverified")},
            {it.put("verified",f.now-OfflineGrant.DAY-1)}, {it.put("verified",f.now+1)}, {it.put("leaseMs",OfflineGrant.DAY+1)})
        for(mutate in mutations) {val changed=f.copy(header);mutate(changed);assertFalse(OperationStructureSources.readable(changed,f.owner,"project_tasks",f.project,f.now));assertNull(grant(changed))}
        assertEquals(setOf(f.moduleKey()),OperationStructureSources.authorityKeys(f.owner,f.menu,"project_tasks",f.project))
    }
    @Test fun incompleteInventoryCanRetainReadAuthorityButCannotExposeAuthoringSourceOrChoices() {
        val module=f.module(complete=false,submit=false);val header=f.header(module,f.selected())
        val current=requireNotNull(grant(header));assertFalse(current.writable);assertNull(current.source())
        OperationStructureWorkspaces.context(module.getJSONObject("options").getJSONObject("props"),f.owner,"project_tasks",f.project)
        val invalid=f.copy(module);invalid.getJSONObject("options").getJSONObject("props").getJSONArray("creations").put(f.source())
        assertFalse(runCatching {OperationStructureWorkspaces.context(invalid.getJSONObject("options").getJSONObject("props"),f.owner,"project_tasks",f.project)}.isSuccess)
    }
    @Test fun completeEntityReadCanExplainMissingExecutionAccessWhileOriginalRecoveryStaysIndependent() {
        val sent=f.sent();val module=f.module(execution=false,submit=false);val props=module.getJSONObject("options").getJSONObject("props")
        props.put("reason","Current entity read access permits original recovery. Execution visibility is required for current authoring sources.")
        OperationStructureWorkspaces.context(props,f.owner,"project_tasks",f.project)
        val header=f.header(module,f.selected());val read=requireNotNull(grant(header))
        assertTrue(OperationStructureSources.readable(header,f.owner,"project_tasks",f.project,f.now));assertFalse(read.writable);assertNull(read.source())
        val original=OperationStructureDrafts.inspectOriginal(sent.data,sent.queue)
        assertTrue(original.getBoolean("canCheckReceipt"))
        for(bad in listOf("","x".repeat(1001),true,JSONObject())) {
            val invalid=f.copy(props).put("reason",bad)
            assertFalse(runCatching {OperationStructureWorkspaces.context(invalid,f.owner,"project_tasks",f.project)}.isSuccess)
            assertNull(grant(f.copy(header).put("operationStructureReason",bad)))
        }
        for(field in listOf("creations","sources")) {
            val invalid=f.copy(props);invalid.getJSONArray(field).put(f.source(if(field=="creations")f.selected() else f.selected(f.identity(mode=OperationStructureSources.RECORD))))
            assertFalse(runCatching {OperationStructureWorkspaces.context(invalid,f.owner,"project_tasks",f.project)}.isSuccess)
        }
    }
    @Test fun indexedSiblingsMustShareExactCurrentParentAndDraftVersions() {
        val selected=f.selected();val module=f.module();val props=module.getJSONObject("options").getJSONObject("props")
        val other=f.selected(f.identity(mode=OperationStructureSources.RECORD));props.getJSONArray("sources").put(f.source(other))
        assertNotNull(grant(f.header(module,selected)))
        val header=f.header(module,selected);header.getJSONArray("operationStructureMembers").getJSONObject(0).getJSONObject("target").put("revisionVersion",3)
        assertNull(grant(header))
        props.getJSONArray("sources").getJSONObject(0).getJSONObject("plan").put("status","active")
        assertFalse(runCatching {OperationStructureWorkspaces.context(props,f.owner,"project_tasks",f.project)}.isSuccess)
    }
    @Test fun nullableCategoriesRemainUnavailableAndNeverBecomeEmptyCompleteChoices() {
        val choices=f.choices().put("members",JSONObject.NULL).put("areas",JSONObject.NULL)
        val current=requireNotNull(grant(f.header(f.module(choices=choices),f.selected())))
        assertTrue(current.choices().isNull("members"));assertTrue(current.choices().isNull("areas"))
        assertTrue(current.accepts(f.values()))
        assertFalse(current.accepts(f.values().put("assigned_to",f.id(91))))
        assertFalse(runCatching {OperationStructureSources.choices(f.copy(choices).also {it.remove("members")})}.isSuccess)
    }
    @Test fun sourceMetadataBudgetCountsAllSourcesAndScopeFieldsWithoutOpeningTheirBodies() {
        val header=f.header(f.module(),f.selected());val index=header.getJSONArray("operationStructureCreations")
        val first=index.getJSONObject(0);first.put("sourceBytes",700000L)
        val second=f.copy(first);second.getJSONObject("target").put("planId",f.id(92));index.put(second)
        assertNull(grant(header))
        val scoped=f.module().getJSONObject("options").getJSONObject("props")
        val metas=OperationStructureSources.inventory(scoped.getJSONArray("creations"),true)
        assertEquals(OperationPlanSnapshots.compactBytes(scoped),OperationStructureSources.contextBytes("project_tasks",scoped.getJSONObject("access"),metas,JSONArray(),scoped.getJSONObject("choices"),scoped.get("reason")))
    }
    @Test fun sourceAndPublicProjectionRejectCrossProjectOrCompanyRecords() {
        val selected=f.selected(f.identity(mode=OperationStructureSources.RECORD))
        for(field in listOf("organization_id","project_id")) {
            val source=f.source(selected);source.getJSONObject("record").put(field,f.id(70))
            assertNull(grant(f.header(f.module(selected,source),selected),selected))
            val data=f.prepared(selected);data.getJSONObject("slot").getJSONObject("source").getJSONObject("record").put(field,f.id(70))
            assertFalse(runCatching {OperationStructureDrafts.originalSlot(data)}.isSuccess)
        }
    }
    @Test fun allPickerAndDraftRoutesAreExactWithoutImplicitCreationIdentity() {
        for(operation in OperationStructureSources.saves) {
            val base="/dashboard/operations/command/$operation"
            assertEquals(OperationStructureWorkspaces.directory(OperationStructureSources.entity(operation)),OperationStructureWorkspaces.module(Uri.parse(base)))
            for(query in listOf("project=${f.project}","project=${f.project}&plan=${f.plan}"))assertNull(requireNotNull(OperationStructureWorkspaces.route(Uri.parse("$base?$query"))).identity())
            val creation=requireNotNull(OperationStructureWorkspaces.route(Uri.parse("$base?project=${f.project}&plan=${f.plan}&draft=${f.local}")))
            assertEquals(OperationStructureSources.CREATION,creation.identity()!!.mode);assertEquals(f.local,creation.identity()!!.recordId)
            val record=requireNotNull(OperationStructureWorkspaces.route(Uri.parse("$base?project=${f.project}&plan=${f.plan}&id=${f.record}")))
            assertEquals(OperationStructureSources.RECORD,record.identity()!!.mode)
            for(query in listOf("", "project=${f.project}&project=${f.project}","project=${f.project}&draft=${f.local}","project=${f.project}&plan=${f.plan}&draft=${f.local}&id=${f.record}","project=${f.project}&plan=${f.plan}&extra=true","%70roject=${f.project}","project=${f.project}#draft"))assertNull("$base?$query",OperationStructureWorkspaces.route(Uri.parse("$base?$query")))
        }
    }
    @Test fun dependenciesHaveNoCreationPickerOrUnscopedGrant() {
        for(operation in listOf(OperationStructureSources.ADD,OperationStructureSources.REMOVE)) {
            val base="/dashboard/operations/command/$operation"
            for(query in listOf("","?project=${f.project}","?project=${f.project}&plan=${f.plan}","?project=${f.project}&plan=${f.plan}&draft=${f.local}"))assertNull(OperationStructureWorkspaces.route(Uri.parse(base+query)))
            assertEquals(OperationStructureSources.RECORD,OperationStructureWorkspaces.route(Uri.parse("$base?project=${f.project}&plan=${f.plan}&id=${f.record}"))?.mode)
        }
    }
}
