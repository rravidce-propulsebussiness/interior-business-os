package com.propulse.businessos.hybrid

import android.app.Application
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.util.UUID

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class ProjectLinkTest {
    private val first="11111111-1111-4111-8111-111111111111"
    private val second="22222222-2222-4222-8222-222222222222"
    private fun link(id:String=first)=JSONObject().put("key",UUID.randomUUID().toString())
        .put("state","pending").put("kind","project")
        .put("input",JSONObject().put("leadId",id).put("version",7))

    @Test fun holdsOnlyDependentRequestsAndSkipsMissingPermissions(){
        for(state in listOf("review","sending")){
            val other=link(second)
            val rows=JSONArray().put(link()).put(link().put("state",state)).put(other)
            assertSame(other,DocumentSync.next(rows))
            assertNull(DocumentSync.next(rows) { false })
        }
        val other=link(second)
        assertSame(other,DocumentSync.next(JSONArray().put(link()).put(other)) { it===other })
    }

    @Test fun strictLinkInputCannotCarryAttachmentsOrAlternateProjectIds(){
        assertTrue(DocumentSync.ready(link()))
        assertFalse(DocumentSync.ready(link("bad")))
        assertFalse(DocumentSync.ready(link().put("file",JSONObject())))
        assertFalse(DocumentSync.ready(link().put("recovery",JSONObject())))
        for(value in listOf("7",0,-1,7.5)){
            val row=link()
            row.getJSONObject("input").put("version",value)
            assertFalse(DocumentSync.ready(row))
        }
        val altered=link()
        altered.getJSONObject("input").put("projectId",second)
        assertFalse(DocumentSync.ready(altered))
    }

    @Test fun onlyTheServerProjectIdCompletesTheLink(){
        val row=link().put("state","sending")
        DocumentSync.resolve(row,JSONObject().put("ok",true).put("projectId",second))
        assertEquals("done",row.getString("state"))
        assertEquals(second,row.getString("remote"))
        assertEquals(first,row.getJSONObject("input").getString("leadId"))
        assertFalse(DocumentSync.ready(row))
        for(reply in listOf(JSONObject(),JSONObject().put("ok",true).put("id",second),
            JSONObject().put("ok","true").put("projectId",second),JSONObject().put("ok",true).put("projectId","bad"))){
            val unknown=link().put("state","sending")
            DocumentSync.resolve(unknown,reply)
            assertEquals("review",unknown.getString("state"))
            assertFalse(unknown.has("remote"))
            assertFalse(DocumentSync.ready(unknown))
        }
    }
}
