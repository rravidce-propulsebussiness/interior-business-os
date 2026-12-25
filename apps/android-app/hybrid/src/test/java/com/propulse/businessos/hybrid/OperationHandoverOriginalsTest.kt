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
class OperationHandoverOriginalsTest {
    private val f=HandoverFixture
    private fun ref(target:OperationHandoverSources.Target=f.target(),menu:String=f.menu)=ProtectedOriginals.Handover(menu,target.operation,target.projectId,target.recordId)
    private fun observations(data:JSONObject,queue:JSONObject)=linkedMapOf("editor:${f.owner}:menu-history" to f.observed(EditorLineage.extend(f.owner,JSONObject(),setOf(f.menu,f.activeMenu))),
        f.queueKey to f.observed(queue),f.storage(f.selected(data)) to f.observed(data))
    private fun scan(target:OperationHandoverSources.Target,values:Map<String,ProtectedOriginals.Observation>,input:JSONObject?=null)=
        ProtectedOriginals.scan(f.owner,f.activeMenu,ref(target,f.activeMenu),target.json(),input) {values[it]?:ProtectedOriginals.Observation(JSONObject(),"")}
    @Test fun typedAndTwoLegacyFamiliesHaveExactDistinctReferencesAndNoMigration() {
        val pending=f.pending();val ref=ref();assertEquals(ref,ProtectedOriginals.reference(ref.json()));assertTrue(ProtectedOriginals.references(f.menu,pending.queue).contains(ref))
        for(creation in listOf(true,false)) {
            val legacy=ProtectedOriginals.LegacyHandover(f.menu,f.project,f.key,creation);assertEquals(legacy,ProtectedOriginals.reference(legacy.json()))
            assertNotEquals(ProtectedOriginals.storage(f.owner,legacy),ProtectedOriginals.storage(f.owner,ref))
            assertThrows(Exception::class.java){ProtectedOriginals.reference(legacy.json().put("recordId",f.plan))}
        }
        assertThrows(Exception::class.java){ProtectedOriginals.reference(ref.json().put("operation","handover_accept"))}
        assertThrows(Exception::class.java){ProtectedOriginals.reference(ref.json().put("sourceMenu","unknown"))}
    }
    @Test fun protectedReadAndExactReceiptPreserveOriginalFrozenSourceTemplateOrderEpochAndMenu() {
        for(op in OperationHandoverSources.operations) {
            val target=f.target(op);val raw=f.raw(target);val sent=f.sent(raw);val original=ref(target);val stamps=f.stamps(sent.data,active=f.activeMenu)
            val shown=ProtectedOriginals.inspect(original,sent.data,sent.queue);assertTrue(shown.getBoolean("canCheckReceipt"));f.same(f.values(target),shown.getJSONObject("values"))
            f.same(raw.getJSONObject("slot").getJSONObject("source"),shown.getJSONObject("source"));f.same(raw.getJSONObject("slot").getJSONArray("templates"),shown.getJSONArray("templates"))
            val ticket=ProtectedOriginals.prepareReceipt(original,sent.data,sent.queue,f.key,stamps,f.activeMenu)
            val done=ProtectedOriginals.reconcile(original,sent.data,sent.queue,f.key,ticket.getString("receiptProof"),f.receipt(raw),stamps,f.activeMenu)
            assertTrue(done.acknowledged);assertEquals(f.menu,done.data.getString("menu"));assertEquals(raw.getJSONObject("slot").getString("epoch"),done.data.getJSONObject("slot").getString("epoch"));f.same(raw.getJSONObject("slot").getJSONObject("source"),done.data.getJSONObject("slot").getJSONObject("source"))
            assertThrows(Exception::class.java){ProtectedOriginals.prepareReceipt(original,sent.data,sent.queue,f.key,stamps-"editor:${f.owner}:menu-history",f.activeMenu)}
            assertThrows(Exception::class.java){ProtectedOriginals.prepareReceipt(original,sent.data,sent.queue,f.key,f.stamps(sent.data)+mapOf("editor:${f.owner}:menu-history" to "f".repeat(64)),f.activeMenu)}
        }
    }
    @Test fun protectedReceiptRequiresTheExactCurrentIndependentHandoverReadStamp() {
        val sent=f.sent();val currentKey=OperationHandoverSources.authorityKeys(f.owner,f.activeMenu,f.project).single();val stamps=f.stamps(sent.data,active=f.activeMenu)
        assertEquals(setOf(currentKey),stamps.keys.filter {":module:" in it}.toSet())
        for(name in listOf("projects","operations",OperationHandoverWorkspaces.DIRECTORY,OperationRequestWorkspaces.PREFIX+f.project,OperationHandoverWorkspaces.PREFIX+f.plan2)) {
            val foreign="${EditorRecovery.store(f.owner,f.activeMenu)}:quotation-options:module:$name"
            assertThrows(Exception::class.java){ProtectedOriginals.prepareReceipt(ref(),sent.data,sent.queue,f.key,stamps-currentKey+mapOf(foreign to "7".repeat(64)),f.activeMenu)}
        }
        val ticket=ProtectedOriginals.prepareReceipt(ref(),sent.data,sent.queue,f.key,stamps,f.activeMenu)
        assertThrows(Exception::class.java){ProtectedOriginals.reconcile(ref(),sent.data,sent.queue,f.key,ticket.getString("receiptProof"),f.receipt(),stamps+mapOf(currentKey to "8".repeat(64)),f.activeMenu)}
    }
    @Test fun samePlanAcrossMenusCannotBypassPendingOrUncertainCreateSaveAndApproveOriginals() {
        for(op in OperationHandoverSources.operations) {
            val target=f.target(op);val pending=f.pending(f.raw(target));val values=observations(pending.data,pending.queue)
            assertTrue(scan(f.target(OperationHandoverSources.APPROVE),values).evidence.pending)
            assertTrue(scan(f.target(),values).evidence.pending)
            assertTrue(scan(target,values-f.storage(target)).evidence.pending)
            assertTrue(scan(target,values-"editor:${f.owner}:menu-history").evidence.pending)
            val other=f.target(record=f.plan2)
            assertFalse(scan(other,values,OperationHandoverCommands.derive(other,f.values(other))).evidence.pending)
        }
    }
    @Test fun acknowledgedOldWatermarkSurvivesMissingQueueRowsAndChangedSourceContext() {
        val target=f.target(OperationHandoverSources.SAVE);val raw=f.raw(target);val sent=f.sent(raw);val done=OperationHandoverDrafts.resolve(sent.data,sent.queue,f.key,f.claim,f.receipt(raw))
        val queue=f.copy(done.queue).put("rows",JSONArray());val values=observations(done.data,queue);val next=f.target(OperationHandoverSources.APPROVE,context=f.restart+":"+"c".repeat(32))
        assertFalse(scan(next,values).evidence.allows(3));assertTrue(scan(next.copy(version=4),values).evidence.allows(4))
        f.same(f.receipt(raw),ProtectedOriginals.inspect(ref(target),done.data,queue).getJSONObject("receipt"))
    }
    @Test fun historyOnlyProtectedReadsExposeFrozenArchiveMetadataWithoutInventingALiveDraft() {
        val pending=f.pending();val stamps=f.stamps(pending.data,true);val token=OperationHandoverCancellation.inspect(pending.data,pending.row,stamps).getString("token")
        val cancelled=OperationHandoverCancellation.cancel(pending.data,pending.queue,f.key,token,f.restart,stamps)
        val shown=ProtectedOriginals.inspect(ref(),cancelled.data,cancelled.queue);assertEquals("history",shown.getString("status"));assertTrue(shown.isNull("source"));assertEquals(0,shown.getJSONArray("templates").length())
        val history=ProtectedOriginals.history(ref(),cancelled.data,cancelled.archiveId,cancelled.data.getJSONObject("archives").getJSONObject(cancelled.archiveId),cancelled.archive)
        f.same(f.source(),history.getJSONObject("source"));f.same(f.templates(),history.getJSONArray("templates"));f.same(f.values(),history.getJSONObject("values"));assertTrue(history.isNull("receipt"))
        val changed=f.copy(cancelled.archive);val slot=JSONObject(changed.getString("raw"));slot.getJSONObject("source").put("planNumber","unverified label");changed.put("raw",slot.toString())
        assertThrows(Exception::class.java){ProtectedOriginals.history(ref(),cancelled.data,cancelled.archiveId,cancelled.data.getJSONObject("archives").getJSONObject(cancelled.archiveId),changed)}
    }
    @Test fun bothKnownLegacyShapesStayReadOnlyAndKeepExactInputAndStoredAcknowledgement() {
        for(creation in listOf(true,false))for(state in listOf("draft","pending","sending","review","done")) {
            val row=f.legacy(creation,state);val queue=JSONObject().put("rows",JSONArray().put(row));val reference=ProtectedOriginals.LegacyHandover(f.menu,f.project,f.key,creation)
            assertTrue(ProtectedOriginals.references(f.menu,queue).contains(reference));val shown=OperationHandoverLegacyOriginals.inspect(reference,queue)
            f.same(row.getJSONObject("input"),shown.getJSONObject("legacyInput"));assertEquals(state,shown.getString("status"))
            for(field in listOf("target","values","receipt","attachments"))assertTrue(shown.isNull(field))
            for(flag in listOf("canCheckReceipt","canRestore","canRequeue","hasHistory"))assertFalse(shown.getBoolean(flag))
            assertFalse(shown.has("source"));if(state=="done")assertEquals("stored_legacy_evidence",shown.getJSONObject("legacyAcknowledgment").getString("kind"))
            assertFalse(DocumentSync.ready(row));assertEquals(0,DocumentSync.receiptCandidates(JSONArray().put(row)).size)
        }
    }
    @Test fun unknownLegacyProvenanceAndActionsRemainHeldWithoutRelabelingAsTypedEvidence() {
        val creation=f.legacy(true).put("operationCreation","invented");val record=f.legacy(false);record.getJSONObject("input").getJSONObject("values").put("action","handover_accept")
        for(row in listOf(creation,record)) {
            assertFalse(OperationHandoverLegacyOriginals.proven(row));val queue=JSONObject().put("rows",JSONArray().put(row));assertEquals(0,OperationHandoverLegacyOriginals.references(f.menu,queue).size)
            val values=linkedMapOf("editor:${f.owner}:menu-history" to f.observed(EditorLineage.extend(f.owner,JSONObject(),setOf(f.menu,f.activeMenu))),f.queueKey to f.observed(queue))
            assertTrue(scan(f.target(),values).evidence.pending)
        }
    }
    @Test fun retainedProjectDiscoveryOnlyProvidesLocatorsForIndependentlyCurrentReads() {
        val pending=f.pending();val history=EditorLineage.extend(f.owner,JSONObject(),setOf(f.menu,f.activeMenu));val legacy=JSONObject().put("rows",JSONArray().put(f.legacy(false,"done")))
        val queues=mapOf(f.queueKey to pending.queue,EditorRecovery.store(f.owner,f.activeMenu) to legacy);val before=queues.mapValues {EditorRecovery.fingerprint(it.value)}
        assertEquals(listOf(f.project),OperationHandoverWorkspaces.retainedProjects(f.owner,f.activeMenu,history){queues.getValue(it)})
        assertEquals(before,queues.mapValues {EditorRecovery.fingerprint(it.value)})
        assertThrows(Exception::class.java){OperationHandoverWorkspaces.retainedProjects(f.project+":"+f.project,f.activeMenu,history){error("Must not read another owner")}}
    }
}
