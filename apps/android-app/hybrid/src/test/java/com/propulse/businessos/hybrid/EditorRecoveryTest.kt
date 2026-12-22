package com.propulse.businessos.hybrid

import android.app.Application
import android.util.AtomicFile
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
class EditorRecoveryTest {
    private val owner="11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222"
    private val old="a".repeat(64)
    private val now="b".repeat(64)
    private val id="33333333-3333-4333-8333-333333333333"
    private val fileId="44444444-4444-4444-8444-444444444444"
    private fun row(state:String="pending")=JSONObject().put("key",id).put("kind","boq").put("state",state)
        .put("label","Synthetic saved work").put("input",JSONObject().put("projectId",fileId).put("title","Original work"))
    private fun store(vararg rows:JSONObject)=JSONObject().put("version",4).put("rows",JSONArray(rows.toList()))

    @Test fun restoredWorkIsHeldAndAmbiguousSendingCannotBecomeAnAutomaticClaim() {
        val original=row().put("claim","unconfirmed-delivery").put("state","sending")
        val hidden=row("draft").put("key",fileId).put("kind","finance")
        val source=store(original,hidden)
        val bytes=source.toString()
        val (from,to,entry)=EditorRecovery.plan(owner,old,now,source,store(),original)
        assertEquals(bytes,source.toString())
        assertEquals(fileId,from.getJSONArray("rows").getJSONObject(0).getString("key"))
        val restored=to.getJSONArray("rows").getJSONObject(0)
        assertEquals("review",restored.getString("state"))
        assertTrue(entry.getBoolean("ambiguous"))
        assertEquals("unconfirmed-delivery",restored.getString("claim"))
        assertFalse(DocumentSync.ready(restored))
        restored.put("state","pending")
        assertFalse(DocumentSync.ready(restored))
    }

    @Test fun duplicateKeysDeduplicateOnlyIdenticalUnclaimedIntentsAndNeverOverwriteConflicts() {
        val source=store(row())
        val (_,duplicate,entry)=EditorRecovery.plan(owner,old,now,source,store(row()),row())
        assertTrue(entry.getBoolean("duplicate"))
        assertEquals(1,duplicate.getJSONArray("rows").length())
        assertEquals("review",duplicate.getJSONArray("rows").getJSONObject(0).getString("state"))
        assertFalse(DocumentSync.ready(duplicate.getJSONArray("rows").getJSONObject(0)))
        val changed=row().apply {getJSONObject("input").put("title","Changed work")}
        assertThrows(IllegalArgumentException::class.java) {
            EditorRecovery.plan(owner,old,now,source,store(changed),row())
        }
        assertEquals("Original work",source.getJSONArray("rows").getJSONObject(0).getJSONObject("input").getString("title"))
        assertNotEquals(EditorRecovery.fingerprint(row()),EditorRecovery.fingerprint(changed))
        val reordered=JSONObject().put("input",row().get("input")).put("state","pending").put("kind","boq")
            .put("label","Synthetic saved work").put("key",id)
        assertEquals(EditorRecovery.fingerprint(row()),EditorRecovery.fingerprint(reordered))
    }

    @Test fun anotherMenuChangeKeepsTheOriginalReviewDecisionAndNeverConfusesLaterEdits() {
        val original=row()
        val (_,second,_)=EditorRecovery.plan(owner,old,now,store(original),store(),original)
        val held=second.getJSONArray("rows").getJSONObject(0)
        val third="c".repeat(64)
        val (_,next,entry)=EditorRecovery.plan(owner,now,third,second,store(),held)
        assertEquals("pending",entry.getString("state"))
        assertFalse(entry.getBoolean("ambiguous"))
        val restored=next.getJSONArray("rows").getJSONObject(0)
        assertEquals("pending",restored.getJSONObject("recovery").getString("state"))
        assertFalse(DocumentSync.ready(restored))
        assertNotEquals(held.getJSONObject("recovery").getString("handle"),restored.getJSONObject("recovery").getString("handle"))
        val edited=row().apply {getJSONObject("input").put("title","A later edit reuses the operation ID")}
        assertNotEquals(EditorRecovery.fingerprint(original),EditorRecovery.fingerprint(edited))
    }

