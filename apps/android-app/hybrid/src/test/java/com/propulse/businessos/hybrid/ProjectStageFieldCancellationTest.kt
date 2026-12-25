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
class ProjectStageFieldCancellationTest {
    private val f=FieldFixture
    private fun plan(pending:ProjectStageFieldDrafts.Submission=f.pending()):ProjectStageFieldCancellation.Plan {
        val stamps=f.stamps(pending.data,true);val view=ProjectStageFieldCancellation.inspect(pending.data,pending.row,stamps)
        return ProjectStageFieldCancellation.cancel(pending.data,pending.queue,f.operation,view.getString("token"),f.request,stamps)
    }
    @Test fun cancellationArchivesExactRawCanonicalQueueAndPhotoBindingWithoutACloudOperation() {
        val imported=f.imported();val pending=f.pending(imported.data,ProjectStageFieldFiles.descriptor(imported.manifest));val original=pending.data.toString();val queue=pending.queue.toString()
        val next=plan(pending);assertEquals("cancelled",next.reply.getString("status"));assertFalse(next.reply.getBoolean("canCancel"));assertEquals(f.request,next.reply.getString("cancellation"))
        assertEquals(pending.data.getJSONObject("slot").toString(),next.archive.getString("raw"));assertEquals(pending.row.toString(),next.archive.getJSONObject("cancellation").getString("queueRaw"))
        assertEquals(ProjectStageFieldFiles.descriptor(imported.manifest).toString(),next.reply.getJSONObject("attachment").toString());assertEquals(f.values().getString("note"),next.reply.getJSONObject("values").getString("note"))
        assertFalse(next.data.has("slot"));assertEquals(0,next.queue.getJSONArray("rows").length());assertTrue(ProjectStageFieldCancellation.retired(next.queue,f.operation));assertTrue(ProjectStageFieldDrafts.available(next.queue))
        assertEquals(original,pending.data.toString());assertEquals(queue,pending.queue.toString());assertTrue(imported.manifest.getBoolean("complete"))
        assertEquals(next.reply.toString(),ProjectStageFieldCancellation.terminal(next.data,next.queue,f.operation,next.archive).toString())
    }
    @Test fun nativePredispatchReviewIsCancellableButUnknownAttemptMetadataIsAlwaysHeld() {
        val pending=f.pending();val held=ProjectStageFieldDrafts.claim(pending.data,pending.queue,f.operation,f.claim,f.grant().copy(target=null))
        assertTrue(ProjectStageFieldCancellation.inspect(held.data,held.row,f.stamps(held.data,true)).getBoolean("canCancel"))
        for(field in listOf("claim","receipt","remote","attempt","attemptedAt","acknowledgedVersion","file","recovery")) {
            val row=f.copy(held.row).put(field,JSONObject.NULL);assertFalse(runCatching{ProjectStageFieldCancellation.inspect(held.data,row,f.stamps(held.data,true)).getBoolean("canCancel")}.getOrDefault(false))
        }
        for(field in listOf("attempt","receiptVersion","receipt")) {
            val data=f.copy(held.data);data.getJSONObject("slot").getJSONObject("submission").put(field,JSONObject.NULL)
            assertFalse(runCatching{ProjectStageFieldCancellation.inspect(data,held.row,f.stamps(data,true)).getBoolean("canCancel")}.getOrDefault(false))
        }
        for(row in listOf(f.copy(held.row).put("error","A generic error"),f.copy(pending.row).put("error",ProjectStageFieldDrafts.UNSENT_REVIEW_MESSAGE),f.copy(held.row).apply {getJSONObject("projectStageField").put("receiptVersion",JSONObject.NULL)}))
            assertFalse(runCatching{ProjectStageFieldCancellation.inspect(held.data,row,f.stamps(held.data,true)).getBoolean("canCancel")}.getOrDefault(false))
    }
    @Test fun sendingUncertainOrAcknowledgedFindingsCannotBeCancelledOrRearmed() {
        val pending=f.pending();val sent=ProjectStageFieldDrafts.claim(pending.data,pending.queue,f.operation,f.claim,f.grant())
        val uncertain=ProjectStageFieldDrafts.resolve(sent.data,sent.queue,f.operation,f.claim,JSONObject());val done=ProjectStageFieldDrafts.resolve(sent.data,sent.queue,f.operation,f.claim,f.receipt())
        for(value in listOf(sent,uncertain,done)) {
            val stamps=f.stamps(value.data,true);val shown=ProjectStageFieldCancellation.inspect(value.data,value.row,stamps)
            assertFalse(shown.getBoolean("canCancel"));assertThrows(Exception::class.java){ProjectStageFieldCancellation.cancel(value.data,value.queue,f.operation,shown.getString("token"),f.request,stamps)}
        }
        val cancelled=plan();val raw=f.raw();assertThrows(Exception::class.java){ProjectStageFieldDrafts.submit(f.storage(),f.target(),raw,f.grant(),f.token(raw,cancelled.queue),f.operation,cancelled.queue)}
    }
    @Test fun everySourceQueueArchiveAndReadGrantStampPinsTheExplicitCancellationToken() {
        val pending=f.pending();val stamps=f.stamps(pending.data,true);val shown=ProjectStageFieldCancellation.inspect(pending.data,pending.row,stamps)
        for(key in stamps.keys) {
            val changed=stamps+mapOf(key to "f".repeat(64));assertThrows(Exception::class.java){ProjectStageFieldCancellation.cancel(pending.data,pending.queue,f.operation,shown.getString("token"),f.request,changed)}
        }
        assertThrows(Exception::class.java){ProjectStageFieldCancellation.cancel(pending.data,pending.queue,f.operation,"f".repeat(64),f.request,stamps)}
        val changed=f.copy(pending.data).apply {getJSONObject("slot").getJSONObject("values").put("note","Changed raw observations")}
        assertThrows(Exception::class.java){ProjectStageFieldCancellation.inspect(changed,pending.row,f.stamps(changed,true))}
    }
    @Test fun laterSuccessfulFieldActionDoesNotInvalidateAnAuthenticEarlierCancellationArchive() {
        val next=plan();val advanced=f.copy(next.data).put("acknowledgedVersion",7).put("acknowledgedContext",f.target().context)
        val result=ProjectStageFieldCancellation.terminal(advanced,next.queue,f.operation,next.archive)
        assertEquals(next.reply.toString(),result.toString());assertEquals("cancelled",ProjectStageFieldDrafts.historyItem(advanced,next.archiveId,advanced.getJSONObject("archives").getJSONObject(next.archiveId),next.archive).getString("status"))
    }
    @Test fun irrelevantPartialPhotoRemainsCompleteOriginalHistoryAfterSafeCancellation() {
        val imported=f.imported(complete=false,action="start",parts=1);val descriptor=ProjectStageFieldFiles.descriptor(imported.manifest)
        val pending=f.pending(imported.data,descriptor);val saved=plan(pending)
        assertFalse(saved.reply.getJSONObject("attachment").getBoolean("complete"));assertEquals(ProjectStageFieldFiles.CHUNK,saved.reply.getJSONObject("attachment").getInt("bytes"))
        assertEquals(descriptor.toString(),saved.reply.getJSONObject("attachment").toString())
        assertEquals(imported.data.getJSONObject("slot").getJSONObject("values").toString(),saved.reply.getJSONObject("values").toString())
        assertEquals(descriptor.toString(),ProjectStageFieldDrafts.historyItem(saved.data,saved.archiveId,saved.data.getJSONObject("archives").getJSONObject(saved.archiveId),saved.archive).getJSONObject("attachment").toString())
        assertFalse(imported.manifest.getBoolean("complete"));assertEquals(1,imported.chunks.size)
    }
    @Test fun lostCancellationReplyStillReturnsOnlyOriginalArchiveAfterAnotherRawReviewStarts() {
        val saved=plan();val target=f.target(4);val grant=f.grant(target);val values=f.values("pause").put("note","New independent review")
        val next=ProjectStageFieldDrafts.save(f.storage(),target,saved.data,grant,f.evidence(saved.data,saved.queue,grant),f.token(saved.data,saved.queue,grant),values)
        val original=ProjectStageFieldCancellation.terminal(next,saved.queue,f.operation,saved.archive)
        assertEquals(saved.reply.toString(),original.toString());assertEquals(values.toString(),next.getJSONObject("slot").getJSONObject("values").toString())
        assertFalse(next.getJSONObject("slot").has("submission"));assertTrue(ProjectStageFieldCancellation.retired(saved.queue,f.operation))
    }
    @Test fun alteredSourceIndexOrOriginalAttachmentCannotMasqueradeAsAnArchive() {
        val imported=f.imported();val pending=f.pending(imported.data,ProjectStageFieldFiles.descriptor(imported.manifest));val next=plan(pending)
        for(archive in listOf(f.copy(next.archive).put("owner",f.stage+":"+f.owner.substringAfter(':')),f.copy(next.archive).put("raw",f.copy(pending.data.getJSONObject("slot")).put("attachment",JSONObject().put("key",f.request).put("name","Other.jpg")).toString()),
            f.copy(next.archive).apply {getJSONObject("cancellation").put("queueRaw",f.copy(pending.row).put("claim",f.claim).toString())},
            f.copy(next.archive).apply {getJSONObject("cancellation").put("sourceAcknowledgement",JSONObject().put("acknowledgedVersion",4).put("acknowledgedContext",f.target().context))}))
            assertThrows(Exception::class.java){ProjectStageFieldCancellation.terminal(next.data,next.queue,f.operation,archive)}
        for((field,value) in listOf("index" to 1,"kind" to "activity")) {
            val queue=f.copy(next.queue).apply {getJSONObject("projectStageFieldCancelled").getJSONObject(f.operation).put(field,value)}
            assertThrows(Exception::class.java){ProjectStageFieldCancellation.terminal(next.data,queue,f.operation,next.archive)}
        }
    }
    @Test fun atomicCancellationNeverRemovesEitherOriginalBeforeItsFullArchiveCommits() {
        val app=RuntimeEnvironment.getApplication();val path=File(app.noBackupFilesDir,"field-cancellation-${UUID.randomUUID()}.sqlite")
        fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"field-cancellation-${LocalWork.digest(key)}"))
        WorkspaceDb(app,path).use {db->
            fun snap(key:String)=db.editorSnapshot(key,legacy(key)){_,bytes->bytes}
            val imported=f.imported();val pending=f.pending(imported.data,ProjectStageFieldFiles.descriptor(imported.manifest));val next=plan(pending)
            val source=f.storage();val queue=f.queueKey;val archive="$source:archive:${next.archiveId}";val file=ProjectStageFieldFiles.key(f.owner,f.menu,f.target(),f.upload)
            val independent=JSONObject().put("key",f.request).put("kind","quote").put("state","pending").put("input",JSONObject().put("raw","Other job"))
            pending.queue.getJSONArray("rows").put(independent);val saved=ProjectStageFieldCancellation.cancel(pending.data,pending.queue,f.operation,
                ProjectStageFieldCancellation.inspect(pending.data,pending.row,f.stamps(pending.data,true)).getString("token"),f.request,f.stamps(pending.data,true))
            for((key,value) in mapOf(source to pending.data,queue to pending.queue,file to imported.manifest)+imported.chunks.mapKeys {ProjectStageFieldFiles.partKey(file,it.key)})db.saveJson(key,legacy(key),value){_,bytes->bytes}
            val bytesStamp=imported.chunks.keys.associate {ProjectStageFieldFiles.partKey(file,it) to snap(ProjectStageFieldFiles.partKey(file,it)).stamp}+mapOf(file to snap(file).stamp)
            val writes=linkedMapOf(archive to saved.archive,source to saved.data,queue to saved.queue);val expected=writes.keys.associateWith {snap(it).stamp}
            for(fail in writes.keys) {
                assertThrows(IllegalStateException::class.java){db.editorTransaction(expected,writes,::legacy,{true}){key,bytes->if(key==fail)error("Disk full") else bytes}}
                assertEquals(expected,writes.keys.associateWith {snap(it).stamp});assertEquals(bytesStamp,bytesStamp.keys.associateWith {snap(it).stamp})
            }
            var checks=0;assertThrows(IllegalStateException::class.java){db.editorTransaction(expected,writes,::legacy,{++checks==1}){_,bytes->bytes}}
            assertEquals(expected,writes.keys.associateWith {snap(it).stamp});assertTrue(db.editorTransaction(expected,writes,::legacy,{true}){_,bytes->bytes})
            assertEquals(independent.toString(),snap(queue).value.getJSONArray("rows").getJSONObject(0).toString());assertEquals(bytesStamp,bytesStamp.keys.associateWith {snap(it).stamp})
            assertEquals("cancelled",ProjectStageFieldCancellation.terminal(snap(source).value,snap(queue).value,f.operation,snap(archive).value).getString("status"))
        }
    }
}
