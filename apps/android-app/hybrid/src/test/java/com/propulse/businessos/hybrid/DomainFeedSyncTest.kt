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
@Config(sdk=[34],application=Application::class)
class DomainFeedSyncTest {
    private val scope="11111111-1111-4111-8111-111111111111:dddddddd-dddd-4ddd-8ddd-dddddddddddd"
    private val otherScope="99999999-9999-4999-8999-999999999999:dddddddd-dddd-4ddd-8ddd-dddddddddddd"
    private val gen="33333333-3333-4333-8333-333333333333"
    private val rotatedGen="44444444-4444-4444-8444-444444444444"
    private val r1="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
    private val r2="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"

    private fun page(
        domain:String,
        generation:String=gen,
        head:String="5",
        hasMore:Boolean=false,
        complete:Boolean=true,
        changes:JSONArray=JSONArray(),
        mobileScope:String=scope
    )=JSONObject()
        .put("mobileScope",mobileScope)
        .put("complete",complete)
        .put("domain",domain)
        .put("generation",generation)
        .put("headRevision",head)
        .put("floorRevision","0")
        .put("hasMore",hasMore)
        .put("changes",changes)

    @Test fun mergesUpsertAndDeleteDeltasAcrossPages() {
        val d1=JSONArray().put(JSONObject().put("recordId",r1).put("revision","2").put("action","upsert"))
        val first=DomainFeedSync.applyPage(JSONObject(),"lead",page("lead",head="4",hasMore=true,changes=d1),scope)
        assertFalse(first.resync)
        assertTrue(first.hasMore)
        assertEquals("2",first.state.getString("afterRevision"))
        assertEquals(1,first.state.getJSONArray("upserts").length())

        val d2=JSONArray()
            .put(JSONObject().put("recordId",r1).put("revision","3").put("action","delete"))
            .put(JSONObject().put("recordId",r2).put("revision","4").put("action","upsert"))
        val second=DomainFeedSync.applyPage(first.state,"lead",page("lead",head="4",hasMore=false,changes=d2),scope)
        assertFalse(second.resync)
        assertFalse(second.hasMore)
        assertEquals("4",second.state.getString("afterRevision"))
        assertEquals(r2,second.state.getJSONArray("upserts").getString(0))
        assertEquals(r1,second.state.getJSONArray("deletes").getString(0))
    }

    @Test fun rotationForcesCleanResyncAndClearsPendingIds() {
        val d1=JSONArray().put(JSONObject().put("recordId",r1).put("revision","1").put("action","upsert"))
        val seeded=DomainFeedSync.applyPage(JSONObject(),"invoice",page("invoice",head="1",changes=d1),scope).state
        val rotated=DomainFeedSync.applyPage(seeded,"invoice",page("invoice",generation=rotatedGen,head="1"),scope)
        assertTrue(rotated.resync)
        assertTrue(rotated.state.getBoolean("resyncRequired"))
        assertEquals("0",rotated.state.getString("afterRevision"))
        assertTrue(rotated.state.isNull("generation"))
        assertEquals(0,rotated.state.getJSONArray("upserts").length())
    }

    @Test fun rejectsMismatchedOwnerAndTracksBoundedBackoff() {
        assertThrows(IllegalArgumentException::class.java){
            DomainFeedSync.applyPage(JSONObject(),"payment",page("payment",mobileScope=otherScope),scope)
        }
        val failed=DomainFeedSync.recordFailure(JSONObject(),"payment",1_000L)
        assertEquals(1,failed.getInt("attempts"))
        assertEquals(3_000L,failed.getLong("nextRetryAt"))
        assertEquals(1_000L,DomainFeedSync.backoffMs(0))
        assertEquals(300_000L,DomainFeedSync.backoffMs(20))
    }

    @Test fun moduleTokenAndAcknowledgePreserveConcurrentUpdatesAndCursors() {
        val d1=JSONArray().put(JSONObject().put("recordId",r1).put("revision","2").put("action","upsert"))
        val customerState=DomainFeedSync.applyPage(JSONObject(),"customer",page("customer",head="2",changes=d1),scope).state
        val root=JSONObject().put("owner",scope).put("domains",JSONObject().put("customer",customerState))

        assertNull(DomainFeedSync.pendingTokenForModule(root,"leads"))
        val token=DomainFeedSync.pendingTokenForModule(root,"projects")
        assertNotNull(token)
        assertEquals(listOf(r1),DomainFeedSync.pendingUpsertIds(root,"customer"))

        // Concurrent newer delta changes the token; stale ack must not drop it.
        val d2=JSONArray().put(JSONObject().put("recordId",r2).put("revision","3").put("action","delete"))
        val newerProject=DomainFeedSync.applyPage(JSONObject(),"project",page("project",head="3",changes=d2),scope).state
        val concurrentRoot=JSONObject(root.toString()).apply {
            getJSONObject("domains").put("project",newerProject)
        }
        assertNull(DomainFeedSync.acknowledgeModule(concurrentRoot,"projects",token!!))

        val freshToken=DomainFeedSync.pendingTokenForModule(concurrentRoot,"projects")!!
        val acked=DomainFeedSync.acknowledgeModule(concurrentRoot,"projects",freshToken)!!
        assertNull(DomainFeedSync.pendingTokenForModule(acked,"projects"))
        // Cursor revisions and generations survive acknowledgement.
        assertEquals("2",acked.getJSONObject("domains").getJSONObject("customer").getString("afterRevision"))
        assertEquals("3",acked.getJSONObject("domains").getJSONObject("project").getString("afterRevision"))
        assertEquals(gen,acked.getJSONObject("domains").getJSONObject("project").getString("generation"))
    }
}