    @Test fun releaseIsBoundToTheReviewedHoldAndRetryOnlyAcknowledgesItsActualGeneration() {
        val (_,target,entry)=EditorRecovery.plan(owner,old,now,store(row()),store(),row())
        val restored=target.getJSONArray("rows").getJSONObject(0)
        val handle=restored.getJSONObject("recovery").getString("handle")
        assertEquals("pending",EditorRecovery.continuation(restored,entry,now,handle))
        val changed=row().apply {getJSONObject("input").put("title","Another historical copy with the same key")}
        val (_,replacement,replacementEntry)=EditorRecovery.plan(owner,"c".repeat(64),now,store(changed),store(),changed)
        val current=replacement.getJSONArray("rows").getJSONObject(0)
        assertThrows(IllegalArgumentException::class.java) {EditorRecovery.continuation(current,replacementEntry,now,handle)}
        assertEquals("review",current.getString("state"))
        EditorRecovery.confirmed(entry,now,target.getJSONArray("rows"),handle)
        assertThrows(IllegalArgumentException::class.java) {EditorRecovery.confirmed(entry,"c".repeat(64),JSONArray(),handle)}
        val ambiguous=row("sending").put("claim","delivery")
        val (_,held,uncertain)=EditorRecovery.plan(owner,old,now,store(ambiguous),store(),ambiguous)
        val saved=held.getJSONArray("rows").getJSONObject(0)
        assertThrows(IllegalArgumentException::class.java) {
            EditorRecovery.continuation(saved,uncertain,now,saved.getJSONObject("recovery").getString("handle"))
        }
    }

    @Test fun genericWritesCannotReleaseModifyOrSilentlyDiscardRecoveryHolds() {
        val (_,target,_)=EditorRecovery.plan(owner,old,now,store(row()),store(),row())
        val prior=target.getJSONArray("rows")
        assertEquals(prior.toString(),EditorRecovery.merge(prior,JSONArray()){true}.toString())
        val unchanged=JSONArray(prior.toString()).put(row("draft").put("key",fileId))
        assertEquals(2,EditorRecovery.merge(prior,unchanged){true}.length())
        val changed=JSONObject(prior.getJSONObject(0).toString()).apply {remove("recovery");put("state","pending")}
        assertThrows(IllegalArgumentException::class.java) {EditorRecovery.merge(prior,JSONArray().put(changed)){true}}
    }

    @Test fun staleServerVersionsKeepReadablePayloadsOnAnExplicitNonReleasableHold() {
        val original=row().apply {getJSONObject("input").put("version",2)}
        val (_,target,entry)=EditorRecovery.plan(owner,old,now,store(original),store(),original,conflict=true)
        val restored=target.getJSONArray("rows").getJSONObject(0)
        assertEquals(original.getJSONObject("input").toString(),restored.getJSONObject("input").toString())
        assertTrue(restored.getJSONObject("recovery").getBoolean("conflict"))
        assertFalse(DocumentSync.ready(restored))
        assertThrows(IllegalArgumentException::class.java) {
            EditorRecovery.continuation(restored,entry,now,restored.getJSONObject("recovery").getString("handle"))
        }
        val (_,again,next)=EditorRecovery.plan(owner,now,"c".repeat(64),target,store(),restored)
        assertTrue(next.getBoolean("conflict"))
        assertTrue(again.getJSONArray("rows").getJSONObject(0).getJSONObject("recovery").getBoolean("conflict"))
    }

    @Test fun interruptedAndMissingAttachmentCopiesNeverPublishAnIndexAndCanResumeIdentically() {
        val size=EditorFiles.CHUNK+3
        val source=mutableMapOf(0 to ByteArray(EditorFiles.CHUNK){4},1 to byteArrayOf(5,6,7))
        val copied=mutableMapOf<Int,ByteArray>()
        val index=JSONObject().put(id,JSONObject().put("size",size))
        val file=JSONObject().put("key",id).put("size",size)
        var authorized=true
        assertThrows(IllegalStateException::class.java) {
            EditorRecovery.copyFile(file,index,JSONObject(),fileId,{target,_,part->if(target)copied[part] else source[part]},
                {_,part,bytes->copied[part]=bytes;authorized=false},{authorized})
        }
        assertEquals(1,copied.size)
        assertEquals(2,source.size)
        val missing=source.remove(1)
        assertThrows(IllegalArgumentException::class.java) {
            EditorRecovery.copyFile(file,index,JSONObject(),fileId,{target,_,part->if(target)copied[part] else source[part]},
                {_,part,bytes->copied[part]=bytes},{true})
        }
        source[1]=requireNotNull(missing)
        val restored=EditorRecovery.copyFile(file,index,JSONObject(),fileId,
            {target,_,part->if(target)copied[part] else source[part]},{_,part,bytes->copied[part]=bytes},{true})
        assertEquals(size,restored.getJSONObject(fileId).getInt("size"))
        assertArrayEquals(source[0],copied[0]);assertArrayEquals(source[1],copied[1])
        assertTrue(index.has(id))
        copied[0]=ByteArray(EditorFiles.CHUNK){9}
        assertThrows(IllegalArgumentException::class.java) {
            EditorRecovery.copyFile(file,index,JSONObject(),fileId,{target,_,part->if(target)copied[part] else source[part]},
                {_,_,_->error("Never overwrite an unrelated staged copy")},{true})
        }
    }

