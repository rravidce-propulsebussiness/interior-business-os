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
class ProjectDailyReportDraftsTest {
    private val f=DailyReportFixture
    private fun view(data:JSONObject,queue:JSONObject=JSONObject(),index:JSONObject=f.inventory(),grant:ProjectDailyReportSources.Grant=f.grant(),independent:(JSONObject)->Boolean={false})=
        ProjectDailyReportDrafts.view(f.base,data,index,queue,grant,independent)
    private fun sending(pending:ProjectDailyReportDrafts.Submission=f.pending())=
        ProjectDailyReportDrafts.claim(pending.data,pending.queue,f.operation,f.claim,f.grant())
    private fun uncertain():ProjectDailyReportDrafts.Transition {
        val sent=sending();return ProjectDailyReportDrafts.resolve(sent.data,sent.queue,f.operation,f.claim,JSONObject().put("message","Response lost"))
    }
    @Test fun readingSeedsNoStoredFormAndDateAgingNeverErasesRawObservations() {
        val empty=f.empty();val original=empty.toString();val shown=view(empty)
        assertTrue(shown.isNull("values"));assertTrue(shown.getBoolean("canSave"));assertFalse(shown.getBoolean("canSubmit"));assertEquals(original,empty.toString())
        assertEquals(f.policy().today,shown.getJSONObject("currentValues").getString("report_date"));assertEquals("0",shown.getJSONObject("currentValues").getString("worker_count"))
        val raw=f.raw();val later=f.grant(policy=f.policy("2027-01-20"));val aged=view(raw,grant=later)
        assertTrue(aged.getBoolean("canSave"));assertFalse(aged.getBoolean("canSubmit"));assertFalse(aged.getBoolean("canStartFresh"))
        assertEquals(f.values().toString(),aged.getJSONObject("values").toString());assertEquals(f.token(raw),f.token(raw,later))
        val invalid=f.raw(f.values().put("report_date","2026-").put("worker_count","+").put("checks_done","Long 😀 "+"x".repeat(12000)))
        assertFalse(view(invalid).getBoolean("canSubmit"));assertTrue(view(invalid).getBoolean("canSave"))
        val absent=f.grant(target=null,submit=false);val detached=view(raw,grant=absent)
        assertTrue(detached.isNull("currentTarget"));assertEquals(f.policy().json().toString(),detached.getJSONObject("policy").toString())
        for(flag in listOf("canSave","canSubmit","canStartCurrent","canStartFresh"))assertFalse(detached.getBoolean(flag))
        assertThrows(Exception::class.java){view(empty,grant=absent)}
    }
    @Test fun latestRawEpochProtectsAnEditReturningToTheEarlierValue() {
        val a=f.raw(f.values().put("blockers","A"));val token=f.token(a)
        val b=f.raw(f.values().put("blockers","B"),data=a);val a2=f.raw(f.values().put("blockers","A"),data=b)
        assertNotEquals(token,f.token(a2));assertEquals("A",view(a2).getJSONObject("values").getString("blockers"))
        assertThrows(Exception::class.java){ProjectDailyReportDrafts.save(f.base,a2,f.grant(),token,f.target(),f.values().put("blockers","late B"))}
        assertEquals(f.token(a2),f.token(a2,f.grant().copy(title="A display-only rename")))
    }
    @Test fun stableSubmitRetainsAllEightStringsAndCannotCreateADuplicateUuid() {
        val pending=f.pending();val value=pending.data.getJSONObject("slot");val original=value.getJSONObject("values")
        assertEquals(f.values().toString(),original.toString());assertEquals(original.toString(),pending.row.getJSONObject("input").getJSONObject("values").toString())
        val duplicate=ProjectDailyReportDrafts.submit(f.base,pending.data,f.inventory(),pending.queue,f.grant(target=null,submit=false),
            value.getJSONObject("submission").getString("sourceToken"),f.target(),f.operation)
        assertTrue(duplicate.already);assertEquals(1,duplicate.queue.getJSONArray("rows").length());assertEquals(pending.queue.toString(),duplicate.queue.toString())
        assertThrows(Exception::class.java){ProjectDailyReportDrafts.submit(f.base,pending.data,f.inventory(),pending.queue,f.grant(),f.token(pending.data),f.target(),f.second)}
        assertThrows(Exception::class.java){f.raw(f.values(),data=pending.data)}
        assertTrue(ProjectDailyReportCancellation.neverDispatched(pending.data,pending.row));assertTrue(ProjectDailyReportDrafts.independentOriginal(pending.data,pending.row))
    }
    @Test fun anotherReportCanStartBeforeAcknowledgementWithoutMovingOrRearmingItsQueueRow() {
        val pending=f.pending();val sent=sending(pending);val review=uncertain();val done=ProjectDailyReportDrafts.resolve(sent.data,sent.queue,f.operation,f.claim,f.receipt())
        for((data,queue,status) in listOf(Triple(pending.data,pending.queue,"pending"),Triple(sent.data,sent.queue,"sending"),Triple(review.data,review.queue,"review"),Triple(done.data,done.queue,"done"))) {
            val oldData=data.toString();val oldQueue=queue.toString();assertTrue(view(data,queue).getBoolean("canStartCurrent"))
            val next=f.next(data,queue);val child=requireNotNull(next.child)
            assertEquals(status,child.getJSONObject("slot").getJSONObject("submission").getString("phase"))
            assertEquals(f.values().toString(),child.getJSONObject("slot").getJSONObject("values").toString())
            assertEquals(data.getJSONObject("slot").toString(),child.getJSONObject("slot").toString());assertEquals(oldData,data.toString());assertEquals(oldQueue,queue.toString())
            assertEquals(ProjectDailyReportCommands.seed(f.policy()).toString(),view(next.data,queue,next.index).getJSONObject("values").toString())
            assertFalse(next.data.getJSONObject("slot").has("submission"));assertFalse(view(child,queue,next.index).getBoolean("canSave"))
            assertEquals(child.toString(),ProjectDailyReportDrafts.child(next.data,next.index,f.operation,child).toString());assertTrue(ProjectDailyReportDrafts.own(child,queue))
        }
    }
    @Test fun lostStartAcknowledgementReusesTheSameIndependentChildAndNeverOverwritesNewRawText() {
        val pending=f.pending();val token=f.token(pending.data);val next=f.next(pending.data,pending.queue)
        val retry=ProjectDailyReportDrafts.start(f.base,next.data,next.index,pending.queue,f.grant(),token,f.target(),f.request,ProjectDailyReportCommands.seed(f.policy()),false)
        assertTrue(retry.already);assertEquals(f.operation,retry.operation);assertNull(retry.child);assertEquals(next.data.toString(),retry.data.toString())
        val edited=f.raw(f.values().put("completed_work","Second independent observations"),data=next.data)
        assertThrows(Exception::class.java){ProjectDailyReportDrafts.start(f.base,edited,next.index,pending.queue,f.grant(),token,f.target(),f.request,ProjectDailyReportCommands.seed(f.policy()),false)}
        assertThrows(Exception::class.java){ProjectDailyReportDrafts.start(f.base,next.data,next.index,pending.queue,f.grant(),token,f.target(),f.third,ProjectDailyReportCommands.seed(f.policy()),false)}
        assertEquals("Second independent observations",view(edited,pending.queue,next.index).getJSONObject("values").getString("completed_work"))
    }
    @Test fun twoIndependentPendingReportsAndAThirdRawFormRemainSeparatelyAddressed() {
        val first=f.pending();val secondForm=f.next(first.data,first.queue);val rawSecond=f.raw(f.values().put("worker_count","8").put("blockers","Second report"),data=secondForm.data)
        val documents=mutableMapOf(f.base to rawSecond,f.indexKey to secondForm.index,ProjectDailyReportDrafts.childKey(f.base,f.operation) to requireNotNull(secondForm.child))
        val proofs=ProjectDailyReportDrafts.independent(f.owner,f.menu,f.project,first.queue){f.snapshot(documents,it)}
        assertEquals(setOf(f.operation),proofs.ids)
        val second=f.pending(rawSecond,secondForm.index,first.queue,operation=f.second,independent=proofs::contains)
        assertEquals(2,second.queue.getJSONArray("rows").length());assertEquals(first.row.toString(),second.queue.getJSONArray("rows").getJSONObject(0).toString())
        val thirdForm=f.next(second.data,second.queue,secondForm.index,request=f.third);val rawThird=f.raw(f.values().put("completed_work","Current third observations"),data=thirdForm.data)
        documents[f.base]=rawThird;documents[f.indexKey]=thirdForm.index;documents[ProjectDailyReportDrafts.childKey(f.base,f.second)]=requireNotNull(thirdForm.child)
        val known=ProjectDailyReportDrafts.independent(f.owner,f.menu,f.project,second.queue){f.snapshot(documents,it)}
        assertEquals(setOf(f.operation,f.second),known.ids);assertTrue(view(rawThird,second.queue,thirdForm.index,independent=known::contains).getBoolean("canSubmit"))
        for(operation in listOf(f.operation,f.second)) {
            val source=ProjectDailyReportDrafts.locate(f.owner,f.menu,f.project,operation){f.snapshot(documents,it)}
            assertEquals(ProjectDailyReportDrafts.childKey(f.base,operation),source.storage);assertFalse(source.stamps.containsKey(f.base))
            val item=ProjectDailyReportDrafts.entry(source.data,operation,source.stamps)
            assertEquals(operation,item.getString("key"));assertEquals("pending",item.getString("status"));assertTrue(item.getString("token").matches(Regex("[a-f0-9]{64}")))
        }
        assertEquals("Current third observations",rawThird.getJSONObject("slot").getJSONObject("values").getString("completed_work"))
    }
    @Test fun anOlderChildReceiptUpdatesOnlyThatOriginalAndLeavesTheCurrentRawTokenValid() {
        val first=uncertain();val next=f.next(first.data,first.queue);val old=requireNotNull(next.child)
        val current=f.raw(f.values().put("completed_work","A newer raw daily report"),data=next.data);val token=f.token(current);val before=current.toString()
        val stamps=f.stamps(old);val ticket=ProjectDailyReportDrafts.prepareReceipt(old,first.queue,f.operation,stamps)
        val miss=ProjectDailyReportDrafts.reconcile(old,first.queue,f.operation,ticket.getString("receiptProof"),JSONObject(),stamps)
        assertFalse(miss.acknowledged);assertEquals(old.toString(),miss.data.toString());assertEquals(first.queue.toString(),miss.queue.toString())
        val done=ProjectDailyReportDrafts.reconcile(old,first.queue,f.operation,ticket.getString("receiptProof"),f.receipt(old),stamps)
        assertTrue(done.acknowledged);assertEquals("done",done.row.getString("state"));assertEquals(f.values().toString(),done.data.getJSONObject("slot").getJSONObject("values").toString())
        assertEquals(requireNotNull(next.child).getJSONObject("retained").toString(),done.data.getJSONObject("retained").toString())
        assertEquals(done.data.toString(),ProjectDailyReportDrafts.child(current,next.index,f.operation,done.data).toString())
        assertEquals(before,current.toString());assertEquals(token,f.token(current));assertEquals("draft",view(current,done.queue,next.index).getString("status"))
        val item=ProjectDailyReportDrafts.historyItem(done.data.getJSONObject("slot"),"b".repeat(64),"done")
        assertEquals(f.operation,item.getString("submissionId"));assertEquals(f.receipt(old).toString(),item.getJSONObject("receipt").toString())
    }
    @Test fun sourceIndexRetargetOrMissingChildFailsClosedRatherThanUsingTheCurrentForm() {
        val pending=f.pending();val next=f.next(pending.data,pending.queue);val old=requireNotNull(next.child);val childKey=ProjectDailyReportDrafts.childKey(f.base,f.operation)
        val documents=mapOf(f.base to next.data,f.indexKey to next.index,childKey to old)
        assertEquals(childKey,ProjectDailyReportDrafts.locate(f.owner,f.menu,f.project,f.operation){f.snapshot(documents,it)}.storage)
        for(changed in listOf(documents-childKey,documents+(childKey to f.copy(old).apply {getJSONObject("slot").getJSONObject("values").put("worker_count","9")}),
            documents+(f.indexKey to f.inventory()),documents+(f.base to old))) {
            val selected=if(changed[f.base]===old)null else f.operation
            assertThrows(Exception::class.java){ProjectDailyReportDrafts.locate(f.owner,f.menu,f.project,selected){f.snapshot(changed,it)}}
        }
        val withoutIndex=mapOf(f.base to pending.data);assertThrows(Exception::class.java){ProjectDailyReportDrafts.locate(f.owner,f.menu,f.project,null){f.snapshot(withoutIndex,it)}}
        val orphan=mapOf(f.base to pending.data,f.indexKey to f.inventory(),childKey to old)
        assertThrows(Exception::class.java){ProjectDailyReportDrafts.locate(f.owner,f.menu,f.project,f.operation){f.snapshot(orphan,it)}}
    }
    @Test fun independentProofRejectsUnknownAttemptFieldsOrAlteredEpochsButKeepsKnownUncertainty() {
        val pending=f.pending();val sent=sending();val review=uncertain()
        for((data,row) in listOf(pending.data to pending.row,sent.data to sent.row,review.data to review.row)) {
            assertTrue(ProjectDailyReportDrafts.independentOriginal(data,row))
            for(bad in listOf(f.copy(row).put("created",0),f.copy(row).put("created","123"),f.copy(row).put("dispatchStarted",false),
                f.copy(row).apply {getJSONObject("projectDailyReport").put("epoch",f.third)}))
                assertFalse(ProjectDailyReportDrafts.independentOriginal(data,bad))
        }
    }
    @Test fun newPhaseRequiresExplicitBlankRestartWhileAgedDatesStayEditableOnTheOriginal() {
        val raw=f.raw(f.values().put("report_date","unfinished").put("worker_count","+"));val changed=f.grant(f.target(f.second))
        val shown=view(raw,grant=changed);assertFalse(shown.getBoolean("canSave"));assertTrue(shown.getBoolean("canStartFresh"));assertFalse(shown.getBoolean("canStartCurrent"))
        val next=f.next(raw,JSONObject(),grant=changed,fresh=true);assertNull(next.child);assertEquals(0,next.index.getJSONObject("entries").length())
        val id=requireNotNull(next.archiveId);val archive=requireNotNull(next.archive)
        val old=ProjectDailyReportDrafts.archived(next.data,f.base,id,next.data.getJSONObject("archives").getJSONObject(id),archive)
        assertEquals(raw.getJSONObject("slot").toString(),old.toString());assertEquals(ProjectDailyReportCommands.seed(changed.policy).toString(),next.data.getJSONObject("slot").getJSONObject("values").toString())
        assertTrue(ProjectDailyReportDrafts.start(f.base,next.data,next.index,JSONObject(),changed,f.token(raw,changed),requireNotNull(changed.target),f.request,ProjectDailyReportCommands.seed(changed.policy),true).already)
        assertThrows(Exception::class.java){ProjectDailyReportDrafts.start(f.base,raw,f.inventory(),JSONObject(),changed,f.token(raw,changed),requireNotNull(changed.target),f.request,f.values(),true)}
    }
    @Test fun freshDispatchChecksDatePhaseAndPermissionWithoutInventingAnAttempt() {
        val pending=f.pending()
        for(grant in listOf(f.grant(submit=false),f.grant(target=null,submit=false),f.grant(f.target(f.second)),f.grant(policy=f.policy("2027-01-20")))) {
            val held=ProjectDailyReportDrafts.claim(pending.data,pending.queue,f.operation,f.claim,grant)
            assertFalse(held.claimed);assertEquals("review",held.row.getString("state"));assertEquals(ProjectDailyReportDrafts.UNSENT_REVIEW_MESSAGE,held.row.getString("error"))
            assertFalse(held.row.has("claim"));assertFalse(held.row.getJSONObject("projectDailyReport").has("receiptVersion"))
            assertTrue(ProjectDailyReportCancellation.neverDispatched(held.data,held.row));assertFalse(ProjectDailyReportDrafts.receiptReady(held.row));assertFalse(DocumentSync.ready(held.row))
            assertEquals(pending.row.getJSONObject("input").toString(),held.row.getJSONObject("input").toString())
        }
        val attempted=uncertain();assertTrue(ProjectDailyReportDrafts.receiptReady(attempted.row));assertFalse(ProjectDailyReportCancellation.neverDispatched(attempted.data,attempted.row))
        assertThrows(Exception::class.java){ProjectDailyReportDrafts.claim(attempted.data,attempted.queue,f.operation,f.third,f.grant())}
    }
    @Test fun receiptProofPinsSourceIndexQueueReadGrantsAndAnyFutureChildWithoutDependingOnTodaysWriteWindow() {
        val review=uncertain();val stamps=f.stamps(review.data);val proof=ProjectDailyReportDrafts.prepareReceipt(review.data,review.queue,f.operation,stamps).getString("receiptProof")
        assertTrue(stamps.containsKey(ProjectDailyReportDrafts.childKey(f.base,f.operation)));assertEquals("",stamps.getValue(ProjectDailyReportDrafts.childKey(f.base,f.operation)))
        for(key in stamps.keys)assertThrows(Exception::class.java){ProjectDailyReportDrafts.reconcile(review.data,review.queue,f.operation,proof,f.receipt(),stamps+mapOf(key to "f".repeat(64)))}
        assertThrows(Exception::class.java){ProjectDailyReportDrafts.prepareReceipt(review.data,review.queue,f.operation,stamps-f.indexKey)}
        val done=ProjectDailyReportDrafts.reconcile(review.data,review.queue,f.operation,proof,f.receipt(),stamps)
        val detached=view(done.data,done.queue,grant=f.grant(target=null,policy=f.policy("2027-01-20"),submit=false))
        assertEquals("done",detached.getString("status"));assertEquals(f.receipt().toString(),detached.getJSONObject("receipt").toString());assertFalse(detached.getBoolean("canSubmit"))
    }
    @Test fun workerBypassIsLimitedToNativeProvenIndependentReportsAndNeverDependentProjectActions() {
        val prior=uncertain();val next=f.next(prior.data,prior.queue);val old=requireNotNull(next.child);val current=f.raw(data=next.data)
        val documents=mapOf(f.base to current,f.indexKey to next.index,ProjectDailyReportDrafts.childKey(f.base,f.operation) to old)
        val proof=ProjectDailyReportDrafts.independent(f.owner,f.menu,f.project,prior.queue){f.snapshot(documents,it)}
        val pending=f.pending(current,next.index,prior.queue,operation=f.second,independent=proof::contains)
        assertNull(DocumentSync.next(pending.queue.getJSONArray("rows")));assertTrue(DocumentSync.hasPending(pending.queue.getJSONArray("rows")))
        val independent:Set<String> = setOf(f.operation,f.second)
        assertEquals(f.second,DocumentSync.nextIndependent(pending.queue.getJSONArray("rows"),independentReport={it.getString("key") in independent})!!.getString("key"))
        assertNull(DocumentSync.nextIndependent(pending.queue.getJSONArray("rows"),independentReport={it.getString("key")==f.second}))
        for(operation in listOf("report_add","site_report","stage_execution","stage_qc","work")) {
            val blocker=JSONObject().put("key",f.third).put("kind","site").put("state","review").put("input",JSONObject().put("projectId",f.project).put("operation",operation))
            val rows=JSONArray().put(pending.row).put(blocker).put(prior.row)
            assertNull(DocumentSync.nextIndependent(rows,independentReport={it.getString("key") in independent}))
            assertTrue(ProjectDailyReportCommands.held(JSONObject().put("rows",rows),f.project,f.second){it.getString("key") in independent})
        }
        val ordinary=JSONObject().put("key",f.third).put("kind","site").put("state","pending").put("input",JSONObject().put("projectId",f.project).put("operation","work").put("values",JSONObject().put("action","start")))
        assertNull(DocumentSync.nextIndependent(JSONArray().put(prior.row).put(ordinary),independentReport={it.getString("key")==f.operation}))
    }
    @Test fun genericBridgeAndCleanupNeverCreateMutateRearmOrAdoptDailyOrLegacyReceipts() {
        val pending=f.pending();val native=pending.row;val unmarked=f.copy(native).apply {remove("projectDailyReport")}
        val legacy=f.copy(unmarked).apply {getJSONObject("input").put("operation","report_add")}
        for(row in listOf(native,unmarked,legacy))for(bundled in listOf(true,false)) {
            assertThrows(Exception::class.java){CutlistLocalDrafts.merge(JSONArray(),JSONArray().put(row),{true},bundled)}
            assertThrows(Exception::class.java){ProjectDailyReportCommands.merge(JSONArray().put(row),JSONArray().put(f.copy(row).put("state","done")),{true},bundled)}
            assertEquals(row.toString(),ProjectDailyReportCommands.merge(JSONArray().put(row),JSONArray(),{true},bundled).getJSONObject(0).toString())
            assertThrows(Exception::class.java){DocumentSync.resolve(f.copy(row),f.receipt())}
        }
        val attempted=uncertain();for(bundled in listOf(true,false))assertThrows(Exception::class.java){
            ProjectDailyReportCommands.merge(JSONArray().put(attempted.row),JSONArray().put(f.copy(attempted.row).put("state","pending")),{true},bundled)
        }
    }
    @Test fun savedLocatorPreservesOtherWorkAndRetiredIndexCapacityStopsOnlyNewEntries() {
        val queue=JSONObject().put("version",7).put("rawContact","Kept contact");val retained=ProjectDailyReportDrafts.retain(queue,f.project)
        assertTrue(ProjectDailyReportDrafts.available(retained));assertEquals("Kept contact",retained.getString("rawContact"));assertEquals(8L,retained.getLong("version"));assertFalse(queue.has("projectDailyReportSources"))
        assertSame(retained,ProjectDailyReportDrafts.retain(retained,f.project))
        val pending=f.pending();val inventory=f.inventory();val entries=inventory.getJSONObject("entries")
        repeat(ProjectDailyReportDrafts.LIMIT){entries.put("retained-"+it,JSONObject())}
        assertFalse(view(pending.data,pending.queue,inventory).getBoolean("canStartCurrent"))
        assertThrows(Exception::class.java){f.next(pending.data,pending.queue,inventory)}
        val raw=f.raw();assertTrue(view(raw,pending.queue,inventory).getBoolean("canSave"))
    }
}
