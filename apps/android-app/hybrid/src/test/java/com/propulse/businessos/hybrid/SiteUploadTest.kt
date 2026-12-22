package com.propulse.businessos.hybrid

import android.app.Application
import org.json.JSONObject
import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.io.ByteArrayOutputStream

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class SiteUploadTest {
    private val one="11111111-1111-4111-8111-111111111111"
    private val two="22222222-2222-4222-8222-222222222222"
    private fun row(project:String,op:String="upload")=JSONObject()
        .put("kind","site").put("key",project).put("state","pending")
        .put("input",JSONObject().put("projectId",project).put("operation",op))
        .put("file",JSONObject().put("name","test.jpg").put("size",12))

    @Test fun ambiguousClaimsBlockOnlyDependentRowsAndRetainEvidence(){
        val entry=row(one)
        assertTrue(DocumentSync.ready(entry))
        val other=row(two)
        val queue=JSONArray().put(entry).put(row(one)).put(other)
        entry.put("state","sending").put("claim","request")
        assertSame(other,DocumentSync.next(queue))
        DocumentSync.resolve(entry,JSONObject().put("ok","true"))
        assertTrue(entry.has("file"))
        assertEquals("review",entry.getString("state"))
        assertSame(other,DocumentSync.next(queue))
        DocumentSync.resolve(other,JSONObject().put("ok",true))
        assertFalse(other.has("file"))
        assertEquals("done",other.getString("state"))
        assertNull(DocumentSync.next(queue))
        for(op in listOf("cash","advance","waiver","check_update","agreement","design_decide")){
            val action=row(one,op)
            action.remove("file")
            assertFalse(DocumentSync.ready(action))
        }
    }
    @Test fun multipartLengthAndBoundariesAreExactAndCancellationStopsReading(){
        val meta=JSONObject().put("size",EditorFiles.CHUNK+3)
            .put("name","a\r\nX-Test: injected.jpg").put("type","image/jpeg\r\nX-Test: injected")
        val data=JSONObject().put("kind","site").put("title","ఫోటో")
        val parts=listOf(ByteArray(EditorFiles.CHUNK){7},byteArrayOf(1,2,3))
        val upload=SiteUpload(meta){parts[it]}
        val output=ByteArrayOutputStream()
        upload.write(data,output){true}
        assertEquals(upload.length(data),output.size())
        val raw=output.toString("UTF-8")
        assertFalse(raw.contains("\r\nX-Test:"))
        assertTrue(raw.contains("application/octet-stream"))
        assertTrue(raw.contains(data.toString()))
        assertTrue(raw.endsWith("--"+upload.type.substringAfter("boundary=")+"--\r\n"))
        var count=0
        val cancelled=SiteUpload(meta){parts[count++]}
        assertTrue(runCatching { cancelled.write(data,ByteArrayOutputStream()){count==0} }.isFailure)
        assertEquals(1,count)
        assertTrue(runCatching { SiteUpload(meta){ByteArray(1)}.write(data,ByteArrayOutputStream()){true} }.isFailure)
    }
}
