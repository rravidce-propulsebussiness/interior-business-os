package com.propulse.businessos.hybrid

import org.junit.Assert.*
import org.junit.Test

class NativeDashboardPolicyTest {
    private val version = "a".repeat(64)
    @Test fun onlyInternalDashboardRoutes() {
        listOf("/dashboard", "/dashboard/projects/abc-123", "/dashboard/finance?tab=invoices")
            .forEach { assertEquals(it, NativeDashboardPolicy.destination(it)) }
        listOf("https://sghomesinterior.in/dashboard", "//sghomesinterior.in/dashboard",
            "/login", "/dashboard/../settings", "/dashboard/%2e%2e/settings",
            "/dashboard//settings", "/dashboard#token", "/dashboard\\settings")
            .forEach { assertNull(it, NativeDashboardPolicy.destination(it)) }
    }
    @Test fun nativeRoutesDoNotSilentlyAdoptUnsupportedWorkflows() {
        val lead = "33333333-3333-4333-8333-333333333333"
        assertEquals("dashboard", NativeDashboardPolicy.module("/dashboard"))
        assertEquals("leads", NativeDashboardPolicy.module("/dashboard/crm/leads?q=site%20visit&page=2"))
        assertEquals("leads", NativeDashboardPolicy.module("/dashboard/crm/leads?view=list"))
        assertEquals("lead-workspaces:" + lead, NativeDashboardPolicy.module("/dashboard/crm/leads/$lead?page=2"))
        listOf("/dashboard?tab=finance", "/dashboard/crm/leads?view=board",
            "/dashboard/crm/leads?activity=visits", "/dashboard/crm/leads?q=a&q=b",
            "/dashboard/crm/leads/$lead?manage=true", "/dashboard/crm/leads/not-a-uuid",
            "/dashboard/crm/leads/$lead#history", "/dashboard/quotations?mode=new")
            .forEach { assertNull(it, NativeDashboardPolicy.module(it)) }
    }
    @Test fun exactWorkspaceRoutes() {
        val id = "33333333-3333-4333-8333-333333333333"
        assertEquals("projects", NativeDashboardPolicy.module("/dashboard/projects"))
        assertEquals("project-workspaces:$id", NativeDashboardPolicy.module("/dashboard/projects/$id"))
        assertEquals("quotations", NativeDashboardPolicy.module("/dashboard/quotations"))
        assertEquals("quotation-workspaces:$id", NativeDashboardPolicy.module("/dashboard/quotations/$id/studio"))
        assertEquals("expenses", NativeDashboardPolicy.module("/dashboard/finance?tab=expenses"))
        listOf("/dashboard/projects/$id/payments", "/dashboard/projects/$id?admin=1",
            "/dashboard/finance?tab=expenses&tab=invoices", "/dashboard/quotations/$id/studio?mode=pdf",
            "/dashboard/quotations/invalid/studio").forEach { assertNull(NativeDashboardPolicy.module(it)) }
    }
    @Test fun registersUseBoundedPagesAndExactIds() {
        val id = "33333333-3333-4333-8333-333333333333"
        val root = "/dashboard/operations"
        for (entity in NativeDashboardPolicy.registers) {
            assertEquals(entity, NativeDashboardPolicy.module("$root/$entity"))
            assertEquals(entity, NativeDashboardPolicy.module("$root/$entity/$id"))
            assertEquals(entity, NativeDashboardPolicy.module("$root/$entity?project=$id&page=200"))
            assertNull(NativeDashboardPolicy.module("$root/$entity?page=201"))
            assertNull(NativeDashboardPolicy.module("$root/$entity/$id?page=2"))
        }
        assertNull(NativeDashboardPolicy.module("$root/unlisted"))
        assertNull(NativeDashboardPolicy.module("$root/project_tasks?project=$id&project=$id"))
        assertEquals("quotations", NativeDashboardPolicy.module("/dashboard/quotations?page=2"))
        assertNull(NativeDashboardPolicy.module("/dashboard/quotations?page=0"))
    }
    @Test fun exactExclusiveExpiryAndVersion() {
        assertTrue(NativeDashboardPolicy.current(1000, 2000, 1999, version))
        assertFalse(NativeDashboardPolicy.current(1000, 2000, 2000, version))
        assertFalse(NativeDashboardPolicy.current(1000, 2000, 999, version))
        assertFalse(NativeDashboardPolicy.current(1000, 2000, 1500, "bad"))
        assertFalse(NativeDashboardPolicy.current(1000, 604801001, 1500, version))
        assertFalse(NativeDashboardPolicy.current(0, 2000, 1500, version))
    }
}
