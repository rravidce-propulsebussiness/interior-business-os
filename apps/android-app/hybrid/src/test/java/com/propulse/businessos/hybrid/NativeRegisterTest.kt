package com.propulse.businessos.hybrid

import org.junit.Assert.*
import org.junit.Test
import org.json.JSONObject
import org.json.JSONArray

@org.junit.runner.RunWith(org.robolectric.RobolectricTestRunner::class)
@org.robolectric.annotation.Config(sdk = [35], manifest = org.robolectric.annotation.Config.NONE)
class NativeRegisterTest {
    @Test fun costAndTenantBoundaries(){
        val row=JSONObject().put("title","Sample").put("private","never display")
        val props=JSONObject().put("documents",JSONArray().put(row)).put("projects",JSONArray().put(row))
            .put("org","o").put("userId","u")
        assertNull(NativeRegister.page("boq",props,"u:o","",0))
        assertNull(NativeRegister.page("cutlist",props,"u:b","",0))
        assertFalse(NativeRegister.page("cutlist",props,"u:o","",0).toString().contains("never display"))
        props.put("canViewCost",true)
        assertEquals("Sample",NativeRegister.page("boq",props,"u:o","",0)!!.rows.single().name)
    }
    @Test fun issuedTotalIsIndependentOfSearch(){
        val props=JSONObject().put("tab","invoices").put("issuedTotal","456.20")
            .put("invoiceRows",JSONArray().put(JSONObject().put("number","Draft").put("total","44")))
        assertNull(NativeRegister.page("expenses",props,"u:o","",0))
        val page=NativeRegister.page("finance",props,"u:o","other",0)!!
        assertTrue(page.rows.isEmpty())
        assertTrue(page.summary.endsWith("456.20"))
    }
    @Test fun panelsArePaged(){
        val panels=JSONArray()
        repeat(42){panels.put(JSONObject().put("item","Door $it").put("quantity",1))}
        val props=JSONObject().put("userId","u").put("org","o").put("projects",
            JSONArray().put(JSONObject().put("document",JSONObject().put("panels",panels))))
        assertTrue(NativeRegister.lines("cutlist",props,"u:o",0,0)!!.more)
        assertEquals(17, NativeRegister.lines("cutlist",props,"u:o",0,25)!!.rows.size)
        assertNull(NativeRegister.lines("cutlist",props,"u:x",0,0))
    }
}
