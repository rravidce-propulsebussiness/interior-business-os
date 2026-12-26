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
    @Test fun multipartFilenameMatchesSharedJavascriptUtf16ReplacementExactly() {
        assertEquals("before__after.jpg",SiteUpload.sanitizeFilename("dir\\before\uD83D\uDE00after.jpg"))
        assertEquals("__.png",SiteUpload.sanitizeFilename("other/保留.png"))
        assertEquals("attachment",SiteUpload.sanitizeFilename("dir/   "))
        assertEquals("a".repeat(146)+".jpg",SiteUpload.sanitizeFilename("../"+"a".repeat(200)+".jpg"))
        assertEquals("final.jpg",SiteUpload.sanitizeFilename("mixed\\path/last\\final.jpg"))
    }
    @Test fun nativeMultipartRechecksSourcePermissionAndSessionAfterEachLocalChunkRead() {
        val meta=JSONObject().put("size",3).put("name","guarded.jpg").put("type","image/jpeg")
        val data=JSONObject().put("kind","site").put("title","Retained photograph")
        for(revoked in listOf("permission","session")) {
            var source=true;var session=true;var reads=0;var guardChecks=0
            val upload=SiteUpload(meta){reads++;if(revoked=="permission")source=false else session=false;byteArrayOf(1,2,3)}
            val output=ByteArrayOutputStream()
            assertThrows(Exception::class.java) {
                NativeCallApi.writeUpload(upload,data,output,{session}) {guardChecks++;if(!source)throw NativeCallApi.Failure(409,"QC grant changed")}
            }
            assertEquals(1,reads);assertEquals(3,guardChecks)
            assertTrue(output.toString("UTF-8").endsWith("Content-Type: image/jpeg\r\n\r\n"))
            assertFalse(output.toByteArray().takeLast(3).toByteArray().contentEquals(byteArrayOf(1,2,3)))
        }
        var reads=0
        assertThrows(NativeCallApi.Failure::class.java) {
            NativeCallApi.writeUpload(SiteUpload(meta){reads++;byteArrayOf(1,2,3)},data,ByteArrayOutputStream(),{true}) {throw NativeCallApi.Failure(409,"Source removed")}
        }
        assertEquals(0,reads)
    }
    @Test fun dedicatedQcMultipartRequiresExactUploadDescriptorAndNeverAcceptsAReceiptOrExistingPhoto() {
        val target=JSONObject().put("stageId",one).put("stageTitle","Concrete foundation").put("index",0).put("title","Check reinforcement")
            .put("fieldCheckId",two).put("fieldStatus","passed").put("fieldActor",JSONObject.NULL).put("context",one+":"+"a".repeat(32)).put("version",1).put("status","in_progress")
        val photo=JSONObject().put("kind","upload").put("filename","proof__.jpg").put("mime","image/jpeg").put("byteSize",3).put("sha256","b".repeat(64))
        val input=JSONObject().put("operation","stage_qc").put("projectId",two).put("target",target)
            .put("values",JSONObject().put("decision","passed").put("notes","Checked on site").put("onsite",true).put("photo",photo))
        val data=JSONObject().put("kind","project-stage-qc").put("input",input);var reads=0
        val upload=SiteUpload(JSONObject().put("name","proof\uD83D\uDE00.jpg").put("type","image/jpeg").put("size",3)){reads++;byteArrayOf(1,2,3)}
        val output=ByteArrayOutputStream();upload.write(data,output){true};assertEquals(1,reads);assertEquals(upload.length(data),output.size())
        assertTrue(output.toString("UTF-8").contains("filename=\"proof__.jpg\""))
        for(field in listOf("filename","mime","byteSize")) {
            val changed=JSONObject(data.toString());changed.getJSONObject("input").getJSONObject("values").getJSONObject("photo").put(field,if(field=="byteSize")4 else "mismatch")
            assertThrows(Exception::class.java) {upload.write(changed,ByteArrayOutputStream()){true}}
        }
        assertThrows(Exception::class.java) {upload.write(JSONObject(data.toString()).put("kind","project-stage-qc-receipt"),ByteArrayOutputStream()){true}}
        assertEquals(1,reads)
    }

    @Test fun damagedEvidenceCannotFinishTheMultipartRequest(){
        val bytes=byteArrayOf(1,2,3)
        val hash=LocalWork.digest(bytes)
        val meta=JSONObject().put("size",3).put("name","site.jpg").put("sha256",hash)
        val data=JSONObject().put("kind","site")
        val upload=SiteUpload(meta){bytes}
        EditorFiles.verify(3,hash){bytes}
        upload.write(data,ByteArrayOutputStream()){true}
        bytes[1]=9
        assertThrows(IllegalArgumentException::class.java){EditorFiles.verify(3,hash){bytes}}
        assertThrows(IllegalArgumentException::class.java){EditorFiles.verify(3,hash){ByteArray(2)}}
        val output=ByteArrayOutputStream()
        assertThrows(IllegalArgumentException::class.java){upload.write(data,output){true}}
        assertTrue(output.size()<upload.length(data))
    }

    @Test fun exactCuringAndMaterialReceiptsOnly(){
        val command=row(one,"curing")
        val result=JSONObject().put("operation","curing").put("projectId",one).put("submissionId",one).put("id",two).put("ok",true)
        assertTrue(DocumentSync.siteAcknowledged(command,result))
        DocumentSync.resolve(command,result.put("submissionId",two))
        assertEquals("review",command.getString("state"))
        assertTrue(command.has("file"))
        val material=row(one,"materials")
        material.remove("file")
        material.getJSONObject("input").put("target",JSONObject().put("stageId",two).put("index",0))
            .put("values",JSONObject().put("items","[{},{}]"))
        result.put("submissionId",one).put("operation","materials").put("stageId",two).put("index",0)
        val ids=JSONArray().put(one)
        result.put("materialIds",ids)
        assertFalse(DocumentSync.siteAcknowledged(material,result))
        ids.put(one)
        assertFalse(DocumentSync.siteAcknowledged(material,result))
        ids.put(1,two)
        assertTrue(DocumentSync.siteAcknowledged(material,result))
        assertFalse(DocumentSync.siteAcknowledged(material,result.put("index",1)))
    }
}
