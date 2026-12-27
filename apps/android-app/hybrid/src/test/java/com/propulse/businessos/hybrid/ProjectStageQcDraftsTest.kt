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
class ProjectStageQcDraftsTest {
    private val f=QcFixture
    private fun view(data:JSONObject,queue:JSONObject=JSONObject(),grant:ProjectStageQcSources.Grant=f.grant(),file:JSONObject?=null)=ProjectStageQcDrafts.view(f.storage(),data,grant,f.evidence(data,queue,grant),file)
    private fun sending(data:JSONObject=f.raw(),file:JSONObject?=null):ProjectStageQcDrafts.Transition {
        val pending=f.pending(data,file);return ProjectStageQcDrafts.claim(pending.data,pending.queue,f.operation,f.claim,f.grant(),file)
    }
    @Test fun readingNeverSeedsAnOnsiteConfirmationOrDecisionAndRawNotesRemainExact() {
        val empty=f.empty();val before=empty.toString();val shown=view(empty)
        assertTrue(shown.isNull("values"));assertEquals(ProjectStageQcSources.seed().toString(),shown.getJSONObject("currentValues").toString());assertFalse(shown.getBoolean("canSubmit"));assertTrue(shown.getBoolean("canSave"));assertTrue(shown.getBoolean("canUpload"))
        assertEquals(before,empty.toString())
        for(notes in listOf("  保留 😀\n\t  ","x".repeat(16000),"retained\u0000observation")) {
            val raw=f.raw(f.values().put("notes",notes).put("decision","").put("onsite",false))
            assertEquals(notes,view(raw).getJSONObject("values").getString("notes"));assertFalse(view(raw).getBoolean("canSubmit"))
        }
        for(notes in listOf("x".repeat(16001),"unpaired\uD800"))assertThrows(Exception::class.java){f.raw(f.values().put("notes",notes))}
    }
    @Test fun canonicalNotesTrimOnlyAsciiSpacesAndNeverRewriteTheRetainedRawText() {
        val raw=f.raw(f.values().put("notes","  \t 保留 😀\n  "));val input=ProjectStageQcCommands.derive(f.target(),raw.getJSONObject("slot").getJSONObject("values"))
        assertEquals("\t 保留 😀\n",input.getJSONObject("values").getString("notes"));assertEquals("  \t 保留 😀\n  ",raw.getJSONObject("slot").getJSONObject("values").getString("notes"))
        assertTrue(view(raw).getBoolean("canSubmit"))
        for(values in listOf(f.values().put("decision",""),f.values().put("onsite",false),f.values(null),f.values().put("notes","x".repeat(2001)),f.values().put("notes","a\u0000b")))assertFalse(view(f.raw(values)).getBoolean("canSubmit"))
        assertEquals("😀".repeat(2000),ProjectStageQcCommands.derive(f.target(),f.values().put("notes","  "+"😀".repeat(2000)+"  ")).getJSONObject("values").getString("notes"))
        assertThrows(Exception::class.java){ProjectStageQcCommands.derive(f.target().copy(fieldStatus="failed"),f.values())}
    }
    @Test fun latestRawRevisionProtectsAnEditThatReturnsToAnEarlierValue() {
        val a=f.raw(f.values().put("notes","A"));val tokenA=f.token(a)
        val b=ProjectStageQcDrafts.save(f.storage(),f.target(),a,f.grant(),f.evidence(a),tokenA,f.values().put("notes","B"))
        val a2=ProjectStageQcDrafts.save(f.storage(),f.target(),b,f.grant(),f.evidence(b),f.token(b),f.values().put("notes","A"))
        assertNotEquals(tokenA,f.token(a2));assertThrows(Exception::class.java){ProjectStageQcDrafts.save(f.storage(),f.target(),a2,f.grant(),f.evidence(a2),tokenA,f.values().put("notes","late B"))}
        assertEquals("A",view(a2).getJSONObject("values").getString("notes"))
    }
    @Test fun uploadSubmissionRequiresTheSameSealedBytesAndGenericSaveCannotInventOrReplaceAnImport() {
        val partial=f.imported(complete=false);val descriptor=ProjectStageQcFiles.descriptor(partial.manifest)
        assertFalse(view(partial.data,file=descriptor).getBoolean("canSubmit"));assertTrue(view(partial.data,file=descriptor).getBoolean("canUpload"))
        assertThrows(Exception::class.java){f.pending(partial.data,descriptor)}
        assertThrows(Exception::class.java){f.raw(partial.data.getJSONObject("slot").getJSONObject("values"))}
        val complete=f.imported();val ready=ProjectStageQcFiles.descriptor(complete.manifest);assertTrue(view(complete.data,file=ready).getBoolean("canSubmit"))
        val bad=f.copy(ready).apply {getJSONObject("photo").put("sha256","c".repeat(64))};assertThrows(Exception::class.java){view(complete.data,file=bad)}
        val pending=f.pending(complete.data,ready);assertFalse(pending.row.has("file"));assertEquals(ready.toString(),pending.row.getJSONObject("projectStageQc").getJSONObject("attachment").toString())
        assertEquals(ready.toString(),view(pending.data,pending.queue).getJSONObject("attachment").toString());assertFalse(view(pending.data,pending.queue).getBoolean("canUpload"))
        val cleared=ProjectStageQcDrafts.save(f.storage(),f.target(),complete.data,f.grant(),f.evidence(complete.data),f.token(complete.data),ProjectStageQcSources.seed(),ready)
        assertTrue(view(cleared).isNull("attachment"));assertFalse(cleared.getJSONObject("slot").has("attachment"));assertTrue(complete.manifest.getBoolean("complete"))
    }
    @Test fun photoOrFieldWithdrawalRetainsTheOriginalAndOnlyExplicitBlankRestartArchivesIt() {
        val raw=f.raw();val original=raw.toString()
        for(grant in listOf(f.grant(f.target(4)),f.grant().copy(photos=emptyList()),f.grant().copy(decisions=setOf("failed")),f.grant(f.target(0).copy(context=f.stage+":"+"c".repeat(32))))) {
            val shown=view(raw,grant=grant);assertTrue(shown.getBoolean("conflict"));assertFalse(shown.getBoolean("canSave"));assertTrue(shown.getBoolean("canStartFresh"))
            val next=ProjectStageQcDrafts.restart(f.storage(),requireNotNull(grant.target),raw,grant,f.evidence(raw,grant=grant),f.token(raw,grant=grant),f.request,ProjectStageQcSources.seed(),true)
            assertEquals(ProjectStageQcSources.seed().toString(),next.data.getJSONObject("slot").getJSONObject("values").toString())
            val history=ProjectStageQcDrafts.historyItem(next.data,next.archiveId,next.data.getJSONObject("archives").getJSONObject(next.archiveId),requireNotNull(next.archive))
            assertEquals(f.values().toString(),history.getJSONObject("values").toString());assertTrue(history.isNull("attachment"));assertEquals(original,raw.toString())
            assertTrue(ProjectStageQcDrafts.restart(f.storage(),requireNotNull(grant.target),next.data,grant,f.evidence(raw,grant=grant),f.token(raw,grant=grant),f.request,ProjectStageQcSources.seed(),true).already)
        }
        val absent=f.grant().copy(target=null,submit=false,upload=false,decisions=emptySet(),photos=emptyList());val detached=view(raw,grant=absent)
        assertTrue(detached.isNull("currentTarget"));assertEquals(0,detached.getJSONArray("photos").length());assertEquals(0,detached.getJSONArray("decisions").length())
        for(flag in listOf("canSave","canSubmit","canUpload","canStartCurrent","canStartFresh"))assertFalse(detached.getBoolean(flag))
        assertThrows(Exception::class.java){view(f.empty(),grant=absent)}
    }
    @Test fun duplicateSubmitUsesTheSameFrozenRawAndCanonicalCommandWithoutASecondUuid() {
        val pending=f.pending();val marker=pending.data.getJSONObject("slot").getJSONObject("submission");val absent=f.grant().copy(target=null,submit=false)
        val duplicate=ProjectStageQcDrafts.submit(f.storage(),f.target(),pending.data,absent,marker.getString("sourceToken"),f.operation,pending.queue)
        assertTrue(duplicate.already);assertEquals(pending.queue.toString(),duplicate.queue.toString());assertEquals(1,duplicate.queue.getJSONArray("rows").length())
        assertEquals(f.values().getString("notes"),pending.data.getJSONObject("slot").getJSONObject("values").getString("notes"))
        assertEquals(f.values().getString("notes").trim(' '),pending.row.getJSONObject("input").getJSONObject("values").getString("notes"))
        assertThrows(Exception::class.java){ProjectStageQcDrafts.submit(f.storage(),f.target(),pending.data,f.grant(),marker.getString("sourceToken"),f.request,pending.queue)}
        assertThrows(Exception::class.java){ProjectStageQcDrafts.save(f.storage(),f.target(),pending.data,f.grant(),f.evidence(pending.data,pending.queue),f.token(pending.data,pending.queue),ProjectStageQcSources.seed())}
    }
    @Test fun predispatchFieldPhotoPermissionOrByteLossCreatesOnlyAnExplicitCancellableHold() {
        val complete=f.imported();val descriptor=ProjectStageQcFiles.descriptor(complete.manifest);val pending=f.pending(complete.data,descriptor)
        for((grant,file) in listOf(f.grant(f.target(4)) to descriptor,f.grant().copy(upload=false) to descriptor,f.grant().copy(submit=false) to descriptor,
            f.grant().copy(target=null) to descriptor,f.grant().copy(decisions=setOf("failed")) to descriptor,f.grant() to null)) {
            val held=ProjectStageQcDrafts.claim(pending.data,pending.queue,f.operation,f.claim,grant,file)
            assertFalse(held.claimed);assertEquals("review",held.row.getString("state"));assertFalse(held.row.has("claim"));assertFalse(held.row.getJSONObject("projectStageQc").has("receiptVersion"))
            assertTrue(ProjectStageQcCancellation.neverDispatched(held.data,held.row));assertFalse(ProjectStageQcDrafts.receiptReady(held.row))
            assertEquals(pending.row.getJSONObject("input").toString(),held.row.getJSONObject("input").toString())
        }
        val existing=f.pending();val removed=ProjectStageQcDrafts.claim(existing.data,existing.queue,f.operation,f.claim,f.grant().copy(photos=emptyList()))
        assertFalse(removed.claimed);assertTrue(ProjectStageQcCancellation.neverDispatched(removed.data,removed.row))
    }
    @Test fun attemptsRemainLookupOnlyAndReceiptMissesNeverChangeRawBytesOrReopenUpload() {
        val complete=f.imported();val sent=sending(complete.data,ProjectStageQcFiles.descriptor(complete.manifest));assertTrue(sent.claimed)
        val uncertain=ProjectStageQcDrafts.resolve(sent.data,sent.queue,f.operation,f.claim,JSONObject().put("message","Response lost"));assertEquals("review",uncertain.row.getString("state"))
        assertFalse(ProjectStageQcCancellation.neverDispatched(uncertain.data,uncertain.row));assertFalse(DocumentSync.ready(uncertain.row));assertTrue(ProjectStageQcDrafts.receiptReady(uncertain.row))
        assertThrows(Exception::class.java){ProjectStageQcDrafts.claim(uncertain.data,uncertain.queue,f.operation,f.request,f.grant())}
        val stamps=f.stamps(uncertain.data);val ticket=ProjectStageQcDrafts.prepareReceipt(uncertain.data,uncertain.queue,f.operation,stamps)
        val miss=ProjectStageQcDrafts.reconcile(uncertain.data,uncertain.queue,f.operation,ticket.getString("receiptProof"),JSONObject(),stamps)
        assertFalse(miss.acknowledged);assertEquals(uncertain.data.toString(),miss.data.toString());assertEquals(uncertain.queue.toString(),miss.queue.toString())
        assertThrows(Exception::class.java){ProjectStageQcDrafts.reconcile(uncertain.data,uncertain.queue,f.operation,ticket.getString("receiptProof"),f.receipt(complete.data),stamps+mapOf(f.moduleKey to "f".repeat(64)))}
        // No file contents or current write grant are needed for exact receipt adoption.
        val done=ProjectStageQcDrafts.reconcile(uncertain.data,uncertain.queue,f.operation,ticket.getString("receiptProof"),f.receipt(complete.data),stamps)
        assertTrue(done.acknowledged);assertEquals(3L,done.data.getLong("acknowledgedVersion"));assertEquals("done",view(done.data,done.queue,f.grant().copy(target=null)).getString("status"))
        assertEquals(complete.data.getJSONObject("slot").getJSONObject("values").toString(),view(done.data,done.queue).getJSONObject("values").toString())
    }
    @Test fun exactReceiptMatchesOriginalPhotoIdentityCanonicalNotesAndFailedReworkDecision() {
        val pending=f.pending();val receipt=f.receipt();assertTrue(ProjectStageQcCommands.receipt(pending.row.getJSONObject("input"),f.operation,receipt))
        for(bad in listOf(f.copy(receipt).put("reworkRequired",true),f.copy(receipt).put("photoId",f.request),f.copy(receipt).put("index",1),f.copy(receipt).put("submissionId",f.request),
            f.copy(receipt).put("extra",true),f.copy(receipt).apply {getJSONObject("values").put("notes",f.values().getString("notes"))},
            f.copy(receipt).apply {getJSONObject("target").put("version",4)},f.copy(receipt).apply {getJSONObject("values").getJSONObject("photo").put("generation",f.request)}))
            assertFalse(ProjectStageQcCommands.receipt(pending.row.getJSONObject("input"),f.operation,bad))
        val failed=f.raw(f.values().put("decision","failed"));val input=ProjectStageQcCommands.derive(f.target(),failed.getJSONObject("slot").getJSONObject("values"))
        assertTrue(ProjectStageQcCommands.receipt(input,f.operation,f.receipt(failed)));assertFalse(ProjectStageQcCommands.receipt(input,f.operation,f.receipt(failed).put("reworkRequired",false)))
        assertEquals("project-stage-qc",ProjectStageQcCommands.envelope(f.owner,input,f.operation,false).getString("kind"));assertEquals("project-stage-qc-receipt",ProjectStageQcCommands.envelope(f.owner,input,f.operation,true).getString("kind"))
    }
    @Test fun acknowledgedEvidenceArchivesOnExplicitBlankReviewOfANewerOrRecreatedSource() {
        val imported=f.imported();val sent=sending(imported.data,ProjectStageQcFiles.descriptor(imported.manifest));val done=ProjectStageQcDrafts.resolve(sent.data,sent.queue,f.operation,f.claim,f.receipt(imported.data))
        assertFalse(view(done.data,done.queue).getBoolean("canStartCurrent"))
        for(current in listOf(f.target(7),f.target(0).copy(context=f.stage+":"+"c".repeat(32)))) {
            val grant=f.grant(current);val evidence=f.evidence(done.data,done.queue,grant);val token=f.token(done.data,done.queue,grant)
            assertTrue(view(done.data,done.queue,grant).getBoolean("canStartCurrent"))
            val next=ProjectStageQcDrafts.restart(f.storage(),current,done.data,grant,evidence,token,f.request,ProjectStageQcSources.seed(),false)
            val item=ProjectStageQcDrafts.historyItem(next.data,next.archiveId,next.data.getJSONObject("archives").getJSONObject(next.archiveId),requireNotNull(next.archive))
            assertEquals("done",item.getString("status"));assertEquals(ProjectStageQcFiles.descriptor(imported.manifest).toString(),item.getJSONObject("attachment").toString())
            assertEquals(ProjectStageQcSources.seed().toString(),view(next.data,done.queue,grant).getJSONObject("values").toString());assertTrue(view(next.data,done.queue,grant).isNull("attachment"))
        }
    }
    @Test fun receiptSelectionAndGenericCleanupNeverRearmAttemptedOrCancellableHolds() {
        val pending=f.pending();val sent=sending();val held=ProjectStageQcDrafts.claim(pending.data,pending.queue,f.operation,f.claim,f.grant().copy(submit=false))
        val candidates=DocumentSync.receiptCandidates(JSONArray().put(held.row).put(f.copy(sent.row).put("key",f.request)))
        assertEquals(1,candidates.size);assertEquals(f.request,candidates[0].getString("key"))
        for(row in listOf(sent.row,held.row))for(bundled in listOf(true,false))assertThrows(Exception::class.java){ProjectStageQcCommands.merge(JSONArray().put(row),JSONArray().put(f.copy(row).put("state","pending")),{true},bundled)}
    }
    @Test fun locatorKeepsDeletedCheckHistoryDiscoverableWithoutRequiringAnActiveSlot() {
        val original=JSONObject().put("version",9).put("contactDraft",JSONObject().put("name","Retained"));val saved=ProjectStageQcDrafts.retain(original,f.project,f.stage,0)
        assertTrue(ProjectStageQcDrafts.available(saved));assertFalse(original.has("projectStageQcSources"));assertEquals(10L,saved.getLong("version"))
        assertEquals("Retained",saved.getJSONObject("contactDraft").getString("name"));assertSame(saved,ProjectStageQcDrafts.retain(saved,f.project,f.stage,0))
        val entries=JSONObject();repeat(1000){i->entries.put("${f.project}:${f.stage}:$i",JSONObject().put("projectId",f.project).put("stageId",f.stage).put("index",i))}
        assertThrows(Exception::class.java){ProjectStageQcDrafts.retain(JSONObject().put("projectStageQcSources",entries),f.project,f.request,0)}
    }
}
