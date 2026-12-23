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
class OperationRequestOriginalsTest {
    private val f=RequestFixture
    private fun ref(target:OperationRequestSources.Target=f.target(),menu:String=f.menu)=ProtectedOriginals.Request(menu,target.operation,target.projectId,target.recordId)
    private fun observations(data:JSONObject,queue:JSONObject)=linkedMapOf("editor:${f.owner}:menu-history" to f.observed(EditorLineage.extend(f.owner,JSONObject(),setOf(f.menu,f.activeMenu))),
        f.queueKey to f.observed(queue),f.storage(f.selected(data)) to f.observed(data))
    private fun scan(target:OperationRequestSources.Target,values:Map<String,ProtectedOriginals.Observation>,input:JSONObject?=null)=
        ProtectedOriginals.scan(f.owner,f.activeMenu,ref(target,f.activeMenu),target.json(),input) {values[it]?:ProtectedOriginals.Observation(JSONObject(),"")}
    @Test fun typedAndLegacyReferencesHaveDistinctExactIdentitiesAndNoImplicitMigration() {
        val pending=f.pending();val ref=ref();assertEquals(ref,ProtectedOriginals.reference(ref.json()));assertTrue(ProtectedOriginals.references(f.menu,pending.queue).contains(ref))
        val legacy=ProtectedOriginals.LegacyRequest(f.menu,f.project,f.key)
        assertEquals(legacy,ProtectedOriginals.reference(legacy.json()));assertNotEquals(ProtectedOriginals.storage(f.owner,legacy),ProtectedOriginals.storage(f.owner,ref))
        for(invalid in listOf(ref.json().put("key",f.key),legacy.json().put("recordId",f.local),ref.json().put("operation","request_issue")))assertThrows(Exception::class.java){ProtectedOriginals.reference(invalid)}
    }
    @Test fun earlierMenusExposeExactRawInputsAndReceiptOnlyAttemptsUnderCurrentAuthority() {
        val raw=f.raw();val sent=f.sent(raw);val original=ref();val stamps=f.stamps(sent.data,active=f.activeMenu)
        val shown=ProtectedOriginals.inspect(original,sent.data,sent.queue);assertTrue(shown.getBoolean("canCheckReceipt"));f.same(f.values(),shown.getJSONObject("values"))
        val ticket=ProtectedOriginals.prepareReceipt(original,sent.data,sent.queue,f.key,stamps,f.activeMenu)
        val done=ProtectedOriginals.reconcile(original,sent.data,sent.queue,f.key,ticket.getString("receiptProof"),f.receipt(raw),stamps,f.activeMenu)
        assertTrue(done.acknowledged);assertEquals(f.menu,done.data.getString("menu"));f.same(raw.getJSONObject("slot").getJSONObject("values"),done.data.getJSONObject("slot").getJSONObject("values"))
        assertEquals(sent.data.getJSONObject("slot").getString("epoch"),done.data.getJSONObject("slot").getString("epoch"))
        assertThrows(Exception::class.java){ProtectedOriginals.prepareReceipt(original,sent.data,sent.queue,f.key,stamps-"editor:${f.owner}:menu-history",f.activeMenu)}
        val oldGrant=f.stamps(sent.data)+mapOf("editor:${f.owner}:menu-history" to "f".repeat(64))
        assertThrows(Exception::class.java){ProtectedOriginals.prepareReceipt(original,sent.data,sent.queue,f.key,oldGrant,f.activeMenu)}
    }
    @Test fun receiptProofPinsOnlyTheExactCurrentScopedRequestModule() {
        val sent=f.sent();val currentKey=OperationRequestSources.authorityKeys(f.owner,f.activeMenu,f.project).single()
        val original=f.stamps(sent.data,active=f.activeMenu);assertEquals(setOf(currentKey),original.keys.filter {":quotation-options:module:" in it}.toSet())
        val ticket=ProtectedOriginals.prepareReceipt(ref(),sent.data,sent.queue,f.key,original,f.activeMenu)
        assertTrue(ProtectedOriginals.reconcile(ref(),sent.data,sent.queue,f.key,ticket.getString("receiptProof"),f.receipt(),original,f.activeMenu).acknowledged)
        for(name in listOf("projects","operations",OperationRequestWorkspaces.DIRECTORY,OperationRequestWorkspaces.PREFIX+f.request2)) {
            val unrelated="${EditorRecovery.store(f.owner,f.activeMenu)}:quotation-options:module:$name"
            assertThrows(Exception::class.java){ProtectedOriginals.prepareReceipt(ref(),sent.data,sent.queue,f.key,original-currentKey+mapOf(unrelated to "7".repeat(64)),f.activeMenu)}
            assertThrows(Exception::class.java){ProtectedOriginals.prepareReceipt(ref(),sent.data,sent.queue,f.key,original+mapOf(unrelated to "7".repeat(64)),f.activeMenu)}
        }
        assertThrows(Exception::class.java){ProtectedOriginals.reconcile(ref(),sent.data,sent.queue,f.key,ticket.getString("receiptProof"),f.receipt(),original+mapOf(currentKey to "8".repeat(64)),f.activeMenu)}
    }
    @Test fun protectedProjectDiscoveryOnlySchedulesCurrentReadsOfKnownOwnerOriginals() {
        val pending=f.pending();val legacy=JSONObject().put("rows",JSONArray().put(f.legacy("done")))
        val history=EditorLineage.extend(f.owner,JSONObject(),setOf(f.menu,f.activeMenu));val opened=mutableSetOf<String>()
        val queues=mapOf(f.queueKey to pending.queue,EditorRecovery.store(f.owner,f.activeMenu) to legacy)
        val snapshots=queues.mapValues {EditorRecovery.fingerprint(it.value)}
        assertEquals(listOf(f.project),OperationRequestWorkspaces.retainedProjects(f.owner,f.activeMenu,history) {key->opened.add(key);queues.getValue(key)})
        assertEquals(queues.keys,opened);assertEquals(snapshots,queues.mapValues {EditorRecovery.fingerprint(it.value)})
        assertThrows(Exception::class.java){OperationRequestWorkspaces.retainedProjects(f.project+":"+f.project,f.activeMenu,history){error("Wrong owner must not read a queue")}}
        val unknown=f.copy(legacy);unknown.getJSONArray("rows").getJSONObject(0).put("operationCreation","unproven")
        assertEquals(emptyList<String>(),OperationRequestWorkspaces.retainedProjects(f.owner,f.menu,JSONObject()){unknown})
    }
    @Test fun sameLocalOriginalAndCanonicalRequestActionsStayInterlockedAcrossMenus() {
        for(operation in listOf(OperationRequestSources.CREATE,OperationRequestSources.APPROVE)) {
            val target=f.target(operation);val pending=f.pending(f.raw(target));val values=observations(pending.data,pending.queue)
            assertTrue(scan(target,values).evidence.pending)
            val otherAction=if(operation==OperationRequestSources.CREATE)target else f.target(OperationRequestSources.CANCEL)
            assertTrue(scan(otherAction,values).evidence.pending)
            assertTrue(scan(target,values-f.storage(target)).evidence.pending)
            assertTrue(scan(target,values-"editor:${f.owner}:menu-history").evidence.pending)
        }
    }
    @Test fun distinctOlderNativeCreationsNeedExactProofAndDifferentImmutableInputs() {
        val pending=f.pending();val values=observations(pending.data,pending.queue);val target=f.target(record=f.local2)
        val distinct=OperationRequestCommands.derive(target,f.values().put("reason","A separate request intent"))
        assertFalse(scan(target,values,distinct).evidence.pending)
        assertTrue(scan(target,values,OperationRequestCommands.derive(target,f.values())).evidence.pending)
        val noIndex=f.copy(pending.queue);noIndex.remove("operationRequestSources");values[f.queueKey]=f.observed(noIndex)
        assertTrue(scan(target,values,distinct).evidence.pending)
    }
    @Test fun acknowledgedOriginalWatermarkSurvivesQueueCompactionWithoutBlockingAnotherLocalCreate() {
        val raw=f.raw();val sent=f.sent(raw);val done=OperationRequestDrafts.resolve(sent.data,sent.queue,f.key,f.claim,f.receipt(raw))
        val queue=f.copy(done.queue).put("rows",JSONArray());val values=observations(done.data,queue)
        assertEquals(0L,scan(f.target(),values).evidence.acknowledgedVersion);assertFalse(scan(f.target(),values).evidence.allows(0))
        assertTrue(scan(f.target(record=f.local2),values).evidence.allows(0))
        val shown=ProtectedOriginals.inspect(ref(),done.data,queue);assertEquals("done",shown.getString("status"));f.same(f.receipt(raw),shown.getJSONObject("receipt"))
    }
    @Test fun legacyCrossMenuInputsAndAcknowledgmentsStayLabeledReadOnlyEvidence() {
        for(state in listOf("pending","sending","review","done")) {
            val row=f.legacy(state);val queue=JSONObject().put("rows",JSONArray().put(row));val reference=ProtectedOriginals.LegacyRequest(f.menu,f.project,f.key)
            assertTrue(ProtectedOriginals.references(f.menu,queue).contains(reference));val shown=OperationRequestLegacyOriginals.inspect(reference,queue)
            f.same(row.getJSONObject("input"),shown.getJSONObject("legacyInput"));assertEquals(state,shown.getString("status"))
            for(field in listOf("target","values","receipt","attachments"))assertTrue(shown.isNull(field))
            for(flag in listOf("canCheckReceipt","canRestore","canRequeue","hasHistory"))assertFalse(shown.getBoolean(flag))
            if(state=="done") {assertEquals("stored_legacy_evidence",shown.getJSONObject("legacyAcknowledgment").getString("kind"));assertEquals(f.request,shown.getJSONObject("legacyAcknowledgment").getString("remoteId"))}
            else assertTrue(shown.isNull("legacyAcknowledgment"))
            assertFalse(DocumentSync.ready(row));assertEquals(0,DocumentSync.receiptCandidates(JSONArray().put(row)).size)
        }
    }
    @Test fun unknownLegacyProvenanceCannotBeInspectedButUncertainLegacyStillBlocksNewCommands() {
        val malformed=f.legacy();malformed.put("operationCreation","invented")
        assertFalse(OperationRequestLegacyOriginals.proven(malformed))
        val queue=JSONObject().put("rows",JSONArray().put(malformed));assertEquals(0,OperationRequestLegacyOriginals.references(f.menu,queue).size)
        val values=linkedMapOf("editor:${f.owner}:menu-history" to f.observed(EditorLineage.extend(f.owner,JSONObject(),setOf(f.menu,f.activeMenu))),f.queueKey to f.observed(queue))
        assertTrue(scan(f.target(),values).evidence.pending)
        assertThrows(Exception::class.java){OperationRequestLegacyOriginals.inspect(ProtectedOriginals.LegacyRequest(f.menu,f.project,f.key),queue)}
        val changed=f.legacy();changed.getJSONObject("input").getJSONObject("values").getJSONObject("input").put("reason","Changed after native admission")
        assertFalse(OperationRequestLegacyOriginals.proven(changed));assertTrue(OperationRequestCommands.evidence(JSONObject().put("rows",JSONArray().put(changed)),f.target()).pending)
    }
}
