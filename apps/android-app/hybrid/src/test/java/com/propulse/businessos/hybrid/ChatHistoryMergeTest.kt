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
class ChatHistoryMergeTest {
    private val scope="user:tenant"
    private fun contact(i:Int,name:String="old")=JSONObject().put("wa_id","9198765432$i").put("name",name)
    private fun page(n:Int,rows:List<JSONObject>)=JSONObject().put("page",n).put("rows",JSONArray(rows))
    private fun message(i:Int,status:String)=JSONObject().put("id","m$i").put("status",status)
        .put("occurred_at","2026-12-01T10:00:0${i}Z")

    @Test fun freshInboxWinsAndLaterPagesStayAvailableDuringRefresh(){
        val saved=page(2,(10..39).map { contact(it) })
        val replacement=contact(35,"Updated").put("unread",true).put("opted_out",true)
        val head=page(1,listOf(replacement)+(10..33).map { contact(it) })
        val merged=ChatHistory.combine(saved,scope,"",head)
        val rows=merged.getJSONArray("rows")
        assertEquals(30,rows.length())
        assertEquals("Updated",rows.getJSONObject(0).getString("name"))
        assertTrue(rows.getJSONObject(0).getBoolean("unread"))
        assertTrue(rows.getJSONObject(0).getBoolean("opted_out"))
        assertTrue(merged.getBoolean("more"))
        val tail=page(2,listOf(contact(39,"Later"),contact(34),contact(36),contact(37),contact(38)))
        val finalPage=ChatHistory.combine(merged,scope,"",tail)
        assertEquals(30,finalPage.getJSONArray("rows").length())
        assertEquals("Later",finalPage.getJSONArray("rows").getJSONObject(25).getString("name"))
        assertFalse(finalPage.getBoolean("more"))
    }

    @Test fun openingFromNotificationRetainsFullMetadataAndPage(){
        val prior=page(3,listOf(contact(10,"Verified").put("unread",true))).put("more",true)
        ChatHistory.withContact(prior,scope,contact(10,"partial"))
        ChatHistory.withContact(prior,scope,contact(11))
        assertEquals(3,prior.getInt("page"))
        assertTrue(prior.getBoolean("more"))
        assertEquals(2,prior.getJSONArray("rows").length())
        assertTrue(prior.getJSONArray("rows").getJSONObject(0).getBoolean("unread"))
    }

    @Test fun delayedBackfillCannotSkipANewerGapOrRegressReadState(){
        val prior=page(1,listOf(message(3,"read"))).put("older","m3")
        val recent=page(1,listOf(message(6,"sent"))).put("older","m6")
        val refreshed=ChatHistory.combine(prior,scope,"919876543210",recent)
        val late=page(1,listOf(message(2,"sent"))).put("older","m2")
        assertSame(refreshed,ChatHistory.combine(refreshed,scope,"919876543210",late,"m3"))
        assertEquals("m6",refreshed.getString("older"))
        val backfill=page(1,listOf(message(3,"sent"),message(4,"sent"),message(5,"sent"))).put("older","m3")
        val joined=ChatHistory.combine(refreshed,scope,"919876543210",backfill,"m6")
        assertEquals("m3",joined.getString("older"))
        assertEquals(4,joined.getJSONArray("rows").length())
        assertEquals("read",joined.getJSONArray("rows").getJSONObject(0).getString("status"))
    }
}
