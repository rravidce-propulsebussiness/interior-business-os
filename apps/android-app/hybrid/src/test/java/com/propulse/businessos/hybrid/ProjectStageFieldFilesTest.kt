package com.propulse.businessos.hybrid

import android.app.Application
import android.util.AtomicFile
import android.util.Base64
import java.io.ByteArrayOutputStream
import java.io.File
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class ProjectStageFieldFilesTest {
    private val f=FieldFixture
    @Test fun lostChunkAcknowledgementCanReplayOnlyTheExactCommittedOffsetAndOriginalBytes() {
        val imported=f.imported(complete=false);val photo=imported.manifest.getJSONObject("photo")
        val empty=ProjectStageFieldFiles.document(f.owner,f.menu,f.target(),f.upload,imported.manifest.getString("name"),photo,JSONObject())
        val before=empty.toString();val first=ProjectStageFieldFiles.append(empty,0,imported.bytes.copyOfRange(0,ProjectStageFieldFiles.CHUNK),null)
        assertEquals(before,empty.toString());assertEquals(ProjectStageFieldFiles.CHUNK,first.manifest.getInt("bytes"));assertFalse(first.manifest.getBoolean("complete"))
        val repeated=ProjectStageFieldFiles.append(first.manifest,0,imported.bytes.copyOfRange(0,ProjectStageFieldFiles.CHUNK),first.chunk)
        assertTrue(repeated.already);assertEquals(first.manifest.toString(),repeated.manifest.toString());assertEquals(first.chunk.toString(),repeated.chunk.toString())
        val changed=imported.bytes.copyOfRange(0,ProjectStageFieldFiles.CHUNK).also {it[0]=(it[0]+1).toByte()}
        assertThrows(Exception::class.java){ProjectStageFieldFiles.append(first.manifest,0,changed,first.chunk)}
        assertThrows(Exception::class.java){ProjectStageFieldFiles.append(first.manifest,0,imported.bytes.copyOfRange(0,ProjectStageFieldFiles.CHUNK),null)}
        val last=ProjectStageFieldFiles.append(repeated.manifest,1,imported.bytes.copyOfRange(ProjectStageFieldFiles.CHUNK,imported.bytes.size),null)
        assertEquals(imported.bytes.size,last.manifest.getInt("bytes"));assertFalse(last.manifest.getBoolean("complete"))
        val sealed=ProjectStageFieldFiles.seal(last.manifest){if(it==0)first.chunk else last.chunk};assertTrue(sealed.getBoolean("complete"))
        assertTrue(ProjectStageFieldFiles.append(sealed,1,imported.bytes.copyOfRange(ProjectStageFieldFiles.CHUNK,imported.bytes.size),last.chunk).already)
    }
    @Test fun corruptMissingNoncanonicalOrReplacedChunksCannotSealOrChangeTheSavedManifest() {
        val imported=f.imported(complete=false);val original=imported.manifest.toString()
        val changed=f.copy(imported.chunks.getValue(0)).put("data",Base64.encodeToString(ByteArray(ProjectStageFieldFiles.CHUNK),Base64.NO_WRAP))
        for(chunk in listOf(changed,f.copy(imported.chunks.getValue(0)).put("sha256","f".repeat(64)),f.copy(imported.chunks.getValue(0)).put("upload",f.request),
            f.copy(imported.chunks.getValue(0)).put("data",imported.chunks.getValue(0).getString("data")+"\n"),f.copy(imported.chunks.getValue(0)).put("part",0.0),JSONObject())) {
            assertThrows(Exception::class.java){ProjectStageFieldFiles.seal(imported.manifest){if(it==0)chunk else imported.chunks.getValue(it)}}
            assertEquals(original,imported.manifest.toString())
        }
        assertThrows(Exception::class.java){ProjectStageFieldFiles.seal(f.copy(imported.manifest).apply {getJSONObject("photo").put("sha256","c".repeat(64))}){imported.chunks.getValue(it)}}
        val first=ProjectStageFieldFiles.append(ProjectStageFieldFiles.document(f.owner,f.menu,f.target(),f.upload,imported.manifest.getString("name"),imported.manifest.getJSONObject("photo"),JSONObject()),0,imported.bytes.copyOfRange(0,ProjectStageFieldFiles.CHUNK),null)
        assertThrows(Exception::class.java){ProjectStageFieldFiles.seal(first.manifest){first.chunk}}
    }
    @Test fun allManifestIdentityFieldsAndOriginalUnicodeFilenameRemainBoundOnResume() {
        val imported=f.imported();val manifest=imported.manifest;val name=manifest.getString("name");val photo=manifest.getJSONObject("photo")
        assertEquals("Camera/原始😀.jpg",name);assertEquals("____.jpg",photo.getString("filename"))
        assertEquals(manifest.toString(),ProjectStageFieldFiles.document(f.owner,f.menu,f.target(),f.upload,name,photo,manifest).toString())
        for(target in listOf(f.target(4),f.target().copy(index=1),f.target(kind="activity"),f.target(kind="check"),f.target().copy(context=f.stage+":"+"c".repeat(32))))
            assertThrows(Exception::class.java){ProjectStageFieldFiles.document(f.owner,f.menu,target,f.upload,name,photo,manifest)}
        for(value in listOf(f.copy(photo).put("sha256","c".repeat(64)),f.copy(photo).put("mime","image/png"),f.copy(photo).put("byteSize",1)))
            assertThrows(Exception::class.java){ProjectStageFieldFiles.document(f.owner,f.menu,f.target(),f.upload,name,value,manifest)}
        assertThrows(Exception::class.java){ProjectStageFieldFiles.document(f.owner,"b".repeat(64),f.target(),f.upload,name,photo,manifest)}
        assertThrows(Exception::class.java){ProjectStageFieldFiles.document(f.owner,f.menu,f.target(),f.request,name,photo,manifest)}
        assertFalse(ProjectStageFieldFiles.bound(manifest,f.target(kind="activity"),imported.data.getJSONObject("slot")))
        assertThrows(Exception::class.java){ProjectStageFieldFiles.validate(f.copy(manifest).put("kind","activity"))}
        assertThrows(Exception::class.java){ProjectStageFieldFiles.document(f.owner,f.menu,f.target(),f.upload,"../Other😀.jpg",photo,manifest)}
        for(nameValue in listOf("x".repeat(1025),"invalid\uD800","invalid\u0000"))assertThrows(Exception::class.java){ProjectStageFieldFiles.document(f.owner,f.menu,f.target(),f.upload,nameValue,photo,JSONObject())}
    }
    @Test fun completeEightMegabyteImportHasFortyThreeBoundedPartsAndRejectsOtherOffsets() {
        val imported=f.imported(ProjectStageFieldSources.MAX_PHOTO_BYTES);assertEquals(43,imported.manifest.getJSONArray("parts").length())
        assertEquals(131072,ProjectStageFieldFiles.bytes(imported.manifest,42,imported.chunks.getValue(42)).size)
        assertThrows(Exception::class.java){ProjectStageFieldFiles.partKey("ignored",43)}
        assertThrows(Exception::class.java){ProjectStageFieldFiles.bytes(imported.manifest,-1,imported.chunks.getValue(0))}
        val output=ByteArrayOutputStream();repeat(43){output.write(ProjectStageFieldFiles.bytes(imported.manifest,it,imported.chunks.getValue(it)))}
        assertArrayEquals(imported.bytes,output.toByteArray());assertEquals(ProjectStageFieldFiles.digest(imported.bytes),imported.manifest.getJSONObject("photo").getString("sha256"))
    }
    @Test fun selectionSwitchDoesNotExposeTheOldAttachmentOrMutateItsIndependentArchiveBytes() {
        val imported=f.imported();val descriptor=ProjectStageFieldFiles.descriptor(imported.manifest);val original=imported.manifest.toString()
        val next=ProjectStageFieldDrafts.save(f.storage(),f.target(),imported.data,f.grant(),f.evidence(imported.data),f.token(imported.data),f.values(),descriptor)
        assertFalse(next.getJSONObject("slot").has("attachment"));assertTrue(ProjectStageFieldDrafts.view(f.storage(),next,f.grant(),f.evidence(next)).isNull("attachment"))
        assertEquals(original,imported.manifest.toString())
        val newer=f.grant(f.target(4));val archived=ProjectStageFieldDrafts.restart(f.storage(),requireNotNull(newer.target),imported.data,newer,f.evidence(imported.data,grant=newer),f.token(imported.data,grant=newer),f.request,newer.seed(),true)
        val item=ProjectStageFieldDrafts.historyItem(archived.data,archived.archiveId,archived.data.getJSONObject("archives").getJSONObject(archived.archiveId),requireNotNull(archived.archive),descriptor)
        assertEquals(descriptor.toString(),item.getJSONObject("attachment").toString());assertTrue(ProjectStageFieldFiles.bound(imported.manifest,f.target(),ProjectStageFieldDrafts.archived(archived.data,archived.archiveId,archived.data.getJSONObject("archives").getJSONObject(archived.archiveId),archived.archive)))
    }
    @Test fun fileBindingRawLocatorAndChunkCheckpointsCommitAtomicallyAndFailOnIdentityRotation() {
        val app=RuntimeEnvironment.getApplication();val path=File(app.noBackupFilesDir,"field-files-${UUID.randomUUID()}.sqlite")
        fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"field-files-${LocalWork.digest(key)}"))
        WorkspaceDb(app,path).use {db->
            fun snap(key:String)=db.editorSnapshot(key,legacy(key)){_,bytes->bytes}
            val imported=f.imported();val source=f.storage();val queue=f.queueKey;val photoKey=ProjectStageFieldFiles.key(f.owner,f.menu,f.target(),f.upload)
            val empty=ProjectStageFieldFiles.document(f.owner,f.menu,f.target(),f.upload,imported.manifest.getString("name"),imported.manifest.getJSONObject("photo"),JSONObject())
            val initial=ProjectStageFieldDrafts.beginAttachment(source,f.target(),f.empty(),f.grant(),f.evidence(f.empty()),f.token(f.empty()),f.values("complete",empty.getJSONObject("photo")),empty)
            val unrelated="$queue:unrelated";db.saveJson(unrelated,legacy(unrelated),JSONObject().put("raw","Other unfinished job")){_,bytes->bytes};val other=snap(unrelated).stamp
            fun commit(writes:LinkedHashMap<String,JSONObject>,extra:Map<String,String> = emptyMap()) {
                val before=writes.keys.associateWith {snap(it).stamp}+extra
                for(fail in writes.keys) {
                    assertThrows(IllegalStateException::class.java){db.editorTransaction(before,writes,::legacy,{true}){key,bytes->if(key==fail)error("Disk full") else bytes}}
                    assertEquals(before,before.keys.associateWith {snap(it).stamp});assertEquals(other,snap(unrelated).stamp)
                }
                var checks=0;assertThrows(IllegalStateException::class.java){db.editorTransaction(before,writes,::legacy,{++checks==1}){_,bytes->bytes}}
                assertEquals(before,before.keys.associateWith {snap(it).stamp});assertTrue(db.editorTransaction(before,writes,::legacy,{true}){_,bytes->bytes})
            }
            commit(linkedMapOf(source to initial,queue to ProjectStageFieldDrafts.retain(JSONObject(),f.project,f.stage,"work",0),photoKey to empty))
            val first=ProjectStageFieldFiles.append(snap(photoKey).value,0,imported.bytes.copyOfRange(0,ProjectStageFieldFiles.CHUNK),null);val firstKey=ProjectStageFieldFiles.partKey(photoKey,0)
            commit(linkedMapOf(firstKey to first.chunk,photoKey to first.manifest),mapOf(source to snap(source).stamp,queue to snap(queue).stamp))
            val stale=mapOf(source to snap(source).stamp,queue to snap(queue).stamp,photoKey to snap(photoKey).stamp)
            val note=ProjectStageFieldDrafts.save(source,f.target(),snap(source).value,f.grant(),f.evidence(snap(source).value,snap(queue).value),f.token(snap(source).value,snap(queue).value),f.values("complete",empty.getJSONObject("photo")).put("note","New visible observation"),ProjectStageFieldFiles.descriptor(first.manifest))
            commit(linkedMapOf(source to note));val last=ProjectStageFieldFiles.append(first.manifest,1,imported.bytes.copyOfRange(ProjectStageFieldFiles.CHUNK,imported.bytes.size),null);val lastKey=ProjectStageFieldFiles.partKey(photoKey,1)
            assertFalse(db.editorTransaction(stale+mapOf(lastKey to snap(lastKey).stamp),mapOf(photoKey to last.manifest,lastKey to last.chunk),::legacy,{true}){_,bytes->bytes})
            assertEquals(ProjectStageFieldFiles.CHUNK,snap(photoKey).value.getInt("bytes"));assertEquals(0,snap(lastKey).value.length())
            commit(linkedMapOf(lastKey to last.chunk,photoKey to last.manifest),mapOf(source to snap(source).stamp,queue to snap(queue).stamp))
            val sealed=ProjectStageFieldFiles.seal(snap(photoKey).value){snap(ProjectStageFieldFiles.partKey(photoKey,it)).value}
            commit(linkedMapOf(photoKey to sealed),mapOf(source to snap(source).stamp,queue to snap(queue).stamp,firstKey to snap(firstKey).stamp,lastKey to snap(lastKey).stamp))
            val current=snap(source).value;val queued=ProjectStageFieldDrafts.submit(source,f.target(),current,f.grant(),f.token(current,snap(queue).value),f.operation,snap(queue).value,ProjectStageFieldFiles.descriptor(sealed))
            commit(linkedMapOf(source to queued.data,queue to queued.queue),mapOf(photoKey to snap(photoKey).stamp,firstKey to snap(firstKey).stamp,lastKey to snap(lastKey).stamp))
            assertEquals("New visible observation",snap(source).value.getJSONObject("slot").getJSONObject("values").getString("note"));assertEquals(other,snap(unrelated).stamp)
            assertArrayEquals(imported.bytes.copyOfRange(0,ProjectStageFieldFiles.CHUNK),ProjectStageFieldFiles.bytes(snap(photoKey).value,0,snap(firstKey).value))
        }
    }
}
