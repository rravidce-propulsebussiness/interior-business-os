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
class ContactRecoveryTest {
    private val owner="11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222"
    private val old="a".repeat(64)
    private val now="b".repeat(64)
    private val id="33333333-3333-4333-8333-333333333333"
    private val another="44444444-4444-4444-8444-444444444444"
    private fun draft(key:String=id,notes:String="Earlier contact text")=JSONObject().put("key",key).put("leadId","").put("industryKey","")
        .put("data",JSONObject().put("clientName","Synthetic client").put("phone","").put("email","").put("location","")
            .put("plotSize","").put("projectType","Residential").put("notes",notes))
    private fun store(draft:JSONObject)=JSONObject().put("version",7).put("contactDraft",draft).put("rows",JSONArray().put(
        JSONObject().put("key","55555555-5555-4555-8555-555555555555").put("kind","finance").put("state","draft").put("input",JSONObject())))
    private fun plan(source:JSONObject,target:JSONObject,replace:Boolean=true,book:JSONObject=JSONObject())=
        ContactRecovery.plan(owner,old,now,source,source.getJSONObject("contactDraft"),target,book,
            ContactDrafts.token(EditorRecovery.store(owner,now),target),replace,"receipt","menu:$old")

    @Test fun explicitReplacementArchivesBothDraftsAndNeverAddsAQueueOperation() {
        val original=store(draft());val current=store(draft(another,"Current unsent notes"))
        val sourceBytes=original.toString();val targetBytes=current.toString()
        assertThrows(IllegalArgumentException::class.java) {plan(original,current,false)}
        val next=plan(original,current)
        assertEquals(sourceBytes,original.toString());assertEquals(targetBytes,current.toString())
        assertEquals(2,next.archives.size)
        assertEquals(setOf(draft().toString(),draft(another,"Current unsent notes").toString()),next.archives.values.map {it.getString("raw")}.toSet())
        assertFalse(next.source!!.has("contactDraft"))
        assertEquals(draft().toString(),next.target.getJSONObject("contactDraft").toString())
        assertEquals(current.getJSONArray("rows").toString(),next.target.getJSONArray("rows").toString())
        assertEquals(original.getJSONArray("rows").toString(),next.source!!.getJSONArray("rows").toString())
        assertTrue(next.target.getBoolean("contactRecovered"))
        assertNotEquals(ContactDrafts.token(EditorRecovery.store(owner,now),current),next.token)
        assertEquals(7,next.target.getInt("version"))
    }

    @Test fun staleContactTokenCannotReplaceANewerFormEvenWithEqualQueueVersions() {
        val original=store(draft());val current=store(draft(another,"Current"))
        val expected=ContactDrafts.token(EditorRecovery.store(owner,now),current)
        val newer=ContactDrafts.write(EditorRecovery.store(owner,now),current,draft(another,"Newer typing"),expected)
        assertThrows(IllegalArgumentException::class.java) {
            ContactRecovery.plan(owner,old,now,original,draft(),newer,JSONObject(),expected,true,"receipt","menu:$old")
        }
        assertEquals("Newer typing",newer.getJSONObject("contactDraft").getJSONObject("data").getString("notes"))
        val colliding=JSONObject(current.toString()).put("rows",JSONArray().put(JSONObject().put("key",id)))
        assertThrows(IllegalArgumentException::class.java) {plan(original,colliding)}
    }

    @Test fun retryConfirmsOnlyItsCurrentOwnerGenerationAndExactRestoredToken() {
        val next=plan(store(draft()),JSONObject())
        val entry=next.ledger.getJSONObject("entries").getJSONObject("receipt")
        assertTrue(ContactRecovery.confirmed(owner,entry,now,next.target))
        assertThrows(IllegalArgumentException::class.java) {ContactRecovery.confirmed(owner,entry,"c".repeat(64),next.target)}
        assertThrows(IllegalArgumentException::class.java) {ContactRecovery.confirmed("$id:${owner.substringAfter(':')}",entry,now,next.target)}
        val edited=ContactDrafts.write(EditorRecovery.store(owner,now),next.target,draft(notes="Edited after restore"),next.token)
        assertThrows(IllegalArgumentException::class.java) {ContactRecovery.confirmed(owner,entry,now,edited)}
    }

    @Test fun opaqueCurrentContactDataIsArchivedWithoutBeingProjectedOrDiscarded() {
        val current=JSONObject().put("contactDraft",JSONObject().put("unknownFutureFields","Retain these bytes"))
        val next=plan(store(draft()),current)
        assertTrue(next.archives.values.any {it.getString("raw")==current.getJSONObject("contactDraft").toString()})
        assertFalse(ContactDrafts.valid(current.getJSONObject("contactDraft")))
        val archived=ContactRecovery.plan(owner,old,now,null,draft(),JSONObject(),next.ledger,
            ContactDrafts.token(EditorRecovery.store(owner,now),JSONObject()),false,"archive-receipt","archive:${"d".repeat(64)}")
        assertNull(archived.source)
        assertFalse(archived.target.has("rows"))
    }

