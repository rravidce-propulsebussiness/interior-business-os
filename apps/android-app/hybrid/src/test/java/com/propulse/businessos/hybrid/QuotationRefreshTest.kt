package com.propulse.businessos.hybrid

import android.app.Application
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class QuotationRefreshTest {
    private val id="11111111-1111-4111-8111-111111111111"
    private val other="22222222-2222-4222-8222-222222222222"
    private val old="33333333-3333-4333-8333-333333333333"
    private val newer="44444444-4444-4444-8444-444444444444"

    @Test fun acknowledgedEditRequestsDirectoryAndOnlyItsExactRevision() {
        val start=JSONObject()
        val marked=QuotationRefresh.record(start,id,old)
        assertEquals(0,start.length())
        assertEquals(old,QuotationRefresh.token(marked,"quotations"))
        assertEquals(old,QuotationRefresh.token(marked,QuotationWorkspaces.PREFIX+id))
        assertNull(QuotationRefresh.token(marked,QuotationWorkspaces.PREFIX+other))
        assertNull(QuotationRefresh.token(marked,"projects"))
        assertEquals(listOf(id),QuotationRefresh.revisions(marked))
        assertFalse(marked.has("verified"));assertFalse(marked.has("leaseMs"))
    }

    @Test fun completingAnOlderReadCannotConsumeANewerAcknowledgement() {
        val first=QuotationRefresh.record(JSONObject(),id,old)
        val latest=QuotationRefresh.record(first,id,newer)
        val directory=QuotationRefresh.complete(latest,"quotations",old)
        val detail=QuotationRefresh.complete(directory,QuotationWorkspaces.PREFIX+id,old)
        assertEquals(newer,QuotationRefresh.token(detail,"quotations"))
        assertEquals(newer,QuotationRefresh.token(detail,QuotationWorkspaces.PREFIX+id))
        val done=QuotationRefresh.complete(detail,QuotationWorkspaces.PREFIX+id,newer)
        assertNull(QuotationRefresh.token(done,QuotationWorkspaces.PREFIX+id))
        assertEquals(newer,QuotationRefresh.token(done,"quotations"))
    }

    @Test fun refreshingOneRecordPreservesOtherDirtyRecords() {
        val first=QuotationRefresh.record(JSONObject(),id,old)
        val second=QuotationRefresh.record(first,other,newer)
        val after=QuotationRefresh.complete(second,QuotationWorkspaces.PREFIX+id,old)
        assertEquals(listOf(other),QuotationRefresh.revisions(after))
        assertEquals(newer,QuotationRefresh.token(after,"quotations"))
        assertEquals(newer,QuotationRefresh.token(after,QuotationWorkspaces.PREFIX+other))
    }

    @Test fun malformedStoredHintsCannotBecomeModuleNames() {
        assertThrows(IllegalArgumentException::class.java) {QuotationRefresh.record(JSONObject(),"../module",old)}
        assertThrows(IllegalArgumentException::class.java) {QuotationRefresh.record(JSONObject(),id,"bad-token")}
        assertThrows(IllegalArgumentException::class.java) {QuotationRefresh.revisions(JSONObject().put("projects",old))}
        assertThrows(IllegalArgumentException::class.java) {QuotationRefresh.revisions(JSONObject().put(id,"not-a-token"))}
    }
}
