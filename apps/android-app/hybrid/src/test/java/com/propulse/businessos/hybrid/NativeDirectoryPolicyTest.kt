package com.propulse.businessos.hybrid

import org.junit.Assert.*
import org.junit.Test

class NativeDirectoryPolicyTest {
    private val version = "a".repeat(64)
    @Test fun onlyInternalDashboardRoutes() {
        listOf("/dashboard", "/dashboard/projects/abc-123", "/dashboard/finance?tab=invoices")
            .forEach { assertEquals(it, NativeDirectoryPolicy.destination(it)) }
        listOf("https://sghomesinterior.in/dashboard", "//sghomesinterior.in/dashboard",
            "/login", "/dashboard/../settings", "/dashboard/%2e%2e/settings",
            "/dashboard//settings", "/dashboard#token", "/dashboard\\settings")
            .forEach { assertNull(it, NativeDirectoryPolicy.destination(it)) }
    }
    @Test fun nativeRoutesDoNotSilentlyAdoptUnsupportedWorkflows() {
        val lead = "33333333-3333-4333-8333-333333333333"
        assertEquals("dashboard", NativeDirectoryPolicy.module("/dashboard"))
        assertEquals("leads", NativeDirectoryPolicy.module("/dashboard/crm/leads?q=site%20visit&page=2"))
        assertEquals("leads", NativeDirectoryPolicy.module("/dashboard/crm/leads?view=list"))
        assertEquals("lead-workspaces:" + lead, NativeDirectoryPolicy.module("/dashboard/crm/leads/$lead?page=2"))
        listOf("/dashboard?tab=finance", "/dashboard/crm/leads?view=board",
            "/dashboard/crm/leads?activity=visits", "/dashboard/crm/leads?q=a&q=b",
            "/dashboard/crm/leads/$lead?manage=true", "/dashboard/crm/leads/not-a-uuid",
            "/dashboard/crm/leads/$lead#history", "/dashboard/quotations?edit=true")
            .forEach { assertNull(it, NativeDirectoryPolicy.module(it)) }
    }
    @Test fun quotationDirectoryOnly() {
        val base = "/dashboard/quotations"
        listOf(base, "$base?page=200", "$base?q=Q%2010&status=shared&page=2").forEach {
            assertEquals("quotations", NativeDirectoryPolicy.module(it))
        }
        listOf("?q=x&q=y", "?status=draft", "?page=0", "?page=201", "?page=-1",
            "?page=2&page=3", "/new", "/packages", "?share=true").forEach {
            assertNull(NativeDirectoryPolicy.module(base + it))
        }
    }
    @Test fun exactExclusiveExpiryAndVersion() {
        assertTrue(NativeDirectoryPolicy.current(1000, 2000, 1999, version))
        assertFalse(NativeDirectoryPolicy.current(1000, 2000, 2000, version))
        assertFalse(NativeDirectoryPolicy.current(1000, 2000, 999, version))
        assertFalse(NativeDirectoryPolicy.current(1000, 2000, 1500, "bad"))
        assertFalse(NativeDirectoryPolicy.current(1000, 604801001, 1500, version))
        assertFalse(NativeDirectoryPolicy.current(0, 2000, 1500, version))
    }
}
