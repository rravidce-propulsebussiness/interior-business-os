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
class SalaryRouteTest {
    private fun uri(suffix:String="")=Uri.parse("/dashboard/finance?tab=salaries"+suffix)
    @Test fun requiresFinanceNavigationAndExactQuery(){
        assertFalse("salaries" in ModuleRuntime.available(JSONArray()))
        assertTrue("salaries" in ModuleRuntime.available(JSONArray().put(JSONObject().put("href","/dashboard/finance"))))
        assertEquals("salaries",ModuleRuntime.module(uri("&period=month")))
        for(suffix in listOf("&month=2026-13","&month=2026-12&month=2026-11","&tab=gst","&q=x","#pay","&period=invalid"))
            assertNull(ModuleRuntime.module(uri(suffix)))
    }
    @Test fun rejectsMismatchedMonthAndMissingPermission(){
        val ledger=JSONObject().put("selected","2026-12").put("rows",JSONArray())
        val props=JSONObject().put("tab","salaries").put("ledger",ledger)
        assertFalse(ModuleRuntime.salaryPage(props,uri()))
        props.put("canPayments",true)
        assertTrue(ModuleRuntime.salaryPage(props,uri()))
        assertTrue(ModuleRuntime.salaryPage(props,uri("&month=2026-12")))
        assertFalse(ModuleRuntime.salaryPage(props,uri("&month=2026-11")))
        ledger.remove("rows")
        assertFalse(ModuleRuntime.salaryPage(props,uri()))
    }
}
