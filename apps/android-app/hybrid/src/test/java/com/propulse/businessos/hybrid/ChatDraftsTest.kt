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
@Config(sdk=[34], application=Application::class)
class ChatDraftsTest {
    private val user="11111111-1111-4111-8111-111111111111"
    private val company="22222222-2222-4222-8222-222222222222"
    private val line="33333333-3333-4333-8333-333333333333"
    private val owner="$user:$company"
    private val scope=JSONArray().put(company).put(user).toString()+line
    private val number="919876543210"

    private class Memory {
        val bytes=mutableMapOf<String,String>()
        var permitted=true
        var failWrite=false
        var afterRead:(()->Unit)?=null
        fun read(key:String)=JSONObject(bytes[key] ?: "{}").also { afterRead?.invoke() }
        fun write(key:String,value:JSONObject) {
            check(!failWrite)
            bytes[key]=value.toString()
        }
    }
    private fun request(action:String="composer_read")=JSONObject().put("action",action).put("scope",scope)
    private fun write(version:Long=0,text:String="Keep this draft")=request("composer_save")
        .put("operation",UUID.randomUUID().toString()).put("version",version)
        .put("number",number).put("draft",JSONObject().put("text",text))
    private fun run(memory:Memory,request:JSONObject,identity:String=owner)=ChatDrafts.exchange(
        identity,request,{ it==line && memory.permitted },memory::read,memory::write)

    @Test fun textReplyAndSelectedChatSurviveAReaderRestart() {
        val disk=Memory()
        val quote=JSONObject().put("id",UUID.randomUUID().toString())
            .put("type","text").put("body","Confirm the floor plan").put("direction","inbound")
        val input=write().put("selected",number)
        input.getJSONObject("draft").put("quote",quote)
        assertEquals(1,run(disk,input).getInt("version"))
        val restarted=Memory().also { it.bytes.putAll(disk.bytes) }
        val state=run(restarted,request()).getJSONObject("state")
        assertEquals(number,state.getString("selected"))
        val restored=state.getJSONArray("rows").getJSONObject(0)
        assertEquals("Keep this draft",restored.getString("text"))
        val restoredQuote=restored.getJSONObject("quote")
        // Validation rebuilds the allowlisted fields; JSON object key order is
        // not part of the saved quote. Check every value and reject extra keys.
        assertEquals(quote.length(),restoredQuote.length())
        for(field in listOf("id","type","body","direction"))
            assertEquals(field,quote.getString(field),restoredQuote.getString(field))
        assertEquals(1,disk.bytes.size)
        assertTrue(disk.bytes.keys.single().startsWith("editor:whatsapp:$owner:$line"))
    }

    @Test fun otherIdentitiesAndRevokedLinesCannotReadOrOverwriteDrafts() {
        val disk=Memory()
        run(disk,write())
        val original=disk.bytes.toMap()
        assertThrows(IllegalArgumentException::class.java) { run(disk,request(),"$company:$user") }
        disk.permitted=false
        assertThrows(IllegalArgumentException::class.java) { run(disk,request()) }
        assertThrows(IllegalArgumentException::class.java) { run(disk,write(1,"Changed")) }
        assertEquals(original,disk.bytes)
        disk.permitted=true
        assertEquals("Keep this draft",run(disk,request()).getJSONObject("state").getJSONArray("rows").getJSONObject(0).getString("text"))
    }

    @Test fun revocationDuringReadDoesNotReturnSavedContent() {
        val disk=Memory()
        run(disk,write())
        val original=disk.bytes.toMap()
        disk.afterRead={ disk.permitted=false }
        assertThrows(IllegalArgumentException::class.java) { run(disk,request()) }
        assertEquals(original,disk.bytes)
    }

    @Test fun lostAcknowledgementCanReplayOnlyTheSameOperation() {
        val disk=Memory()
        val first=write().put("id","first-delivery")
        run(disk,first)
        assertEquals(1,run(disk,JSONObject(first.toString()).put("id","second-delivery")).getInt("version"))
        val changed=JSONObject(first.toString())
        changed.getJSONObject("draft").put("text","A different message")
        assertThrows(IllegalArgumentException::class.java) { run(disk,changed) }
    }

    @Test fun staleReadersCannotResurrectASubmittedOrDeletedDraft() {
        val disk=Memory()
        run(disk,write())
        run(disk,write(1,""))
        assertEquals(0,run(disk,request()).getJSONObject("state").getJSONArray("rows").length())
        assertThrows(IllegalArgumentException::class.java) { run(disk,write(1,"Obsolete draft")) }
        assertThrows(IllegalArgumentException::class.java) { run(disk,write(0,"Old initial page")) }
    }

    @Test fun failedWriteLeavesPreviousDraftAndVersionIntact() {
        val disk=Memory()
        run(disk,write())
        val original=disk.bytes.toMap()
        disk.failWrite=true
        assertThrows(IllegalStateException::class.java) { run(disk,write(1,"New draft")) }
        assertEquals(original,disk.bytes)
    }

    @Test fun fileReferencesArePreservedWithoutClaimingTheirBytesWereSaved() {
        val disk=Memory()
        val input=write(text="")
        input.getJSONObject("draft").put("attachment",JSONObject().put("name","floor-plan.pdf")
            .put("type","application/pdf").put("size",2048))
        run(disk,input)
        val row=run(disk,request()).getJSONObject("state").getJSONArray("rows").getJSONObject(0)
        assertEquals("floor-plan.pdf",row.getJSONObject("attachment").getString("name"))
        assertFalse(row.has("state"))
        assertFalse(row.has("pending"))
    }

    @Test fun invalidRecipientAndOversizedDraftCannotChangeTheSavedCopy() {
        val disk=Memory()
        for(input in listOf(write(text="x".repeat(4097)),write().put("number","other"),write().put("selected","../other")))
            assertThrows(IllegalArgumentException::class.java) { run(disk,input) }
        assertTrue(disk.bytes.isEmpty())
    }

    @Test fun interruptedSubmissionKeepsItsReviewMarkerWithoutQueuingASend() {
        val disk=Memory()
        val operation=UUID.randomUUID().toString()
        val input=write()
        input.getJSONObject("draft").put("submission",operation)
        run(disk,input)
        val row=run(disk,request()).getJSONObject("state").getJSONArray("rows").getJSONObject(0)
        assertEquals(operation,row.getString("submission"))
        assertFalse(row.has("state"))
        assertEquals(1,disk.bytes.size)
    }
}
