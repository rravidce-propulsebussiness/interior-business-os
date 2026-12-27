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
class EditorFilesTest {
    private fun row(id:String)=JSONObject().put("key",id).put("state","pending")
        .put("file",JSONObject().put("key",id))
    private fun index(vararg ids:String)=JSONObject().also { data -> ids.forEach {
        data.put(it,JSONObject().put("size",EditorFiles.CHUNK+1).put("time",1))
    } }

    @Test fun interruptedStagingAndExpiredPendingEvidenceAreNeverPrunedByAge() {
        val index=index("interrupted","expired","accepted")
        val old=JSONArray().put(row("expired")).put(row("accepted"))
        val next=JSONArray().put(row("expired"))
        val removed=mutableListOf<String>()
        assertTrue(EditorFiles.collect(index,old,next) {id,count->
            assertEquals(2,count)
            removed.add(id)
        })
        assertEquals(listOf("accepted"),removed)
        assertTrue(index.has("interrupted"))
        assertTrue(index.has("expired"))
        assertFalse(index.has("accepted"))
        assertFalse(EditorFiles.collect(index,next,next) {_,_->error("No remaining file has been released")})
    }

    @Test fun explicitDiscardReleasesOnlyTheLastReferenceAndFailuresRetainIndex() {
        val index=index("shared")
        val old=JSONArray().put(row("shared"))
        val replacement=JSONArray().put(row("shared").put("key","another-operation"))
        assertFalse(EditorFiles.collect(index,old,replacement) {_,_->error("Still referenced")})
        assertThrows(IllegalStateException::class.java) {
            EditorFiles.collect(index,old,JSONArray()) {_,_->error("Storage interrupted")}
        }
        assertTrue(index.has("shared"))
        assertTrue(EditorFiles.collect(index,old,JSONArray()) {_,_->})
        assertEquals(0,index.length())
    }
}
