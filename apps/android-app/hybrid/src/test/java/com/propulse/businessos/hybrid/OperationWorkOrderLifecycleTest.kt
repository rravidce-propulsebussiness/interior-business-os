package com.propulse.businessos.hybrid

import android.app.Application
import android.net.Uri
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
class OperationWorkOrderLifecycleTest {
    private val f=WorkOrderFixture
    private fun view(data:JSONObject,grant:OperationWorkOrderSources.Grant=f.grant(f.selected(data)))=OperationWorkOrderDrafts.view(f.storage(f.selected(data)),data,grant,OperationWorkOrderCommands.Evidence())
    @Test fun everyActionAcceptsTheSameSharedRawSourceAndExactReceipt() {
        for(operation in OperationWorkOrderSources.operations){val target=f.target(operation);val source=f.source(operation);OperationWorkOrderSources.source(source);OperationWorkOrderCommands.validateSubmission(target,f.values(operation),source,f.choices());assertTrue(OperationWorkOrderCommands.receipt(OperationWorkOrderCommands.derive(target,f.values(operation)),f.key,f.receipt(operation),source,f.owner))}
    }
    @Test fun partialDecimalUnicodeAndDateStayRawThroughSaveWithoutBecomingSubmittable() {
        val rawCases=listOf("\u0000","\ud800","\udfff","half\ud83d");for(text in rawCases){val v=f.values().put("scope",text);val saved=f.raw(values=v);assertEquals(text,view(saved).getJSONObject("values").getString("scope"));assertFalse(view(saved).getBoolean("canSubmit"));val restored=JSONObject(String(JsonUtf8.bytes(saved),Charsets.UTF_8));f.same(saved,restored)}
        for(text in listOf("1.","-","1e3","NaN")){val saved=f.raw(values=f.values().put("quantity",text));assertFalse(view(saved).getBoolean("canSubmit"));assertEquals(text,view(saved).getJSONObject("values").getString("quantity"))}
        val large=f.values("work_order_cancel").put("reason","𐐀".repeat(5001));OperationWorkOrderCommands.derive(f.target("work_order_cancel"),large)
        assertThrows(Exception::class.java){OperationWorkOrderCommands.derive(f.target("work_order_measure"),f.values("work_order_measure").put("measurement_date","0000-01-01"))}
    }
    @Test fun fractionalAndSubstitutedReceiptsNeverAcknowledgeAnOriginal() {
        for(operation in OperationWorkOrderSources.operations){val c=OperationWorkOrderCommands.derive(f.target(operation),f.values(operation));val bad=f.receipt(operation);bad.getJSONObject("result").put("version",1.5);assertFalse(OperationWorkOrderCommands.receipt(c,f.key,bad,f.source(operation),f.owner));val replaced=f.receipt(operation);replaced.getJSONObject("result").getJSONObject("workOrder").put("title","Substituted scope");assertFalse(OperationWorkOrderCommands.receipt(c,f.key,replaced,f.source(operation),f.owner));val wrong=f.receipt(operation).put("submissionId",f.claim);assertFalse(OperationWorkOrderCommands.receipt(c,f.key,wrong))}
    }
    @Test fun lostQueueResponseAndUncertainAttemptKeepOneImmutableOriginal() {
        for(operation in OperationWorkOrderSources.operations){val raw=f.raw(f.target(operation));val p=f.pending(raw);val submission=p.data.getJSONObject("slot").getJSONObject("submission");val absent=OperationWorkOrderSources.Grant(operation,null,false,null,OperationWorkOrderSources.emptyChoices().toString());val retry=OperationWorkOrderDrafts.submit(f.storage(f.selected(raw)),f.selected(raw),p.data,absent,submission.getString("sourceToken"),f.key,p.queue);assertTrue(retry.already);f.same(p.queue,retry.queue)
            val sent=OperationWorkOrderDrafts.claim(p.data,p.queue,f.key,f.claim,f.grant(f.selected(raw)));assertTrue(sent.claimed);val held=OperationWorkOrderDrafts.resolve(sent.data,sent.queue,f.key,f.claim,JSONObject());assertEquals("review",held.row.getString("state"));assertFalse(DocumentSync.ready(held.row));assertFalse(OperationWorkOrderCancellation.neverDispatched(held.data,held.row));assertThrows(Exception::class.java){OperationWorkOrderDrafts.claim(held.data,held.queue,f.key,f.restart,f.grant(f.selected(raw)))}
            val stamps=f.stamps(held.data);val ticket=OperationWorkOrderDrafts.prepareReceipt(held.data,held.queue,f.key,stamps);val miss=OperationWorkOrderDrafts.reconcile(held.data,held.queue,f.key,ticket.getString("receiptProof"),JSONObject(),stamps);f.same(held.data,miss.data);f.same(held.queue,miss.queue)
            for(key in stamps.keys)assertThrows(Exception::class.java){OperationWorkOrderDrafts.reconcile(held.data,held.queue,f.key,ticket.getString("receiptProof"),f.receipt(operation),stamps+mapOf(key to "8".repeat(64)))}
            val done=OperationWorkOrderDrafts.reconcile(held.data,held.queue,f.key,ticket.getString("receiptProof"),f.receipt(operation),stamps);assertTrue(done.acknowledged);f.same(f.values(operation),done.data.getJSONObject("slot").getJSONObject("values"));f.same(f.source(operation),done.data.getJSONObject("slot").getJSONObject("source"))}
    }
    @Test fun readOnlyOrMissingCurrentSourcesRetainExactSavedOriginals() {
        val raw=f.raw(f.target("work_order_measure"));val absent=OperationWorkOrderSources.Grant("work_order_measure",null,false,null,OperationWorkOrderSources.emptyChoices().toString());val shown=view(raw,absent);assertTrue(shown.isNull("currentSource"));f.same(f.values("work_order_measure"),shown.getJSONObject("values"));for(flag in listOf("canSave","canSubmit","canStartCurrent","canStartFresh"))assertFalse(shown.getBoolean(flag))
        val p=f.pending(raw);val held=OperationWorkOrderDrafts.claim(p.data,p.queue,f.key,f.claim,f.grant(f.selected(raw)).copy(submit=false));assertFalse(held.claimed);assertTrue(OperationWorkOrderCancellation.neverDispatched(held.data,held.row))
    }
    @Test fun sourceChangesRequireExplicitArchiveAndNeverReplaceEarlierRawText() {
        val raw=f.raw();val choices=f.choices();choices.getJSONArray("vendors").getJSONObject(0).put("label","Reviewed new vendor label");val grant=f.grant(choices=choices);val shown=view(raw,grant);assertTrue(shown.getBoolean("canStartFresh"));assertFalse(shown.getBoolean("canSave"));val next=OperationWorkOrderDrafts.restart(f.storage(),f.target(),raw,grant,OperationWorkOrderCommands.Evidence(),shown.getString("token"),f.restart,grant.seed(),true);assertEquals(raw.getJSONObject("slot").toString(),next.archive!!.getString("raw"));f.same(grant.seed(),next.data.getJSONObject("slot").getJSONObject("values"));val history=OperationWorkOrderDrafts.historyItem(next.data,next.archiveId,next.data.getJSONObject("archives").getJSONObject(next.archiveId),next.archive!!);f.same(f.values(),history.getJSONObject("values"))
    }
    @Test fun provenUnsentCancellationIsIdempotentAndDispatchedOriginalCannotBeCancelled() {
        val p=f.pending();val stamps=f.stamps(p.data,true);val shown=OperationWorkOrderCancellation.inspect(p.data,p.row,stamps);val cancelled=OperationWorkOrderCancellation.cancel(p.data,p.queue,f.key,shown.getString("token"),f.restart,stamps);assertTrue(OperationWorkOrderCancellation.retired(cancelled.queue,f.key));assertEquals(p.data.getJSONObject("slot").toString(),cancelled.archive.getString("raw"));assertEquals(0,cancelled.queue.getJSONArray("rows").length());val sent=f.sent();assertFalse(OperationWorkOrderCancellation.neverDispatched(sent.data,sent.row));assertFalse(OperationWorkOrderCancellation.inspect(sent.data,sent.row,f.stamps(sent.data,true)).getBoolean("canCancel"))
    }
    @Test fun unknownLegacyAndTypedOriginalsCannotUseGenericMutationOrCleanup() {
        val p=f.pending();assertFalse(OperationWorkOrderCommands.genericAllowed(p.row,true));assertThrows(Exception::class.java){OperationWorkOrderCommands.merge(JSONArray().put(p.row),JSONArray().put(f.copy(p.row).put("state","done")),{true},true)};val kept=OperationWorkOrderCommands.merge(JSONArray().put(p.row),JSONArray(),{true},true);assertEquals(1,kept.length());for(action in OperationWorkOrderSources.operations){val legacy=JSONObject().put("kind","record").put("state","review").put("input",JSONObject().put("section","operations").put("values",JSONObject().put("action",action)));assertFalse(OperationWorkOrderCommands.genericAllowed(legacy,true));assertFalse(DocumentSync.ready(legacy))}
    }
    @Test fun protectedEarlierMenuOriginalsUseOnlyTheirExactReceiptAndCurrentProof() {
        val activeMenu="9".repeat(64)
        for(operation in OperationWorkOrderSources.operations) {
            val target=f.target(operation)
            val sent=f.sent(f.raw(target))
            val ref=ProtectedOriginals.WorkOrder(f.menu,operation,f.project,target.recordId)
            assertEquals(ref,ProtectedOriginals.reference(ref.json()))
            assertEquals(f.storage(target),ProtectedOriginals.storage(f.owner,ref))
            assertTrue(ProtectedOriginals.references(f.menu,sent.queue).contains(ref))
            val shown=ProtectedOriginals.inspect(ref,sent.data,sent.queue)
            assertTrue(shown.getBoolean("canCheckReceipt"))
            f.same(f.values(operation),shown.getJSONObject("values"))
            val stamps=linkedMapOf(
                f.storage(target) to "b".repeat(64),
                f.queueKey to "c".repeat(64),
                "editor:${f.owner}:menu-history" to "d".repeat(64),
            )
            for(key in OperationWorkOrderSources.authorityKeys(f.owner,activeMenu,f.project))stamps[key]="e".repeat(64)
            val proof=ProtectedOriginals.prepareReceipt(ref,sent.data,sent.queue,f.key,stamps,activeMenu).getString("receiptProof")
            val changed=stamps+mapOf("editor:${f.owner}:menu-history" to "f".repeat(64))
            assertThrows(Exception::class.java){ProtectedOriginals.reconcile(ref,sent.data,sent.queue,f.key,proof,f.receipt(operation),changed,activeMenu)}
            val done=ProtectedOriginals.reconcile(ref,sent.data,sent.queue,f.key,proof,f.receipt(operation),stamps,activeMenu)
            assertTrue(done.acknowledged)
            f.same(f.values(operation),done.data.getJSONObject("slot").getJSONObject("values"))
            f.same(f.receipt(operation),ProtectedOriginals.inspect(ref,done.data,done.queue).getJSONObject("receipt"))
        }
    }
    @Test fun provenLegacyWorkOrderIsReadableWithoutInventingAReceiptOrReplay() {
        val target=f.target("work_order_issue")
        val input=JSONObject().put("section","operations").put("projectId",f.project)
            .put("values",JSONObject().put("action",target.operation)
                .put("input",JSONObject().put("id",target.recordId).put("version",target.version)))
        val row=JSONObject().put("key",f.key).put("kind","record").put("state","review").put("input",input)
        val queue=JSONObject().put("owner",f.owner).put("menu",f.menu).put("rows",JSONArray().put(row))
        val ref=ProtectedOriginals.LegacyWorkOrder(f.menu,f.project,f.key)
        assertTrue(OperationWorkOrderLegacyOriginals.proven(row))
        assertTrue(ProtectedOriginals.references(f.menu,queue).contains(ref))
        val shown=ProtectedOriginals.inspect(ref,queue,queue)
        f.same(input,shown.getJSONObject("legacyInput"))
        assertTrue(shown.isNull("receipt"))
        for(flag in listOf("canCheckReceipt","canRestore","canRequeue"))assertFalse(shown.getBoolean(flag))
        val unproven=f.copy(row)
        unproven.getJSONObject("input").remove("projectId")
        assertFalse(OperationWorkOrderLegacyOriginals.proven(unproven))
        assertThrows(Exception::class.java){ProtectedOriginals.prepareReceipt(ref,queue,queue,f.key,emptyMap(),"9".repeat(64))}
    }
    @Test fun exactProjectActorLeaseAndRoutesGateEveryWrite() {
        val module=f.module();val split=RecordStore.split(f.moduleKey,module);val header=RecordStore.moduleHeader(split.first,false){split.second.getValue(it)};assertTrue(OperationWorkOrderSources.readable(header,f.owner,f.project,System.currentTimeMillis()));assertFalse(OperationWorkOrderSources.readable(f.copy(header).put("operationWorkOrderActorId",f.claim),f.owner,f.project,System.currentTimeMillis()));assertFalse(OperationWorkOrderSources.readable(f.copy(header).put("verified",1),f.owner,f.project,System.currentTimeMillis()));for(operation in OperationWorkOrderSources.operations){val target=f.target(operation);val query="?project=${f.project}"+(if(operation==OperationWorkOrderSources.CREATE)""else "&id=${target.recordId}");val uri=Uri.parse("/dashboard/operations/command/$operation$query");assertNotNull(OperationWorkOrderWorkspaces.route(uri));assertTrue(OperationWorkOrderSources.route(uri,f.project,"save",operation,target.recordId));assertNull(OperationWorkOrderWorkspaces.route(Uri.parse(uri.toString()+"&project=${f.project}")));if(operation!=OperationWorkOrderSources.CREATE){val direct=Uri.parse("/dashboard/operations/command/$operation?id=${target.recordId}");assertNotNull(OperationWorkOrderWorkspaces.route(direct));assertEquals(if(operation.startsWith("measurement_"))"work_measurements" else "subcontractor_work_orders",OperationWorkOrderWorkspaces.module(direct));assertTrue(OperationWorkOrderSources.route(direct,f.project,"save",operation,target.recordId));assertFalse(OperationWorkOrderSources.route(direct,f.project,"save",operation,f.claim))}}
    }
    @Test fun sqliteReopenPreservesUnfinishedUtf16AndOpensOnlySelectedPhysicalBody() {
        val app=RuntimeEnvironment.getApplication()
        val suffix=UUID.randomUUID().toString()
        val path=File(app.noBackupFilesDir,"work-order-$suffix.sqlite")
        fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"work-order-$suffix-${LocalWork.digest(key)}"))
        val raw=f.raw(values=f.values().put("scope","unfinished\ud800\u0000"))
        WorkspaceDb(app,path).use {db->
            db.saveJson(f.moduleKey,legacy(f.moduleKey),f.module()){_,bytes->bytes}
            db.saveJson(f.storage(),legacy(f.storage()),raw){_,bytes->bytes}
        }
        WorkspaceDb(app,path).use {db->
            var reads=0
            val body=db.operationWorkOrder(f.moduleKey,legacy(f.moduleKey),f.target("work_order_issue").targetId,true){key,bytes->
                if(key.contains(":item:"))reads++
                bytes
            }
            assertEquals(1,reads)
            assertEquals(f.target("work_order_issue").targetId,body.value.getJSONObject("operationWorkOrderSource").getJSONObject("target").getString("targetId"))
            f.same(raw,db.editorSnapshot(f.storage(),legacy(f.storage())){_,bytes->bytes}.value)
        }
    }
    @Test fun sqliteCancellationFailureRollsBackSourceQueueAndArchiveTogether() {
        val app=RuntimeEnvironment.getApplication()
        val suffix=UUID.randomUUID().toString()
        fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"work-order-atomic-$suffix-${LocalWork.digest(key)}"))
        WorkspaceDb(app,File(app.noBackupFilesDir,"work-order-atomic-$suffix.sqlite")).use {db->
            fun snapshot(key:String)=db.editorSnapshot(key,legacy(key)){_,bytes->bytes}
            val p=f.pending()
            for((key,value) in mapOf(f.storage() to p.data,f.queueKey to p.queue,f.moduleKey to f.module()))
                db.saveJson(key,legacy(key),value){_,bytes->bytes}
            val stamps=f.stamps(p.data,true).keys.associateWith {snapshot(it).stamp}
            val archiveKey=stamps.keys.single {it.contains(":archive:")}
            val shown=OperationWorkOrderCancellation.inspect(p.data,p.row,stamps)
            val cancelled=OperationWorkOrderCancellation.cancel(p.data,p.queue,f.key,shown.getString("token"),f.restart,stamps)
            val writes=linkedMapOf(archiveKey to cancelled.archive,f.storage() to cancelled.data,f.queueKey to cancelled.queue)
            assertThrows(android.database.sqlite.SQLiteFullException::class.java){
                db.editorTransaction(stamps,writes,::legacy,{true}){key,bytes->
                    if(key==f.queueKey)throw android.database.sqlite.SQLiteFullException("interrupted work order cancellation")
                    bytes
                }
            }
            assertEquals("",snapshot(archiveKey).stamp)
            f.same(p.data,snapshot(f.storage()).value)
            f.same(p.queue,snapshot(f.queueKey).value)
            assertTrue(db.editorTransaction(stamps,writes,::legacy,{true}){_,bytes->bytes})
        }
    }
    @Test fun durableAcknowledgementHintsRefreshBothRegistersAndLateFetchCannotClearNewerReceipt() {
        val old=OperationRefresh.recordWorkOrder(JSONObject(),f.project,f.key)
        val newer=OperationRefresh.recordWorkOrder(old,f.project,f.claim)
        val modules=setOf("subcontractor_work_orders","work_measurements","operations","projects",OperationWorkOrderWorkspaces.PREFIX+f.project)
        assertEquals(modules,newer.keys().asSequence().toSet())
        assertEquals(listOf(f.project),OperationRefresh.workOrders(newer))
        val app=RuntimeEnvironment.getApplication();val suffix=UUID.randomUUID().toString()
        val path=File(app.noBackupFilesDir,"work-order-refresh-$suffix.sqlite")
        val key="${f.queueKey}:quotation-options:operation-refresh"
        val legacy=AtomicFile(File(app.noBackupFilesDir,"work-order-refresh-$suffix"))
        WorkspaceDb(app,path).use {it.saveJson(key,legacy,newer){_,bytes->bytes}}
        WorkspaceDb(app,path).use {db->
            var retained=db.editorSnapshot(key,legacy){_,bytes->bytes}.value
            for(module in modules){retained=OperationRefresh.complete(retained,module,f.key);assertEquals(f.claim,OperationRefresh.token(retained,module))}
            val refreshed=OperationRefresh.complete(retained,"work_measurements",f.claim)
            assertNull(OperationRefresh.token(refreshed,"work_measurements"))
            assertEquals(f.claim,OperationRefresh.token(refreshed,"subcontractor_work_orders"))
            assertFalse(refreshed.has("leaseMs"));assertFalse(refreshed.has("verified"))
        }
    }
}
