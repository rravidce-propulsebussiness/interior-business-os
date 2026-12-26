package com.propulse.businessos.hybrid

import android.app.Application
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class OperationStructureSourcesTest {
    private val f=StructureFixture
    @Test fun modeDistinguishesIndependentLocalCreationsFromCanonicalRecordIdentity() {
        val creation=f.identity(localId=f.record);val record=f.identity(mode=OperationStructureSources.RECORD)
        assertEquals(creation.recordId,record.recordId);assertNotEquals(creation.sourceId,record.sourceId)
        assertNotEquals(OperationStructureDrafts.key(f.owner,f.menu,creation),OperationStructureDrafts.key(f.owner,f.menu,record))
        for(identity in listOf(creation,record,f.identity(localId=f.id(22))))assertEquals(identity,OperationStructureSources.locator(f.project,identity.sourceId))
        assertThrows(IllegalArgumentException::class.java){f.identity(OperationStructureSources.ADD,OperationStructureSources.CREATION)}
    }
    @Test fun identityRequiresExactModeOperationProjectPlanAndRecordFields() {
        val id=f.identity().json()
        for(value in listOf(f.copy(id).put("creation",true),f.copy(id).put("mode",true),f.copy(id).put("mode","new"),f.copy(id).put("operation","task_progress"),f.copy(id).put("recordId","unfinished"),f.copy(id).also {it.remove("planId")}))assertFalse(runCatching {OperationStructureSources.identity(value)}.isSuccess)
        assertEquals("work_packages",f.identity(OperationStructureSources.WORK).entity)
        assertEquals("project_milestones",f.identity(OperationStructureSources.MILESTONE).entity)
        assertEquals("project_tasks",f.identity(OperationStructureSources.REMOVE).entity)
    }
    @Test fun canonicalTargetKeepsThreeSeparateVersionAxesAndAllowsUnavailableDraftOnlyAsOriginal() {
        val target=f.target().json();assertTrue(runCatching {OperationStructureSources.target(OperationStructureSources.TASK,f.project,target)}.isSuccess)
        val missing=f.copy(target).put("revisionId",JSONObject.NULL).put("revisionVersion",0)
        assertTrue(runCatching {OperationStructureSources.target(OperationStructureSources.TASK,f.project,missing)}.isSuccess)
        for(value in listOf(f.copy(target).put("recordVersion",1),f.copy(target).put("revisionVersion",0),f.copy(target).put("planVersion",0),f.copy(target).put("planVersion",2147483648L),f.copy(target).put("recordId",f.record),f.copy(target).put("revisionId",JSONObject.NULL),f.copy(target).put("context",f.context.uppercase()),f.copy(target).put("extra",true)))assertFalse(runCatching {OperationStructureSources.target(OperationStructureSources.TASK,f.project,value)}.isSuccess)
    }
    @Test fun selectionNeverTreatsALocalUuidAsTheCanonicalCreationRecord() {
        val selected=f.selected();assertNull(selected.target.recordId)
        assertEquals(selected,OperationStructureSources.selection(selected.json()))
        assertFalse(runCatching {OperationStructureSources.selected(selected.identity,f.target(creation=false).json())}.isSuccess)
        assertFalse(runCatching {OperationStructureSources.selected(f.identity(mode=OperationStructureSources.RECORD),f.target().json())}.isSuccess)
        assertFalse(runCatching {OperationStructureSources.selected(selected.identity,f.target().json().put("planId",f.id(66)))}.isSuccess)
        assertFalse(runCatching {OperationStructureSources.selected(f.identity(mode=OperationStructureSources.RECORD,localId=f.id(77)),f.target(creation=false).json())}.isSuccess)
    }
    @Test fun entityModulesAreExactAndDoNotMergeIndependentReadScopes() {
        val modules=OperationStructureSources.entities.map {OperationStructureSources.module(it,f.project)}
        assertEquals(3,modules.distinct().size)
        for(module in modules)assertEquals(f.project,OperationStructureSources.moduleIdentity(module)?.second)
        for(module in listOf("operation-structure-workspaces:"+f.project,modules[0]+":extra",modules[0]+"?all=true","operation-structure-workspaces:execution_plans:"+f.project))assertNull(OperationStructureSources.moduleIdentity(module))
    }
    @Test fun minimalPlanAndDraftPrimitivesRejectJoinedOrMismatchedData() {
        val target=f.target();OperationStructureSources.parents(target,f.plan(),f.revision())
        assertFalse(runCatching {OperationStructureSources.parents(target,f.plan().put("version",8),f.revision())}.isSuccess)
        assertFalse(runCatching {OperationStructureSources.parents(target,f.plan(),f.revision().put("version",3))}.isSuccess)
        assertFalse(runCatching {OperationStructureSources.parents(target,f.plan(),null)}.isSuccess)
        assertFalse(runCatching {OperationStructureSources.plan(f.plan().put("managerName","Unrelated member"))}.isSuccess)
        assertFalse(runCatching {OperationStructureSources.draftRevision(f.revision().put("snapshot",JSONObject()))}.isSuccess)
    }
    @Test fun fieldPolicyCannotAcquireAClearOrReplacementMeaning() {
        OperationStructureSources.fieldPolicy(f.policy())
        for(key in listOf("canClearDates","canClearReferences"))assertFalse(runCatching {OperationStructureSources.fieldPolicy(f.policy().put(key,true))}.isSuccess)
        assertFalse(runCatching {OperationStructureSources.fieldPolicy(f.policy().put("blankOptionalBehavior","clear"))}.isSuccess)
    }
    @Test fun fullContextsAndIndexedGrantsShareTheCombinedFiveHundredSourceBoundary() {
        val selected=f.selected();val module=f.module();val props=module.getJSONObject("options").getJSONObject("props")
        val creations=JSONArray().put(f.source(selected))
        fun creation(i:Int)=f.source(selected).also {
            it.getJSONObject("target").put("planId",f.id(100+i)).put("revisionId",f.id(1000+i))
            it.getJSONObject("plan").put("id",f.id(100+i));it.getJSONObject("draftRevision").put("id",f.id(1000+i))
        }
        for(i in 1..498)creations.put(creation(i))
        props.put("creations",creations).put("sources",JSONArray().put(f.source(f.selected(f.identity(mode=OperationStructureSources.RECORD)))))
        OperationStructureWorkspaces.context(props,f.owner,selected.entity,f.project)
        assertTrue(requireNotNull(OperationStructureSources.grant(f.header(module,selected),f.owner,f.project,selected.id,f.now)).writable)
        creations.put(creation(499))
        assertFalse(runCatching {OperationStructureWorkspaces.context(props,f.owner,selected.entity,f.project)}.isSuccess)
        assertNull(OperationStructureSources.grant(f.header(module,selected),f.owner,f.project,selected.id,f.now))
    }
}
