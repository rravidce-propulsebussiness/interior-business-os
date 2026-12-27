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
class ProjectDailyReportCancellationTest {
    private val f=DailyReportFixture
    private fun cancel(data:JSONObject,queue:JSONObject,index:JSONObject=f.inventory(),operation:String=f.operation):ProjectDailyReportCancellation.Plan {
        val row=ProjectDailyReportDrafts.rows(queue).single {it.getString("key")==operation};val stamps=f.stamps(data,true,operation)
        val proof=ProjectDailyReportCancellation.inspect(data,row,stamps)
        return ProjectDailyReportCancellation.cancel(data,index,queue,operation,proof.getString("token"),f.request,stamps)
    }
    @Test fun cancellationArchivesCompleteRawOriginalBeforeRemovingOnlyItsNeverDispatchedAction() {
        val pending=f.pending();val other=JSONObject().put("key",f.third).put("kind","quote").put("state","pending").put("input",JSONObject().put("raw","Other quotation"))
        pending.queue.getJSONArray("rows").put(other);pending.queue.put("rawContact",JSONObject().put("name","Another retained form"))
        val before=pending.data.toString();val queueBefore=pending.queue.toString();val plan=cancel(pending.data,pending.queue)
        assertEquals("cancelled",plan.reply.getString("status"));assertFalse(plan.reply.getBoolean("canCancel"));assertEquals(f.request,plan.reply.getString("cancellation"));assertEquals(plan.archiveId,plan.reply.getString("archive"))
        assertFalse(plan.data.has("slot"));assertEquals(other.toString(),plan.queue.getJSONArray("rows").getJSONObject(0).toString())
        assertEquals("Another retained form",plan.queue.getJSONObject("rawContact").getString("name"));assertEquals(before,pending.data.toString());assertEquals(queueBefore,pending.queue.toString())
        assertEquals(pending.data.getJSONObject("slot").toString(),plan.archive.getString("raw"));assertEquals(pending.row.toString(),plan.archive.getJSONObject("cancellation").getString("queueRaw"))
        assertEquals(f.values().toString(),plan.reply.getJSONObject("values").toString());assertTrue(ProjectDailyReportCancellation.retired(plan.queue,f.operation))
        assertEquals(plan.reply.toString(),ProjectDailyReportCancellation.terminal(plan.data,plan.index,plan.queue,f.operation,plan.archive).toString())
    }
    @Test fun oldChildCancellationPreservesTheNewRawFormAndRetainsExactHistoryIdentity() {
        val pending=f.pending();val next=f.next(pending.data,pending.queue);val child=requireNotNull(next.child)
        val current=f.raw(f.values().put("completed_work","A new unfinished daily report"),data=next.data);val before=current.toString();val token=f.token(current)
        val plan=cancel(child,pending.queue,next.index)
        assertEquals(before,current.toString());assertEquals(token,f.token(current));assertEquals(plan.archiveId,plan.index.getJSONObject("entries").getJSONObject(f.operation).getString("cancelled"))
        assertEquals(child.getJSONObject("retained").toString(),plan.data.getJSONObject("retained").toString())
        assertEquals("cancelled",ProjectDailyReportCancellation.terminal(plan.data,plan.index,plan.queue,f.operation,plan.archive).getString("status"))
        assertThrows(Exception::class.java){ProjectDailyReportDrafts.child(current,plan.index,f.operation,plan.data)}
        assertThrows(Exception::class.java){f.pending(current,plan.index,plan.queue,operation=f.operation)}
        val second=f.pending(current,plan.index,plan.queue,operation=f.second)
        assertEquals(f.second,second.row.getString("key"));assertEquals("A new unfinished daily report",second.row.getJSONObject("input").getJSONObject("values").getString("completed_work"))
    }
    @Test fun lostCancellationReplyRemainsReadableAfterNewReportsAndSourceGenerationChanges() {
        val pending=f.pending();val plan=cancel(pending.data,pending.queue)
        val current=f.raw(f.values().put("worker_count","9"),grant=f.grant(f.target(f.second)),data=plan.data)
        val next=f.pending(current,plan.index,plan.queue,grant=f.grant(f.target(f.second)),operation=f.second)
        val another=f.next(next.data,next.queue,plan.index,grant=f.grant(f.target(f.second)),request=f.third)
        val restored=ProjectDailyReportCancellation.terminal(another.data,another.index,next.queue,f.operation,plan.archive)
        assertEquals(plan.reply.toString(),restored.toString());assertEquals(f.values().toString(),restored.getJSONObject("values").toString())
        assertEquals(f.operation,restored.getString("key"));assertEquals(f.context,restored.getJSONObject("target").getString("context"))
        val old=ProjectDailyReportDrafts.archived(another.data,f.base,plan.archiveId,another.data.getJSONObject("archives").getJSONObject(plan.archiveId),plan.archive)
        val item=ProjectDailyReportDrafts.historyItem(old,plan.archiveId,"cancelled")
        assertEquals(f.operation,item.getString("submissionId"));assertTrue(item.isNull("receipt"));assertEquals("cancelled",item.getString("status"))
    }
    @Test fun onlyExactNativePredispatchHoldCanCancelAnyUnknownAttemptMarkerKeepsTheOriginal() {
        val pending=f.pending();val held=ProjectDailyReportDrafts.claim(pending.data,pending.queue,f.operation,f.claim,f.grant(submit=false))
        assertTrue(ProjectDailyReportCancellation.neverDispatched(held.data,held.row))
        for(field in listOf("claim","receipt","remote","attempt","receiptVersion","dispatched","recovery")) {
            assertFalse(ProjectDailyReportCancellation.neverDispatched(held.data,f.copy(held.row).put(field,JSONObject.NULL)))
            assertFalse(ProjectDailyReportCancellation.neverDispatched(f.copy(held.data).apply {getJSONObject("slot").getJSONObject("submission").put(field,JSONObject.NULL)},held.row))
        }
        for(row in listOf(f.copy(held.row).put("error","Unknown delivery"),f.copy(pending.row).put("error",ProjectDailyReportDrafts.UNSENT_REVIEW_MESSAGE),
            f.copy(held.row).put("created",0),f.copy(held.row).put("created",1.5),f.copy(held.row).apply {getJSONObject("projectDailyReport").put("receiptVersion",JSONObject.NULL)}))
            assertFalse(runCatching {ProjectDailyReportCancellation.inspect(held.data,row,f.stamps(held.data,true)).getBoolean("canCancel")}.getOrDefault(false))
    }
    @Test fun attemptedUnknownAndAcknowledgedReportsCannotBeCancelledOrGivenANewSubmission() {
        val pending=f.pending();val sent=ProjectDailyReportDrafts.claim(pending.data,pending.queue,f.operation,f.claim,f.grant())
        val review=ProjectDailyReportDrafts.resolve(sent.data,sent.queue,f.operation,f.claim,JSONObject());val done=ProjectDailyReportDrafts.resolve(sent.data,sent.queue,f.operation,f.claim,f.receipt())
        for(result in listOf(sent,review,done)) {
            val proof=ProjectDailyReportCancellation.inspect(result.data,result.row,f.stamps(result.data,true));assertFalse(proof.getBoolean("canCancel"))
            assertThrows(Exception::class.java){ProjectDailyReportCancellation.cancel(result.data,f.inventory(),result.queue,f.operation,proof.getString("token"),f.request,f.stamps(result.data,true))}
        }
        val held=ProjectDailyReportDrafts.claim(pending.data,pending.queue,f.operation,f.claim,f.grant(submit=false));val plan=cancel(held.data,held.queue)
        assertThrows(Exception::class.java){f.pending(f.raw(),plan.index,plan.queue,operation=f.operation)}
    }
    @Test fun cancellationTokenPinsCurrentReadGrantIndexSourceQueueFutureChildAndAbsentArchive() {
        val pending=f.pending();val stamps=f.stamps(pending.data,true);val proof=ProjectDailyReportCancellation.inspect(pending.data,pending.row,stamps).getString("token")
        for(key in stamps.keys)assertThrows(Exception::class.java){
            ProjectDailyReportCancellation.cancel(pending.data,f.inventory(),pending.queue,f.operation,proof,f.request,stamps+mapOf(key to "f".repeat(64)))
        }
        for(key in stamps.keys)assertThrows(Exception::class.java){ProjectDailyReportCancellation.inspect(pending.data,pending.row,stamps-key)}
        val changed=f.copy(pending.data).apply {getJSONObject("slot").getJSONObject("values").put("worker_count","7")}
        assertThrows(Exception::class.java){ProjectDailyReportCancellation.inspect(changed,pending.row,f.stamps(changed,true))}
    }
    @Test fun tamperedArchiveCannotChangeOriginalQueueOrSourceIndexAndBecomeTerminalProof() {
        val pending=f.pending();val next=f.next(pending.data,pending.queue);val child=requireNotNull(next.child);val plan=cancel(child,pending.queue,next.index)
        for(archive in listOf(f.copy(plan.archive).put("owner",f.context+":"+f.owner.substringAfter(':')),
            f.copy(plan.archive).put("raw",f.copy(child.getJSONObject("slot")).apply {getJSONObject("values").put("worker_count","8")}.toString()),
            f.copy(plan.archive).apply {getJSONObject("cancellation").put("queueRaw",f.copy(pending.row).put("claim",f.claim).toString())},
            f.copy(plan.archive).apply {getJSONObject("cancellation").getJSONObject("sourceMetadata").getJSONObject("retained").put("epoch",f.third)}))
            assertThrows(Exception::class.java){ProjectDailyReportCancellation.terminal(plan.data,plan.index,plan.queue,f.operation,archive)}
        val wrongIndex=f.copy(plan.index).apply {getJSONObject("entries").getJSONObject(f.operation).put("cancelled","f".repeat(64))}
        assertThrows(Exception::class.java){ProjectDailyReportCancellation.terminal(plan.data,wrongIndex,plan.queue,f.operation,plan.archive)}
        val restoredQueue=f.copy(plan.queue).put("rows",JSONArray().put(pending.row))
        assertThrows(Exception::class.java){ProjectDailyReportCancellation.terminal(plan.data,plan.index,restoredQueue,f.operation,plan.archive)}
    }
}
