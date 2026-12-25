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
    @Test fun exactExclusiveExpiryAndVersion() {
        assertTrue(NativeDashboardPolicy.current(1000, 2000, 1999, version))
        assertFalse(NativeDashboardPolicy.current(1000, 2000, 2000, version))
        assertFalse(NativeDashboardPolicy.current(1000, 2000, 999, version))
        assertFalse(NativeDashboardPolicy.current(1000, 2000, 1500, "bad"))
        assertFalse(NativeDashboardPolicy.current(1000, 604801001, 1500, version))
        assertFalse(NativeDashboardPolicy.current(0, 2000, 1500, version))
    }
}
