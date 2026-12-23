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
class ProjectStageFieldDraftsTest {
    private val f=FieldFixture
    private fun view(data:JSONObject,queue:JSONObject=JSONObject(),grant:ProjectStageFieldSources.Grant=f.grant(),file:JSONObject?=null):JSONObject {
        val target=ProjectStageFieldDrafts.slot(data)?.let {ProjectStageFieldSources.target(it.getJSONObject("target"))}?:requireNotNull(grant.target)
        return ProjectStageFieldDrafts.view(f.storage(target),data,grant,f.evidence(data,queue,grant),file)
    }
    private fun sending(data:JSONObject=f.raw(),file:JSONObject?=null):ProjectStageFieldDrafts.Transition {
        val pending=f.pending(data,file);return ProjectStageFieldDrafts.claim(pending.data,pending.queue,f.operation,f.claim,f.grant(ProjectStageFieldCommands.target(pending.row.getJSONObject("input"))),file)
    }
    @Test fun readingNeverSeedsAnActionAndRawFieldsDoNotNormalizeOrDisappear() {
        val empty=f.empty();val before=empty.toString();val shown=view(empty)
        assertTrue(shown.isNull("values"));assertEquals(f.defaults().toString(),shown.getJSONObject("currentValues").toString());assertFalse(shown.getBoolean("canSubmit"))
        assertTrue(shown.getBoolean("canSave"));assertTrue(shown.getBoolean("canUpload"));assertEquals(before,empty.toString())
        val values=f.values("").put("note","  原始 😀\n\t  ").put("reason","x".repeat(16000)).put("title","retained\u0000text").put("userId","unfinished UUID")
            .put("measurements",JSONArray().put(JSONObject().put("label","").put("value","-").put("unit","")))
        val raw=f.raw(values);assertEquals(values.toString(),view(raw).getJSONObject("values").toString());assertFalse(view(raw).getBoolean("canSubmit"))
        assertThrows(Exception::class.java){f.raw(f.copy(values).put("note","x".repeat(16001)))}
        assertThrows(Exception::class.java){f.raw(f.copy(values).put("note","incomplete\uD800"))}
    }
    @Test fun latestRawRevisionPinsEditsThatReturnToTheEarlierText() {
        val a=f.raw(f.values().put("note","A"));val token=f.token(a)
        val b=ProjectStageFieldDrafts.save(f.storage(),f.target(),a,f.grant(),f.evidence(a),token,f.values().put("note","B"))
        val again=ProjectStageFieldDrafts.save(f.storage(),f.target(),b,f.grant(),f.evidence(b),f.token(b),f.values().put("note","A"))
        assertNotEquals(token,f.token(again));assertThrows(Exception::class.java){ProjectStageFieldDrafts.save(f.storage(),f.target(),again,f.grant(),f.evidence(again),token,f.values().put("note","late B"))}
        assertEquals("A",view(again).getJSONObject("values").getString("note"))
    }
    @Test fun irrelevantPartialImportCanQueueWithoutUploadingOrRequiringCurrentPhotoPermission() {
        val imported=f.imported(complete=false,action="start",parts=1);val descriptor=ProjectStageFieldFiles.descriptor(imported.manifest)
        assertFalse(descriptor.getBoolean("complete"));assertEquals(ProjectStageFieldFiles.CHUNK,descriptor.getInt("bytes"))
        val grant=f.grant().copy(upload=false,photos=emptyList())
        assertTrue(view(imported.data,grant=grant,file=descriptor).getBoolean("canSubmit"));assertFalse(view(imported.data,grant=grant,file=descriptor).getBoolean("canUpload"))
        val pending=ProjectStageFieldDrafts.submit(f.storage(),f.target(),imported.data,grant,f.token(imported.data,grant=grant),f.operation,JSONObject(),descriptor)
        assertFalse(pending.row.has("file"));assertEquals(descriptor.toString(),pending.row.getJSONObject("projectStageField").getJSONObject("attachment").toString())
        // No manifest or chunk read is supplied at claim or receipt adoption.
        val sent=ProjectStageFieldDrafts.claim(pending.data,pending.queue,f.operation,f.claim,grant,null)
        assertTrue(sent.claimed);assertTrue(ProjectStageFieldDrafts.authorized(sent.data.getJSONObject("slot"),grant,null))
        val done=ProjectStageFieldDrafts.resolve(sent.data,sent.queue,f.operation,f.claim,f.receipt(imported.data))
        assertTrue(done.acknowledged);assertTrue(done.row.getJSONObject("receipt").isNull("photoId"))
        assertEquals(imported.data.getJSONObject("slot").getJSONObject("values").toString(),view(done.data,done.queue,grant).getJSONObject("values").toString())
        assertEquals(descriptor.toString(),view(done.data,done.queue,grant).getJSONObject("attachment").toString());assertFalse(imported.manifest.getBoolean("complete"))
    }
    @Test fun effectiveUploadRequiresTheSameSealedBytesAndCannotBeInventedByRawSave() {
        val partial=f.imported(complete=false,parts=1);val descriptor=ProjectStageFieldFiles.descriptor(partial.manifest)
        assertFalse(view(partial.data,file=descriptor).getBoolean("canSubmit"));assertThrows(Exception::class.java){f.pending(partial.data,descriptor)}
        assertThrows(Exception::class.java){f.raw(partial.data.getJSONObject("slot").getJSONObject("values"))}
        val complete=f.imported();val file=ProjectStageFieldFiles.descriptor(complete.manifest);assertTrue(view(complete.data,file=file).getBoolean("canSubmit"))
        val pending=f.pending(complete.data,file);val held=ProjectStageFieldDrafts.claim(pending.data,pending.queue,f.operation,f.claim,f.grant(),null)
        assertFalse(held.claimed);assertTrue(ProjectStageFieldCancellation.neverDispatched(held.data,held.row))
        val changed=f.copy(file).apply {getJSONObject("photo").put("sha256","f".repeat(64))}
        assertFalse(ProjectStageFieldDrafts.claim(pending.data,pending.queue,f.operation,f.claim,f.grant(),changed).claimed)
        assertTrue(ProjectStageFieldDrafts.claim(pending.data,pending.queue,f.operation,f.claim,f.grant(),file).claimed)
    }
    @Test fun changingToAnEvidenceUsingActionRetainsPartialBytesButBlocksSubmissionUntilSealed() {
        val partial=f.imported(complete=false,action="start",parts=1);val file=ProjectStageFieldFiles.descriptor(partial.manifest)
        val values=f.copy(partial.data.getJSONObject("slot").getJSONObject("values")).put("action","complete")
        val next=ProjectStageFieldDrafts.save(f.storage(),f.target(),partial.data,f.grant(),f.evidence(partial.data),f.token(partial.data),values,file)
        assertEquals(file.toString(),view(next,file=file).getJSONObject("attachment").toString());assertFalse(view(next,file=file).getBoolean("canSubmit"))
        val back=ProjectStageFieldDrafts.save(f.storage(),f.target(),next,f.grant(),f.evidence(next),f.token(next),f.copy(values).put("action","start"),file)
        assertTrue(view(back,file=file).getBoolean("canSubmit"));assertEquals(partial.data.getJSONObject("slot").getJSONObject("values").toString(),view(back,file=file).getJSONObject("values").toString())
    }
    @Test fun sourceActionOrRelevantEvidenceChangesHoldTheExactOriginalBeforeAnyAttempt() {
        val original=f.raw();val pending=f.pending(original)
        for(grant in listOf(f.grant(f.target(4)),f.grant().copy(submit=false),f.grant().copy(target=null),f.grant().copy(actions=setOf("pause")),
            f.grant(f.target(0).copy(context=f.stage+":"+"c".repeat(32))))) {
            val held=ProjectStageFieldDrafts.claim(pending.data,pending.queue,f.operation,f.claim,grant)
            assertFalse(held.claimed);assertEquals("review",held.row.getString("state"));assertFalse(held.row.has("claim"));assertFalse(held.row.getJSONObject("projectStageField").has("receiptVersion"))
            assertTrue(ProjectStageFieldCancellation.neverDispatched(held.data,held.row));assertEquals(pending.row.getJSONObject("input").toString(),held.row.getJSONObject("input").toString())
        }
        val photo=f.pending(f.raw(f.values("complete",f.photo().json().put("kind","existing"))))
        assertFalse(ProjectStageFieldDrafts.claim(photo.data,photo.queue,f.operation,f.claim,f.grant().copy(photos=emptyList())).claimed)
    }
    @Test fun restartUsesExactCurrentDefaultsOnlyAfterArchivingTheFullOriginalAndNeverRewritesIt() {
        val original=f.raw();val before=original.toString();val target=f.target(4)
        val defaults=f.defaults().put("crew","New current crew").put("note","Reviewed existing note")
        val grant=f.grant(target).copy(rawSeed=defaults.toString());val token=f.token(original,grant=grant)
        assertTrue(view(original,grant=grant).getBoolean("canStartFresh"))
        assertThrows(Exception::class.java){ProjectStageFieldDrafts.restart(f.storage(),target,original,grant,f.evidence(original,grant=grant),token,f.request,ProjectStageFieldSources.seed(),true)}
        val next=ProjectStageFieldDrafts.restart(f.storage(),target,original,grant,f.evidence(original,grant=grant),token,f.request,defaults,true)
        assertEquals(defaults.toString(),next.data.getJSONObject("slot").getJSONObject("values").toString());assertEquals(before,original.toString())
        val history=ProjectStageFieldDrafts.historyItem(next.data,next.archiveId,next.data.getJSONObject("archives").getJSONObject(next.archiveId),requireNotNull(next.archive))
        assertEquals(f.values().toString(),history.getJSONObject("values").toString())
        assertTrue(ProjectStageFieldDrafts.restart(f.storage(),target,next.data,grant,f.evidence(original,grant=grant),token,f.request,defaults,true).already)
        val edited=ProjectStageFieldDrafts.save(f.storage(),target,next.data,grant,f.evidence(next.data,grant=grant),f.token(next.data,grant=grant),f.copy(defaults).put("note","new raw"))
        assertThrows(Exception::class.java){ProjectStageFieldDrafts.restart(f.storage(),target,edited,grant,f.evidence(edited,grant=grant),token,f.request,defaults,true)}
    }
    @Test fun completingWithABoundPhotoRequiresItsCurrentSnapshotWithoutBlockingUnrelatedActions() {
        val target=f.target().copy(photo=f.photo());val original=f.raw(f.values("complete"),target)
        val current=f.grant(target);val revoked=current.copy(photos=emptyList());val originalRaw=EditorRecovery.fingerprint(original)
        assertTrue(view(original,grant=current).getBoolean("canSubmit"))
        val held=view(original,grant=revoked)
        assertTrue(held.getBoolean("conflict"));assertFalse(held.getBoolean("canSave"));assertFalse(held.getBoolean("canSubmit"));assertTrue(held.getBoolean("canStartFresh"))
        val pending=f.pending(original);val stopped=ProjectStageFieldDrafts.claim(pending.data,pending.queue,f.operation,f.claim,revoked)
        assertFalse(stopped.claimed);assertTrue(ProjectStageFieldCancellation.neverDispatched(stopped.data,stopped.row))
        assertEquals(originalRaw,EditorRecovery.fingerprint(original));assertEquals(EditorRecovery.fingerprint(pending.row.getJSONObject("input")),EditorRecovery.fingerprint(stopped.row.getJSONObject("input")))
        val restarted=ProjectStageFieldDrafts.restart(f.storage(target),target,original,revoked,f.evidence(original,grant=revoked),f.token(original,grant=revoked),f.request,revoked.seed(),true)
        assertEquals("",restarted.data.getJSONObject("slot").getJSONObject("values").getString("action"))
        val unrelated=f.raw(f.values("pause"),target);assertTrue(view(unrelated,grant=revoked).getBoolean("canSubmit"))
        val queued=f.pending(unrelated);assertTrue(ProjectStageFieldDrafts.claim(queued.data,queued.queue,f.operation,f.claim,revoked).claimed)
    }
    @Test fun duplicateSubmissionKeepsItsOneUuidAndAnyAttemptIsLookupOnly() {
        val pending=f.pending();val sub=pending.data.getJSONObject("slot").getJSONObject("submission")
        val duplicate=ProjectStageFieldDrafts.submit(f.storage(),f.target(),pending.data,f.grant().copy(target=null,submit=false),sub.getString("sourceToken"),f.operation,pending.queue)
        assertTrue(duplicate.already);assertEquals(pending.queue.toString(),duplicate.queue.toString())
        assertThrows(Exception::class.java){ProjectStageFieldDrafts.submit(f.storage(),f.target(),pending.data,f.grant(),sub.getString("sourceToken"),f.request,pending.queue)}
        val sent=sending();val uncertain=ProjectStageFieldDrafts.resolve(sent.data,sent.queue,f.operation,f.claim,JSONObject())
        assertTrue(ProjectStageFieldDrafts.receiptReady(uncertain.row));assertFalse(DocumentSync.ready(uncertain.row));assertFalse(ProjectStageFieldCancellation.neverDispatched(uncertain.data,uncertain.row))
        assertThrows(Exception::class.java){ProjectStageFieldDrafts.claim(uncertain.data,uncertain.queue,f.operation,f.request,f.grant())}
        val stamps=f.stamps(uncertain.data);val ticket=ProjectStageFieldDrafts.prepareReceipt(uncertain.data,uncertain.queue,f.operation,stamps)
        val miss=ProjectStageFieldDrafts.reconcile(uncertain.data,uncertain.queue,f.operation,ticket.getString("receiptProof"),JSONObject(),stamps)
        assertFalse(miss.acknowledged);assertEquals(uncertain.data.toString(),miss.data.toString());assertEquals(uncertain.queue.toString(),miss.queue.toString())
        for(key in stamps.keys)assertThrows(Exception::class.java){ProjectStageFieldDrafts.reconcile(uncertain.data,uncertain.queue,f.operation,ticket.getString("receiptProof"),f.receipt(),stamps+mapOf(key to "f".repeat(64)))}
        val done=ProjectStageFieldDrafts.reconcile(uncertain.data,uncertain.queue,f.operation,ticket.getString("receiptProof"),f.receipt(),stamps)
        assertTrue(done.acknowledged);assertEquals(3L,done.data.getLong("acknowledgedVersion"));assertEquals("done",view(done.data,done.queue,f.grant().copy(target=null)).getString("status"))
    }
    @Test fun removedSourcesRetainFullRawOrAcknowledgedHistoryAndHaveNoWritableFallback() {
        val raw=f.raw();val absent=f.grant().copy(target=null,submit=false,upload=false,actions=emptySet(),photos=emptyList())
        val shown=view(raw,grant=absent);assertTrue(shown.isNull("currentTarget"));assertEquals(f.values().toString(),shown.getJSONObject("values").toString())
        for(flag in listOf("canSave","canSubmit","canUpload","canStartCurrent","canStartFresh"))assertFalse(shown.getBoolean(flag))
        assertEquals(0,shown.getJSONArray("actions").length());assertEquals(0,shown.getJSONArray("photos").length());assertThrows(Exception::class.java){view(f.empty(),grant=absent)}
        val sent=sending();val done=ProjectStageFieldDrafts.resolve(sent.data,sent.queue,f.operation,f.claim,f.receipt())
        assertFalse(view(done.data,done.queue).getBoolean("canStartCurrent"))
        val grant=f.grant(f.target(0).copy(context=f.stage+":"+"c".repeat(32)))
        assertTrue(view(done.data,done.queue,grant).getBoolean("canStartCurrent"))
        val next=ProjectStageFieldDrafts.restart(f.storage(),requireNotNull(grant.target),done.data,grant,f.evidence(done.data,done.queue,grant),f.token(done.data,done.queue,grant),f.request,grant.seed(),false)
        assertEquals("done",ProjectStageFieldDrafts.historyItem(next.data,next.archiveId,next.data.getJSONObject("archives").getJSONObject(next.archiveId),requireNotNull(next.archive)).getString("status"))
    }
    @Test fun kindIsBoundThroughDraftQueueReceiptArchiveAndSavedLocator() {
        val source=f.raw();val pending=f.pending(source)
        for(kind in listOf("activity","check")) {
            val target=f.target(kind=kind)
            assertThrows(Exception::class.java){ProjectStageFieldDrafts.document(f.owner,f.menu,target,pending.data)}
            assertThrows(Exception::class.java){ProjectStageFieldDrafts.original(pending.data,f.copy(pending.row).apply {getJSONObject("input").getJSONObject("target").put("kind",kind)})}
            assertThrows(Exception::class.java){ProjectStageFieldDrafts.save(f.storage(target),target,source,f.grant(target),f.evidence(source),f.token(source),f.values("done"))}
        }
        var queue=JSONObject().put("version",9).put("contactDraft",JSONObject().put("name","Other unfinished form"))
        for(kind in listOf("work","activity","check"))queue=ProjectStageFieldDrafts.retain(queue,f.project,f.stage,kind,0)
        assertEquals(3,queue.getJSONObject("projectStageFieldSources").length());assertEquals(12L,queue.getLong("version"));assertEquals("Other unfinished form",queue.getJSONObject("contactDraft").getString("name"))
        assertSame(queue,ProjectStageFieldDrafts.retain(queue,f.project,f.stage,"work",0));assertTrue(ProjectStageFieldDrafts.available(queue))
    }
}
