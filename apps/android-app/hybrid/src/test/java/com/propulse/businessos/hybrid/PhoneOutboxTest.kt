package com.propulse.businessos.hybrid

import android.app.Application
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34], application=Application::class)
class PhoneOutboxTest {
    private fun message(id:String, scope:String="user:company", line:String="business-line", to:String="919876543210", checked:Boolean=false) =
        JSONObject().put("id",id).put("scope",scope).put("line",line).put("to",to)
            .put("body","Saved reply").put("created",1700000000000L).put("check",checked)
    @Test fun `online and offline threads share durable queue ids and real delivery states`() {
        val queue=JSONArray().put(message("queued")).put(message("sending",checked=true)).put(message("unknown",checked=true))
        val rows=PhoneOutbox.rows(queue,"user:company","business-line","919876543210","sending")
        assertEquals(3,rows.length())
        assertEquals("queued",rows.getJSONObject(0).getString("id"))
        assertEquals("queued",rows.getJSONObject(0).getString("status"))
        assertEquals("sending",rows.getJSONObject(1).getString("status"))
        assertEquals("uncertain",rows.getJSONObject(2).getString("status"))
        assertEquals("DELIVERY_UNCONFIRMED",rows.getJSONObject(2).getString("error_code"))
        assertEquals("2023-11-14T22:13:20Z",rows.getJSONObject(0).getString("occurred_at"))
        assertEquals("outbound",rows.getJSONObject(0).getString("direction"))
        assertTrue(queue.getJSONObject(2).getBoolean("check"))
    }
    @Test fun `outbox reads cannot mix companies business numbers or customers`() {
        val queue=JSONArray().put(message("ours"))
            .put(message("other-company",scope="user:other-company"))
            .put(message("other-number",line="other-line"))
            .put(message("other-person",to="919999999999"))
        val rows=PhoneOutbox.rows(queue,"user:company","business-line","919876543210","")
        assertEquals(1,rows.length())
        assertEquals("ours",rows.getJSONObject(0).getString("id"))
        assertEquals(4,queue.length())
    }
}
