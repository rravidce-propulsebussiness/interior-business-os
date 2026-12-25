package com.propulse.businessos.hybrid

import android.app.Application
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class OperationStructureOriginalsTest {
    private val f=StructureFixture
    @Test fun typedSourcesKeepTheirIndependentCreationIdentityInProtectedDiscovery() {
        val first=f.pending();val other=f.selected(f.identity(localId=f.id(70)));val second=f.pending(f.prepared(other),f.id(71),first.queue,OperationStructureCommands.Evidence())
        val refs=listOf(ProtectedOriginals.Structure(f.menu,f.identity()),ProtectedOriginals.Structure(f.menu,other.identity))
        for(ref in refs) {assertEquals(ref,ProtectedOriginals.reference(ref.json()));assertTrue(ProtectedOriginals.references(f.menu,second.queue).contains(ref))}
        assertNotEquals(ProtectedOriginals.storage(f.owner,refs[0]),ProtectedOriginals.storage(f.owner,refs[1]))
        assertFalse(runCatching {ProtectedOriginals.reference(refs[0].json().put("mode",OperationStructureSources.RECORD).put("operation",OperationStructureSources.ADD).put("extra",true))}.isSuccess)
    }
    @Test fun protectedReadExposesOnlyPhysicalOriginalAndExactReceiptUnderTheCurrentEntityAuthority() {
        val sent=f.sent();val ref=ProtectedOriginals.Structure(f.menu,f.identity());val stamps=f.stamps(sent.data,active=f.activeMenu)
        val shown=ProtectedOriginals.inspect(ref,sent.data,sent.queue);assertTrue(shown.getBoolean("canCheckReceipt"))
        assertEquals(setOf("entity","record","fieldPolicy"),OperationStructureSources.fields(shown.getJSONObject("source")))
        assertFalse(shown.has("choices"));assertFalse(shown.has("plan"));f.same(f.values(),shown.getJSONObject("values"))
        val ticket=ProtectedOriginals.prepareReceipt(ref,sent.data,sent.queue,f.submission,stamps,f.activeMenu)
        val done=ProtectedOriginals.reconcile(ref,sent.data,sent.queue,f.submission,ticket.getString("receiptProof"),f.exactReceipt(),stamps,f.activeMenu)
        assertTrue(done.acknowledged);assertEquals(f.menu,done.data.getString("menu"));f.same(sent.data.getJSONObject("slot").getJSONObject("source"),done.data.getJSONObject("slot").getJSONObject("source"))
        val current=stamps.keys.single {it.contains(":module:")}
        val foreign="${f.queueKey(f.activeMenu)}:quotation-options:module:${OperationStructureSources.module("project_milestones",f.project)}"
        assertFalse(runCatching {ProtectedOriginals.prepareReceipt(ref,sent.data,sent.queue,f.submission,stamps-current+mapOf(foreign to "d".repeat(64)),f.activeMenu)}.isSuccess)
        assertFalse(runCatching {ProtectedOriginals.prepareReceipt(ref,sent.data,sent.queue,f.submission,stamps-"editor:${f.owner}:menu-history",f.activeMenu)}.isSuccess)
    }
    @Test fun provenLegacyCreationAndRecordEvidenceStaySeparateFromTypedReceiptsAndReplay() {
        for(creation in listOf(true,false)) {
            val input=OperationStructureCommands.canonicalInput(f.command(creation=creation))
            val values=JSONObject().put("action",OperationStructureSources.TASK).put("input",input)
            val row=JSONObject().put("key",f.submission).put("kind","record").put("state","review").put("input",JSONObject().put("section",if(creation)"operation_create" else "operations").put("projectId",f.project).put("values",values))
            if(creation)row.put("operationCreation",EditorRecovery.fingerprint(JSONObject().put("key",f.submission).put("input",row.getJSONObject("input"))))
            assertTrue(OperationStructureLegacyOriginals.proven(row));val queue=JSONObject().put("rows",JSONArray().put(row));val ref=ProtectedOriginals.LegacyStructure(f.menu,"project_tasks",f.project,f.submission,creation)
            assertTrue(ProtectedOriginals.references(f.menu,queue).contains(ref));assertEquals(ref,ProtectedOriginals.reference(ref.json()))
            val shown=OperationStructureLegacyOriginals.inspect(ref,queue);f.same(row.getJSONObject("input"),shown.getJSONObject("legacyInput"))
            for(field in listOf("target","values","receipt","attachments"))assertTrue(shown.isNull(field))
            for(field in listOf("canCheckReceipt","canRestore","canRequeue"))assertFalse(shown.getBoolean(field))
            assertFalse(DocumentSync.ready(row));assertFalse(OperationCreation.ready(row))
            val unknown=f.copy(row).put("recovery","unproven");assertFalse(OperationStructureLegacyOriginals.proven(unknown))
        }
    }
    @Test fun cancelledOriginalsRemainPagedHistoryWithNoInventedLivePreparation() {
        val pending=f.pending();val stamps=f.stamps(pending.data,true);val token=OperationStructureCancellation.inspect(pending.data,pending.row,stamps).getString("token")
        val cancelled=OperationStructureCancellation.cancel(pending.data,pending.queue,f.submission,token,f.restart,stamps);val ref=ProtectedOriginals.Structure(f.menu,f.identity())
        val shown=ProtectedOriginals.inspect(ref,cancelled.data,cancelled.queue);assertEquals("history",shown.getString("status"));assertTrue(shown.getBoolean("hasHistory"));assertTrue(shown.isNull("values"))
        val history=ProtectedOriginals.history(ref,cancelled.data,cancelled.archiveId,cancelled.data.getJSONObject("archives").getJSONObject(cancelled.archiveId),cancelled.archive)
        f.same(f.values(),history.getJSONObject("values"));assertEquals("cancelled",history.getString("status"));assertEquals(setOf("entity","record","fieldPolicy"),OperationStructureSources.fields(history.getJSONObject("source")))
    }
}
