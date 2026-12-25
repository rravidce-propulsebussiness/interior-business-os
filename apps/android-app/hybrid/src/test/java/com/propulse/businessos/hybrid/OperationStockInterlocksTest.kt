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
class OperationStockInterlocksTest {
    private val f=StockFixture
    private fun observe(value:JSONObject)=ProtectedOriginals.Observation(value,EditorRecovery.fingerprint(value))
    private fun docs(entry:JSONObject,data:JSONObject,queue:JSONObject)=mapOf("editor:${f.owner(entry)}:menu-history" to observe(EditorLineage.extend(f.owner(entry),JSONObject(),setOf(f.menu,f.otherMenu))),EditorRecovery.store(f.owner(entry),f.menu) to observe(queue),f.storage(entry) to observe(data))
    private fun focus(entry:JSONObject)=OperationStockInterlocks.Stock(OperationStockSources.selected(f.identity(entry),entry.getJSONObject("command").getJSONObject("target")),entry.getJSONObject("source"))
    private fun scan(entry:JSONObject,focus:OperationStockInterlocks.Focus,docs:Map<String,ProtectedOriginals.Observation>,global:JSONObject=JSONObject())=OperationStockInterlocks.scan(f.owner(entry),f.otherMenu,focus,global) {docs[it]?:observe(JSONObject())}
    private fun request(entry:JSONObject,id:String):OperationRequestSources.Target=OperationRequestSources.selected(OperationRequestSources.APPROVE,f.identity(entry).projectId!!,id,JSONObject().put("requestId",id).put("version",1).put("context",f.claim+":"+"a".repeat(32)))
    @Test fun selectedLedgerPairProtectsWithdrawalsAcrossProjectAndCompanyPreparations() {
        val entry=f.preparation();val pending=f.pending(entry);val company=f.preparation(OperationStockSources.TRANSFER,true)
        assertTrue(scan(entry,focus(company),docs(entry,pending.data,pending.queue)).evidence.pending)
        val raw=f.raw(entry);val queue=OperationStockDrafts.retain(JSONObject(),f.identity(entry).projectId,f.identity(entry).sourceId);assertFalse(scan(entry,focus(company),docs(entry,raw,queue)).evidence.pending)
        val sent=OperationStockDrafts.claim(pending.data,pending.queue,entry.getString("submissionId"),f.claim,f.grant(entry));val lost=OperationStockDrafts.resolve(sent.data,sent.queue,entry.getString("submissionId"),f.claim,JSONObject());assertTrue(scan(entry,focus(company),docs(entry,lost.data,lost.queue)).evidence.pending)
        val done=OperationStockDrafts.resolve(sent.data,sent.queue,entry.getString("submissionId"),f.claim,entry.getJSONObject("receipt"));assertFalse(scan(entry,focus(company),docs(entry,done.data,done.queue)).evidence.pending)
    }
    @Test fun issueProtectsItsSharedRequestHeaderAndOtherSiblingItemWrites() {
        val entry=f.preparation(OperationStockSources.ISSUE);val pending=f.pending(entry);val body=entry.getJSONObject("source").getJSONObject("fragments").getJSONObject("requestItem").getJSONObject("body");val parent=body.getString("requestId")
        assertTrue(scan(entry,OperationStockInterlocks.Request(request(entry,parent)),docs(entry,pending.data,pending.queue)).evidence.pending)
        assertFalse(scan(entry,OperationStockInterlocks.Request(request(entry,f.request)),docs(entry,pending.data,pending.queue)).evidence.pending)
        val source=OperationStockInterlocks.resources(entry.getJSONObject("source"));val sibling=source.copy(pairs=setOf("other:pair"),requestItems=setOf(f.claim));assertTrue(OperationStockInterlocks.overlaps(source,sibling))
        assertTrue(parent in source.requestIds)
    }
    @Test fun pendingRequestHeaderAlsoHoldsTheStockIssue() {
        val entry=f.preparation(OperationStockSources.ISSUE);val body=entry.getJSONObject("source").getJSONObject("fragments").getJSONObject("requestItem").getJSONObject("body");val target=request(entry,body.getString("requestId"));val source=RequestFixture.source(target)
        val choices=RequestFixture.choices();choices.getJSONArray("sites").getJSONObject(0).put("projectId",target.projectId)
        val grant=OperationRequestSources.Grant(target.operation,target,true,source.toString(),choices.toString());val empty=OperationRequestDrafts.document(f.owner(entry),f.menu,target,JSONObject());val storage=OperationRequestDrafts.key(f.owner(entry),f.menu,target);val evidence=OperationRequestCommands.Evidence()
        val raw=OperationRequestDrafts.save(storage,target,empty,grant,evidence,OperationRequestDrafts.token(storage,empty,grant,evidence),RequestFixture.values(target.operation));val queue=OperationRequestDrafts.retain(JSONObject(),target.projectId,target.id)
        val pending=OperationRequestDrafts.submit(storage,target,raw,grant,OperationRequestDrafts.token(storage,raw,grant,evidence),f.request,queue,observed=evidence)
        val observations=mapOf("editor:${f.owner(entry)}:menu-history" to observe(EditorLineage.extend(f.owner(entry),JSONObject(),setOf(f.menu,f.otherMenu))),EditorRecovery.store(f.owner(entry),f.menu) to observe(pending.queue),storage to observe(pending.data))
        assertTrue(scan(entry,focus(entry),observations).evidence.pending)
        assertFalse(scan(entry,focus(f.preparation(OperationStockSources.TRANSFER)),observations).evidence.pending)
    }
    @Test fun requestLinkedReversalUsesConservativeParentHoldWithoutPrivateDiscovery() {
        val issue=f.preparation(OperationStockSources.ISSUE);val resource=OperationStockInterlocks.resources(issue.getJSONObject("source"));val original=resource.copy(requestIds=emptySet(),unknownRequest=true)
        val sameProject=OperationStockInterlocks.Resources(resource.project,requestIds=setOf(f.request));val otherProject=sameProject.copy(project=f.claim)
        assertTrue(OperationStockInterlocks.overlaps(original,sameProject));assertFalse(OperationStockInterlocks.overlaps(original,otherProject))
        val emptyRequest=OperationRequestSources.selected(OperationRequestSources.CREATE,resource.project!!,f.claim,JSONObject().put("requestId",JSONObject.NULL).put("version",0).put("context",f.claim+":"+"a".repeat(32)))
        assertFalse(scan(issue,OperationStockInterlocks.Request(emptyRequest),emptyMap()).evidence.pending)
    }
    @Test fun receiptAndReturnChainOverlapWithoutUnrelatedReadinessGuards() {
        val project=f.identity().projectId;val a=OperationStockInterlocks.Resources(project,receipts=setOf(f.request));assertTrue(OperationStockInterlocks.overlaps(a,a.copy(project=null)))
        assertTrue(OperationStockInterlocks.overlaps(OperationStockInterlocks.Resources(project,originals=setOf(f.claim)),OperationStockInterlocks.Resources(project,originals=setOf(f.claim))))
        assertFalse(OperationStockInterlocks.overlaps(OperationStockInterlocks.Resources(project,pairs=setOf("a:b")),OperationStockInterlocks.Resources(project,pairs=setOf("a:c"))))
        val modules=listOf(OperationStockSources.module(project),OperationStockSources.module(null as String?),OperationStockBalances.Page(project,2).module,OperationStockBalances.Page(null,1).module)
        val hints=OperationRefresh.recordStock(JSONObject(),project,f.request,modules)
        for(module in modules+listOf("material_issue_requests",OperationRequestWorkspaces.PREFIX+project))assertEquals(f.request,OperationRefresh.token(hints,module))
        assertNull(OperationRefresh.token(hints,OperationPlanWorkspaces.PREFIX+project));assertNull(OperationRefresh.token(hints,OperationHandoverWorkspaces.PREFIX+project))
        assertEquals(f.request,OperationRefresh.token(hints,OperationRequestWorkspaces.PREFIX+project))
    }
    @Test fun missingMalformedOrUnknownProvenanceHoldsAndDoesNotChangeStoredBytes() {
        val entry=f.preparation();val pending=f.pending(entry);val observations=docs(entry,pending.data,pending.queue);val before=observations.mapValues {it.value.value.toString()}
        assertTrue(scan(entry,focus(entry),observations-f.storage(entry)).evidence.pending)
        assertTrue(scan(entry,focus(entry),observations-"editor:${f.owner(entry)}:menu-history").evidence.pending)
        val bad=f.copy(pending.queue);bad.getJSONArray("rows").put(f.copy(pending.row));assertTrue(scan(entry,focus(entry),observations+mapOf(EditorRecovery.store(f.owner(entry),f.menu) to observe(bad))).evidence.pending)
        val unknown=JSONObject().put("${f.owner(entry)}:cmd_stock:${f.claim}",JSONObject().put("body",JSONObject().put("scope",f.owner(entry)).put("kind","cmd_stock")));assertTrue(scan(entry,focus(entry),observations,unknown).evidence.pending)
        assertEquals(before,observations.mapValues {it.value.value.toString()})
    }
    @Test fun provenLegacyRowsHoldOnlyTheirKnownResourcesWhileAmbiguousRowsStayProtected() {
        val entry=f.preparation();val operation=f.identity(entry).operation;val input=OperationStockCommands.canonicalInput(entry.getJSONObject("command"),entry.getString("submissionId"))
        fun row(raw:JSONObject)=JSONObject().put("key",f.request).put("kind","record").put("state","pending").put("input",JSONObject().put("section","operations").put("values",JSONObject().put("action",operation).put("input",raw)))
        val overlap=row(input);assertTrue(OperationStockLegacyOriginals.proven(overlap));assertFalse(OperationStockCommands.stock(overlap))
        val empty=OperationStockDrafts.document(f.owner(entry),f.menu,f.identity(entry),JSONObject())
        fun evidence(value:JSONObject)=scan(entry,focus(entry),docs(entry,empty,JSONObject().put("rows",JSONArray().put(value)))).evidence.pending
        assertTrue(evidence(overlap))
        val unrelated=row(f.copy(input).put("lot_id",f.claim).put("source_location_id",f.request).put("destination_location_id",f.claim));assertTrue(OperationStockLegacyOriginals.proven(unrelated));assertFalse(evidence(unrelated))
        val unknown=f.copy(unrelated);unknown.getJSONObject("input").put("section","operation_stock");assertFalse(OperationStockLegacyOriginals.proven(unknown));assertTrue(evidence(unknown))
        val unmarked=JSONObject().put("key",f.request).put("kind","site").put("state","pending").put("input",entry.getJSONObject("command"));assertTrue(evidence(unmarked))
    }

}
