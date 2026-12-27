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
class OperationSnagRuntimeTest {
    private val f=SnagFixture
    private fun directory():JSONObject {
        val props=JSONObject().put("organizationId",f.owner().substringAfter(':')).put("access",JSONObject().put("schemaVersion",1).put("complete",true).put("view",true)).put("projects",JSONArray().put(JSONObject().put("id",f.identity().projectId).put("label","Selected project")))
        return JSONObject().put("mobileScope",f.owner()).put("version","b".repeat(64)).put("verified",f.now).put("leaseMs",OfflineGrant.DAY).put("options",JSONObject().put("module",OperationSnagWorkspaces.DIRECTORY).put("props",props))
    }
    @Test fun narrowSnagNavigationIncludesOnlyTheDedicatedDirectoryAndCanonicalRegister() {
        val allowed=ModuleRuntime.available(JSONArray().put(JSONObject().put("href","/dashboard/operations/project_snags")))
        assertEquals(setOf("project_snags",OperationSnagWorkspaces.DIRECTORY),allowed);for(other in listOf("operations","projects","execution_plans","handover_records"))assertFalse(other in allowed)
        assertEquals(OperationSnagWorkspaces.CHOOSER,ModuleRuntime.module(Uri.parse("/dashboard/operations/command/snag_create"),true))
        for(operation in OperationSnagSources.operations) {val id=if(operation==OperationSnagSources.CREATE)"draft" else "id";assertEquals(OperationSnagSources.module(f.identity().projectId),ModuleRuntime.module(Uri.parse("/dashboard/operations/command/$operation?project=${f.identity().projectId}&$id=${f.claim}"),true))}
    }
    @Test fun chooserRevalidatesItsIndependentDirectoryAndNeverGrantsSourceAuthority() {
        val raw=directory();val key="editor:${f.owner()}:${f.menu}:quotation-options:module:${OperationSnagWorkspaces.DIRECTORY}";val split=RecordStore.split(key,raw);val header=RecordStore.moduleHeader(split.first,false){error("Directory header opened a body")}
        assertTrue(OperationSnagWorkspaces.directoryReadable(header,f.owner(),f.now));assertEquals(listOf(f.identity().projectId),OperationSnagWorkspaces.directoryMembers(header,f.owner(),f.now));assertTrue(OperationSnagWorkspaces.revalidate(OperationSnagWorkspaces.CHOOSER));assertTrue(OperationSnagWorkspaces.invalidated(OperationSnagWorkspaces.CHOOSER,OperationSnagWorkspaces.DIRECTORY))
        assertFalse(OperationSnagWorkspaces.directoryReadable(header,f.owner(),f.now+OfflineGrant.DAY));assertFalse(OperationSnagWorkspaces.directoryReadable(f.copy(header).put("mobileScope",f.claim+":"+f.owner().substringAfter(':')),f.owner(),f.now))
        val policy=EditorAccess.Policy(f.owner(),f.menu,"session",f.now,true,{name->if(name==OperationSnagWorkspaces.DIRECTORY)header else JSONObject()},{JSONObject()},{JSONObject()},{false},{false},{false})
        assertTrue(policy.route(Uri.parse("/dashboard/operations/command/snag_create")));assertFalse(policy.grant(OperationSnagSources.module(f.identity().projectId)));assertFalse(policy.allows(f.pending().row))
    }
    @Test fun recordNavigationPreservesPhysicalRowsAndKnownActionNames() {
        val e=f.preparation("snag_in_progress");val record=e.getJSONObject("context").getJSONArray("records").getJSONObject(0).getJSONObject("record");val props=JSONObject().put("entity","project_snags").put("records",JSONArray().put(record)).put("actions",JSONObject().put("snag",JSONArray(OperationSnagSources.operations.toList())))
        val page=ModuleRuntime.registerPage(props,Uri.parse("/dashboard/operations/project_snags"))!!;assertEquals(7,page.getJSONObject("actions").getJSONArray("snag").length())
        val detail=ModuleRuntime.registerPage(props,Uri.parse("/dashboard/operations/project_snags/${record.getString("id")}"))!!;f.same(record,detail.getJSONObject("row"));assertEquals(f.identity(e).projectId,detail.getJSONObject("row").getString("project_id"))
        props.getJSONObject("actions").getJSONArray("snag").put("stock_count");assertThrows(Exception::class.java) {ModuleRuntime.registerPage(props,Uri.parse("/dashboard/operations/project_snags"))}
    }
    @Test fun currentRecordReadSupportsRawPreparationWithoutAnyCurrentActionGrant() {
        val e=f.preparation(OperationSnagSources.ASSIGN);val context=f.copy(e.getJSONObject("context")).put("creation",JSONObject.NULL).put("assignmentContext",JSONObject.NULL).put("choices",OperationSnagSources.emptyChoices());context.getJSONObject("access").put("submit",false);context.getJSONArray("records").getJSONObject(0).put("actions",JSONArray())
        val header=f.header(e,context);val policy=EditorAccess.Policy(f.owner(e),f.menu,"session",f.now,true,{name->if(name==OperationSnagSources.module(f.identity(e).projectId))header else JSONObject()},{JSONObject()},{JSONObject()},{false},{false},{false})
        assertTrue(policy.grant(OperationSnagSources.module(f.identity(e).projectId)));val grant=f.grant(e,context=context);assertNotNull(grant.seed());assertNull(grant.review());assertFalse(grant.writable)
        val empty=f.empty(e);val shown=OperationSnagDrafts.view(f.storage(e),empty,grant,OperationSnagCommands.Evidence());assertTrue(shown.getBoolean("canSave"));assertFalse(shown.getBoolean("canSubmit"));val saved=OperationSnagDrafts.save(f.storage(e),empty,grant,OperationSnagCommands.Evidence(),shown.getString("token"),checkNotNull(grant.seed()));assertTrue(saved.getJSONObject("slot").isNull("source"))
    }
}