    @Test fun archiveSourceAndTargetCommitTogetherAndLateFailureRollsBackEveryDocument() {
        val app=RuntimeEnvironment.getApplication()
        val root=File(app.noBackupFilesDir,UUID.randomUUID().toString()).apply {mkdirs()}
        val path=File(root,"recovery.sqlite")
        fun legacy(key:String)=AtomicFile(File(root,LocalWork.digest(key)))
        val fromKey="editor:$owner:$old";val toKey="editor:$owner:$now"
        val archiveKey="editor:$owner:recovery-copy:fixture";val ledgerKey="editor:$owner:recovery"
        val original=store(row())
        val bytes=original.toString().toByteArray()
        legacy(fromKey).baseFile.writeBytes(bytes)
        WorkspaceDb(app,path).use { db ->
            val from=db.editorSnapshot(fromKey,legacy(fromKey)){_,value->value}
            assertArrayEquals(bytes,legacy(fromKey).baseFile.readBytes())
            val target=db.editorSnapshot(toKey,legacy(toKey)){_,value->value}
            val (source,next,entry)=EditorRecovery.plan(owner,old,now,from.value,target.value,row())
            val expected=mapOf(fromKey to from.stamp,toKey to target.stamp,archiveKey to "",ledgerKey to "")
            val archive=JSONObject().put("raw",row().toString())
            val writes=linkedMapOf(fromKey to source,toKey to next,archiveKey to archive,ledgerKey to entry)
            assertThrows(IllegalStateException::class.java) {
                db.editorTransaction(expected,writes,::legacy,{true}) {key,value->if(key==ledgerKey)error("Interrupted commit") else value}
            }
            assertEquals(original.toString(),db.editorSnapshot(fromKey,legacy(fromKey)){_,value->value}.value.toString())
            assertEquals(0,db.editorSnapshot(toKey,legacy(toKey)){_,value->value}.value.length())
            assertEquals(0,db.editorSnapshot(archiveKey,legacy(archiveKey)){_,value->value}.value.length())
            assertTrue(db.editorTransaction(expected,writes,::legacy,{true}){_,value->value})
            assertFalse(db.editorTransaction(expected,writes,::legacy,{true}){_,value->value})
        }
        WorkspaceDb(app,path).use { db ->
            assertEquals(0,db.editorSnapshot(fromKey,legacy(fromKey)){_,value->value}.value.getJSONArray("rows").length())
            assertEquals("review",db.editorSnapshot(toKey,legacy(toKey)){_,value->value}.value.getJSONArray("rows").getJSONObject(0).getString("state"))
            assertEquals(row().toString(),db.editorSnapshot(archiveKey,legacy(archiveKey)){_,value->value}.value.getString("raw"))
        }
        assertArrayEquals(bytes,legacy(fromKey).baseFile.readBytes())
    }

    @Test fun changedMenuAndForeignOwnerAbortWithoutRetiringSourceBytes() {
        val app=RuntimeEnvironment.getApplication()
        val root=File(app.noBackupFilesDir,UUID.randomUUID().toString()).apply {mkdirs()}
        fun legacy(key:String)=AtomicFile(File(root,LocalWork.digest(key)))
        val key="editor:$owner:$now"
        WorkspaceDb(app,File(root,"owner.sqlite")).use { db ->
            var current=true
            assertThrows(IllegalStateException::class.java) {
                db.editorTransaction(mapOf(key to ""),mapOf(key to store(row())),::legacy,{current}) {_,value->current=false;value}
            }
            assertEquals(0,db.editorSnapshot(key,legacy(key)){_,value->value}.value.length())
            val foreign="editor:55555555-5555-4555-8555-555555555555:${owner.substringAfter(':')}:$old"
            assertThrows(IllegalArgumentException::class.java) {
                db.editorTransaction(mapOf(key to "",foreign to ""),mapOf(key to store(row())),::legacy,{true}){_,value->value}
            }
            assertNotEquals(EditorRecovery.generation("editor:$owner:$old"),EditorRecovery.generation(key))
        }
    }
}