    @Test fun archiveReuseVerifiesItsBodyBeforeRetiringTheLiveCopy() {
        val original=store(draft())
        val before=original.toString()
        val next=plan(original,JSONObject())
        val archive=next.archives.values.single()
        val fingerprint=archive.getString("fingerprint")
        assertEquals(draft().toString(),ContactRecovery.archived(owner,old,fingerprint,archive).toString())
        val changed=JSONObject(archive.toString()).put("raw",draft(notes="Different retained text").toString())
        assertThrows(IllegalArgumentException::class.java) {ContactRecovery.archived(owner,old,fingerprint,changed)}
        val truncated=JSONObject(archive.toString()).put("raw","{")
        assertTrue(runCatching {ContactRecovery.archived(owner,old,fingerprint,truncated)}.isFailure)
        val appended=JSONObject(archive.toString()).put("raw",archive.getString("raw")+" {}")
        assertThrows(IllegalArgumentException::class.java) {ContactRecovery.archived(owner,old,fingerprint,appended)}
        assertEquals(before,original.toString())

        val opaque="Unrecognized \"contact\" text\nRetain this value"
        val retained=plan(original,JSONObject().put("contactDraft",opaque)).archives.values.single {it.getString("source")==now}
        assertEquals(opaque,ContactRecovery.archived(owner,now,retained.getString("fingerprint"),retained))
    }

    @Test fun repeatedArchiveReadCannotReplaceTheReviewedSourceStamp() {
        val key="editor:$owner:contact-copy:${"d".repeat(64)}"
        val expected=linkedMapOf(key to "reviewed-source")
        ContactRecovery.expect(expected,key,"reviewed-source")
        assertThrows(IllegalArgumentException::class.java) {ContactRecovery.expect(expected,key,"changed-after-review")}
        assertEquals("reviewed-source",expected[key])
        ContactRecovery.expect(expected,"new-archive","")
        assertEquals("",expected["new-archive"])
    }

    @Test fun lateTransactionFailureKeepsBothLiveDraftsAndRetryCommitsTheArchivesTogether() {
        val app=RuntimeEnvironment.getApplication()
        val root=File(app.noBackupFilesDir,UUID.randomUUID().toString()).apply {mkdirs()}
        fun legacy(key:String)=AtomicFile(File(root,LocalWork.digest(key)))
        val sourceKey=EditorRecovery.store(owner,old);val targetKey=EditorRecovery.store(owner,now)
        val ledgerKey=EditorRecovery.ledgerKey(owner)
        val source=store(draft());val target=store(draft(another,"Current local text"))
        val sourceBytes=source.toString().toByteArray();val targetBytes=target.toString().toByteArray()
        legacy(sourceKey).baseFile.writeBytes(sourceBytes);legacy(targetKey).baseFile.writeBytes(targetBytes)
        WorkspaceDb(app,File(root,"contact.sqlite")).use {db ->
            val before=db.editorSnapshot(sourceKey,legacy(sourceKey)){_,bytes->bytes}
            val current=db.editorSnapshot(targetKey,legacy(targetKey)){_,bytes->bytes}
            val next=plan(before.value,current.value)
            val expected=linkedMapOf(sourceKey to before.stamp,targetKey to current.stamp,ledgerKey to "")
            next.archives.keys.forEach {expected[it]=""}
            val writes=linkedMapOf<String,JSONObject>().apply {
                putAll(next.archives);put(sourceKey,next.source!!);put(targetKey,next.target);put(ledgerKey,next.ledger)
            }
            assertThrows(IllegalStateException::class.java) {
                db.editorTransaction(expected,writes,::legacy,{true}) {key,bytes->if(key==ledgerKey)error("Interrupted final write") else bytes}
            }
            assertEquals(source.toString(),db.editorSnapshot(sourceKey,legacy(sourceKey)){_,bytes->bytes}.value.toString())
            assertEquals(target.toString(),db.editorSnapshot(targetKey,legacy(targetKey)){_,bytes->bytes}.value.toString())
            for(key in next.archives.keys)assertEquals(0,db.editorSnapshot(key,legacy(key)){_,bytes->bytes}.value.length())
            assertTrue(db.editorTransaction(expected,writes,::legacy,{true}){_,bytes->bytes})
            assertFalse(db.editorTransaction(expected,writes,::legacy,{true}){_,bytes->bytes})
            assertFalse(db.editorSnapshot(sourceKey,legacy(sourceKey)){_,bytes->bytes}.value.has("contactDraft"))
            assertEquals(draft().toString(),db.editorSnapshot(targetKey,legacy(targetKey)){_,bytes->bytes}.value.getJSONObject("contactDraft").toString())
            assertArrayEquals(sourceBytes,legacy(sourceKey).baseFile.readBytes());assertArrayEquals(targetBytes,legacy(targetKey).baseFile.readBytes())
        }
    }
}
