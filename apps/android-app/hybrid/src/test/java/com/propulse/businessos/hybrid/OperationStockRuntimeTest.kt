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
class OperationStockRuntimeTest {
    private val f=StockFixture
    private fun access()=JSONObject().put("schemaVersion",1).put("complete",true).put("view",true)
    private fun module(name:String,props:JSONObject)=JSONObject().put("mobileScope",f.owner()).put("version","b".repeat(64)).put("verified",f.now).put("leaseMs",OfflineGrant.DAY).put("options",JSONObject().put("module",name).put("props",props))
    private fun scopes()=JSONObject().put("organizationId",f.owner().substringAfter(':')).put("actorId",f.owner().substringBefore(':')).put("access",access()).put("scopes",JSONArray().put(JSONObject().put("scope",f.identity().scope.json()).put("label","Selected project")).put(JSONObject().put("scope",OperationStockSources.Scope(null).json()).put("label","Company")))
    private fun balances(page:OperationStockBalances.Page)=JSONObject().put("organizationId",f.owner().substringAfter(':')).put("actorId",f.owner().substringBefore(':')).put("projectId",page.projectId?:JSONObject.NULL).put("access",access()).put("result",JSONObject().put("rows",JSONArray()).put("total",0).put("page",page.page)).put("canConsume",page.projectId!=null)
    private fun header(name:String,props:JSONObject):JSONObject {val split=RecordStore.split("editor:${f.owner()}:${f.menu}:quotation-options:module:$name",module(name,props));return RecordStore.moduleHeader(split.first,false){error("Read header opened a body")}}
    @Test fun dedicatedRoutesAndNarrowStockMenuDoNotRequireExecutionOrProjectNavigation() {
        for(href in listOf("/dashboard/operations/inventory_transactions",OperationStockBalances.PATH)) {
            val allowed=ModuleRuntime.available(JSONArray().put(JSONObject().put("href",href)))
            assertEquals(setOf("inventory_transactions",OperationStockWorkspaces.DIRECTORY),allowed);assertFalse("operations" in allowed);assertFalse("projects" in allowed);assertFalse("execution_plans" in allowed)
        }
        for(operation in OperationStockSources.operations) {
            val base="/dashboard/operations/command/$operation";assertEquals(OperationStockWorkspaces.CHOOSER,ModuleRuntime.module(Uri.parse(base),true));assertEquals(OperationStockSources.module(f.identity().projectId),ModuleRuntime.module(Uri.parse("$base?project=${f.identity().projectId}"),true))
        }
        assertEquals("operation-stock-balances:all:1",ModuleRuntime.module(Uri.parse(OperationStockBalances.PATH),true));assertNull(ModuleRuntime.module(Uri.parse(OperationStockBalances.PATH+"?scope=company"),true))
    }
    @Test fun scopeChooserUsesOnlyAuthenticatedNavigationMembersAndActionScopeRules() {
        val props=scopes();val h=header(OperationStockWorkspaces.DIRECTORY,props);assertTrue(OperationStockWorkspaces.directoryReadable(h,f.owner(),f.now));assertEquals(2,OperationStockWorkspaces.directoryMembers(h,f.owner(),f.now).size)
        assertTrue(OperationStockWorkspaces.revalidate(OperationStockWorkspaces.CHOOSER));assertTrue(OperationStockWorkspaces.invalidated(OperationStockWorkspaces.CHOOSER,OperationStockWorkspaces.DIRECTORY))
        for(operation in OperationStockSources.operations) {val chosen=OperationStockWorkspaces.chooserProps(props,Uri.parse("/dashboard/operations/command/$operation"),f.owner());assertEquals(operation in OperationStockSources.companyOperations,chosen.getBoolean("companyAvailable"));assertEquals(1,chosen.getJSONArray("projects").length())}
        assertFalse(OperationStockWorkspaces.directoryReadable(f.copy(h).put("stockScopeActorId",f.claim),f.owner(),f.now));assertFalse(OperationStockWorkspaces.directoryReadable(h,f.owner(),f.now+OfflineGrant.DAY))
        val duplicate=scopes();duplicate.getJSONArray("scopes").put(duplicate.getJSONArray("scopes").getJSONObject(0));assertThrows(Exception::class.java) {OperationStockWorkspaces.directory(duplicate,f.owner())}
    }
    @Test fun balanceReadAuthorityNeverBecomesCompanyOrStockWriteAuthority() {
        val all=OperationStockBalances.Page(null,1);val project=OperationStockBalances.Page(f.identity().projectId,2);val allHeader=header(all.module,balances(all));val projectHeader=header(project.module,balances(project))
        assertTrue(OperationStockBalances.readable(allHeader,f.owner(),all,f.now));assertFalse(OperationStockBalances.readable(allHeader,f.owner(),project,f.now));assertTrue(OperationStockBalances.readable(projectHeader,f.owner(),project,f.now))
        val policy=EditorAccess.Policy(f.owner(),f.menu,"session",f.now,true,{name->when(name){all.module->allHeader;project.module->projectHeader;else->JSONObject()}},{JSONObject()},{JSONObject()},{false},{false},{false})
        assertTrue(policy.route(Uri.parse(OperationStockBalances.PATH)));assertTrue(policy.route(Uri.parse(OperationStockBalances.PATH+"?project=${project.projectId}&page=2")));assertFalse(policy.grant(OperationStockSources.module(null as String?)));assertFalse(policy.grant(OperationStockSources.module(project.projectId)));assertFalse(policy.allows(f.pending().row))
        assertThrows(Exception::class.java) {OperationStockBalances.context(balances(all).put("canConsume",true),f.owner(),all)}
        assertThrows(Exception::class.java) {OperationStockBalances.context(balances(project).put("actorId",f.claim),f.owner(),project)}
    }
    @Test fun balanceRenderedVersionBindsSourceChangesAndUnavailableSourceState() {
        val version="a".repeat(64);val source="b".repeat(64);val same=OperationStockBalances.renderedVersion(version,source)
        assertEquals(same,OperationStockBalances.renderedVersion(version,source));assertNotEquals(same,OperationStockBalances.renderedVersion(version,"c".repeat(64)));assertNotEquals(same,OperationStockBalances.renderedVersion("d".repeat(64),source));assertNotEquals(same,OperationStockBalances.renderedVersion(version,null))
        val page=OperationStockBalances.Page(f.identity().projectId,3);assertTrue(OperationStockWorkspaces.invalidated(page.module,OperationStockSources.module(page.projectId)));assertFalse(OperationStockWorkspaces.invalidated(OperationStockBalances.Page(null,1).module,OperationStockSources.module(null as String?)))
    }
    @Test fun registerPreservesCanonicalRecordPreviewFieldsAndKnownActionNavigation() {
        val entry=f.preparation();val record=entry.getJSONObject("receipt").getJSONObject("result").getJSONObject("record");val props=JSONObject().put("entity","inventory_transactions").put("records",JSONArray().put(record)).put("actions",JSONObject().put("stock",JSONArray(OperationStockSources.operations.toList())))
        val list=ModuleRuntime.registerPage(props,Uri.parse("/dashboard/operations/inventory_transactions"))!!;assertEquals(10,list.getJSONObject("actions").getJSONArray("stock").length())
        val detail=ModuleRuntime.registerPage(props,Uri.parse("/dashboard/operations/inventory_transactions/${record.getString("id")}"))!!;f.same(record,detail.getJSONObject("row"));assertEquals(record.getString("kind"),detail.getJSONObject("row").getString("kind"));assertEquals(record.get("project_id"),detail.getJSONObject("row").get("project_id"))
        props.getJSONObject("actions").getJSONArray("stock").put("inspection_create");assertThrows(Exception::class.java) {ModuleRuntime.registerPage(props,Uri.parse("/dashboard/operations/inventory_transactions"))}
    }
    @Test fun inlineSavedIndexExposesOnlyCompatibleFixedRowsAndNeverHiddenRawFields() {
        val entry=f.preparation(OperationStockSources.CONSUMPTION);val values=f.values(entry).put("lot_id",f.values(entry).getString("lot_id").uppercase()).put("source_location_id",f.values(entry).getString("source_location_id").uppercase());val item=OperationStockDrafts.savedItem(f.raw(entry,values,false))
        val usage=item.getJSONObject("usage");assertEquals(setOf("lotId","sourceLocationId"),OperationStockSources.fields(usage));assertEquals(values.getString("lot_id").lowercase(),usage.getString("lotId"))
        for(field in listOf("area_id","task_id","work_package_id","estimate_line_id","movement_date"))assertTrue(OperationStockDrafts.savedItem(f.raw(entry,f.copy(values).put(field," Unfinished "),false)).isNull("usage"))
        assertTrue(OperationStockDrafts.savedItem(f.raw(f.preparation(OperationStockSources.TRANSFER))).isNull("usage"))
    }
}
