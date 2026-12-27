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
class DomainFeedCursorTest {
    private val scope="11111111-1111-4111-8111-111111111111:dddddddd-dddd-4ddd-8ddd-dddddddddddd"
    private val gen="33333333-3333-4333-8333-333333333333"
    private val otherGen="44444444-4444-4444-8444-444444444444"
    private val r1="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
    private val r2="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"

    private fun page(
        domain:String="lead",
        complete:Boolean=true,
        generation:Any=gen,
        head:String="10",
        hasMore:Boolean=false,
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

    @Test fun queryIsBoundedAndCarriesGenerationWhenPresent() {
        assertEquals("/api/mobile/changes?domain=lead&after=0&limit=500",DomainFeedCursor.query(DomainFeedCursor.Cursor("lead"),999))
        assertEquals("/api/mobile/changes?domain=customer&after=12&limit=50&generation=$gen",
            DomainFeedCursor.query(DomainFeedCursor.Cursor("customer","12",gen),50))
        assertThrows(IllegalArgumentException::class.java){DomainFeedCursor.query(DomainFeedCursor.Cursor("unknown"))}
    }

    @Test fun deduplicatesUpdatesAndAdvancesStrictlyOnPaginatedResponses() {
        val deltas=JSONArray()
            .put(JSONObject().put("recordId",r1).put("revision","2").put("action","upsert"))
            .put(JSONObject().put("recordId",r1).put("revision","4").put("action","delete"))
            .put(JSONObject().put("recordId",r2).put("revision","6").put("action","upsert"))
        val step=DomainFeedCursor.apply(DomainFeedCursor.Cursor("quotation"),page(domain="quotation",hasMore=true,changes=deltas),scope)
        assertFalse(step.resync)
        assertEquals("6",step.cursor.afterRevision)
        assertEquals(gen,step.cursor.generation)
        assertEquals(listOf(r2),step.upserts)
        assertEquals(listOf(r1),step.deletes)
        assertTrue(step.hasMore)

        val reset=DomainFeedCursor.apply(step.cursor,page(domain="quotation",generation=otherGen,head="1"),scope)
        assertTrue(reset.resync)
        assertEquals("0",reset.cursor.afterRevision)
        assertNull(reset.cursor.generation)
    }

    @Test fun rejectsMismatchedScopeNonMonotonicRevisionsAndEmptyHasMore() {
        assertThrows(IllegalArgumentException::class.java){
            DomainFeedCursor.apply(DomainFeedCursor.Cursor("lead"),page(mobileScope="x".repeat(73)),scope)
        }
        val duplicate=JSONArray()
            .put(JSONObject().put("recordId",r1).put("revision","5").put("action","upsert"))
            .put(JSONObject().put("recordId",r2).put("revision","5").put("action","delete"))
        assertThrows(IllegalArgumentException::class.java){
            DomainFeedCursor.apply(DomainFeedCursor.Cursor("lead"),page(changes=duplicate),scope)
        }
        assertThrows(IllegalArgumentException::class.java){
            DomainFeedCursor.apply(DomainFeedCursor.Cursor("lead"),page(hasMore=true),scope)
        }
    }
}
