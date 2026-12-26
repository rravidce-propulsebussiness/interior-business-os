package com.propulse.businessos.hybrid

import android.app.Application
import android.net.Uri
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class OperationStockRoutesTest {
    private val project="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
    private val draft="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
    private val other="cccccccc-cccc-4ccc-8ccc-cccccccccccc"
    private fun identity(operation:String,projectId:String?=project)=OperationStockSources.Identity(operation,projectId,"creation",draft)
    @Test fun allActionsHaveIndependentCreationIdentitiesAndOnlyFourAllowCompanyScope() {
        assertEquals(10,OperationStockSources.operations.size)
        for(op in OperationStockSources.operations) {
            val id=identity(op);assertEquals(id,OperationStockSources.identity(id.json()));assertEquals(id,OperationStockSources.locator(id.scope,id.sourceId))
            assertNotEquals(id,id.copy(recordId=other))
            if(op in OperationStockSources.companyOperations)assertNull(identity(op,null).projectId)
            else assertThrows(Exception::class.java) {identity(op,null)}
        }
    }
    @Test fun companyScopeMustBeExplicitAndCannotBeInferredFromMissingProjectFields() {
        val company=OperationStockSources.Scope(null);assertEquals(company,OperationStockSources.scope(company.json()))
        assertEquals(company,OperationStockSources.moduleIdentity(OperationStockSources.module(company)))
        assertNull(OperationStockSources.moduleIdentity("operation-stock-workspaces:all"))
        assertThrows(Exception::class.java) {OperationStockSources.identity(identity(OperationStockSources.TRANSFER,null).json().also {it.remove("projectId")})}
        assertThrows(Exception::class.java) {OperationStockSources.scope(JSONObject().put("kind","project").put("projectId",JSONObject.NULL))}
    }
    @Test fun commandRouteBindsOneExactActionScopeAndCreationIdentity() {
        for(op in OperationStockSources.operations) {
            val base="/dashboard/operations/command/$op"
            assertTrue(OperationStockWorkspaces.chooser(Uri.parse(base)))
            assertEquals(identity(op),OperationStockWorkspaces.route(Uri.parse("$base?project=$project&draft=$draft"))?.identity())
            assertTrue(OperationStockSources.route(Uri.parse("$base?project=$project&draft=$draft"),identity(op),"save"))
            assertFalse(OperationStockSources.route(Uri.parse("$base?project=$project&draft=$other"),identity(op),"save"))
            if(op in OperationStockSources.companyOperations)assertEquals(identity(op,null),OperationStockWorkspaces.route(Uri.parse("$base?scope=company&draft=$draft"))?.identity())
            else assertNull(OperationStockWorkspaces.route(Uri.parse("$base?scope=company&draft=$draft")))
        }
    }
    @Test fun inlineUsagePermitsOnlyThreeActionsUnderTheMatchingProjectPage() {
        val page=Uri.parse("/dashboard/operations/stock?page=2&project=$project")
        for(op in OperationStockSources.operations)assertEquals(op in OperationStockSources.usageOperations,OperationStockSources.route(page,identity(op),"review"))
        assertFalse(OperationStockSources.route(page,identity(OperationStockSources.CONSUMPTION,other),"save"))
        assertFalse(OperationStockSources.route(Uri.parse("/dashboard/operations/stock"),identity(OperationStockSources.CONSUMPTION),"save"))
        assertFalse(OperationStockSources.route(Uri.parse("/dashboard/operations/stock?scope=company"),identity(OperationStockSources.TRANSFER,null),"save"))
    }
    @Test fun balancePagesKeepAllProjectReadsSeparateFromCompanyAuthoring() {
        val all=OperationStockBalances.route(Uri.parse("/dashboard/operations/stock"))!!
        assertEquals("operation-stock-balances:all:1",all.module);assertNull(all.projectId)
        val selected=OperationStockBalances.route(Uri.parse("/dashboard/operations/stock?project=$project&page=10000"))!!
        assertEquals(selected,OperationStockBalances.id(selected.module));assertNull(OperationStockSources.moduleIdentity(selected.module))
        assertNull(OperationStockBalances.id("operation-stock-balances:company:1"))
        assertNull(OperationStockBalances.id("operation-stock-balances:all:10001"))
    }
    @Test fun ambiguousOrEncodedSelectorsCannotAliasAStockScope() {
        val command="/dashboard/operations/command/stock_transfer"
        for(query in listOf("project=", "draft=$draft", "project=$project&scope=company", "project=$project&project=$project", "scope=company&scope=company", "scope=COMPANY", "project=${project.uppercase()}", "project=$project&unexpected=1", "project=$project&draft=$draft&draft=$draft", "project=%61"))assertNull(query,OperationStockWorkspaces.route(Uri.parse("$command?$query")))
        for(query in listOf("project=", "project=$project&project=$project", "project=${project.uppercase()}", "page=01", "page=0", "page=10001", "page=1&page=2", "project=$project&draft=$draft", "scope=company"))assertNull(query,OperationStockBalances.route(Uri.parse("/dashboard/operations/stock?$query")))
        assertNull(OperationStockBalances.route(Uri.parse("/dashboard/operations/stock?project=$project#record")))
    }
}
