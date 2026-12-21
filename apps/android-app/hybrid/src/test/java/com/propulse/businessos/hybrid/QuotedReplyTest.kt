package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], manifest = Config.NONE, application = android.app.Application::class)
class QuotedReplyTest {
    @Test fun savedParentSurvivesReloadAndIsSentOnlyForTheCorrectChat() {
        val parent="00000000-0000-4000-8000-000000000012"
        val queue=JSONArray().put(JSONObject().put("scope","account").put("line","line")
            .put("to","recipient").put("id","local").put("body","Hello")
            .put("created",1L).put("replyToId",parent))
        val reopened=JSONArray(queue.toString())
        val row=PhoneOutbox.rows(reopened,"account","line","recipient","").getJSONObject(0)
        assertEquals(parent,row.getString("replyToId"))
        assertEquals(0,PhoneOutbox.rows(reopened,"account","other","recipient","").length())
        assertEquals(0,PhoneOutbox.rows(reopened,"account","line","other","").length())
        val payload=JSONObject()
        PhoneOutbox.attachParent(payload,reopened.getJSONObject(0).getString("replyToId"))
        assertEquals(parent,payload.getString("replyToId"))
        val ordinary=JSONObject()
        PhoneOutbox.attachParent(ordinary,"")
        assertFalse(ordinary.has("replyToId"))
        assertFalse(PhoneOutbox.validParent("bad"))
    }
}
