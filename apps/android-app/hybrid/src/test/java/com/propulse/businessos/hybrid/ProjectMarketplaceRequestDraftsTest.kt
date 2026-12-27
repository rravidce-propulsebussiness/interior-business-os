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
class ProjectMarketplaceRequestDraftsTest {
    private val f=MarketplaceFixture
    private fun evidence(data:JSONObject,queue:JSONObject=JSONObject(),grant:ProjectMarketplaceRequestSources.Grant=f.grant())=
        ProjectMarketplaceRequestDrafts.evidence(data,queue,grant.target?:ProjectMarketplaceRequestSources.target(data.getJSONObject("slot").getJSONObject("target")))
    private fun token(data:JSONObject,queue:JSONObject=JSONObject(),grant:ProjectMarketplaceRequestSources.Grant=f.grant())=
        ProjectMarketplaceRequestDrafts.token(f.storage(),data,grant,evidence(data,queue,grant))
    private fun view(data:JSONObject,queue:JSONObject=JSONObject(),grant:ProjectMarketplaceRequestSources.Grant=f.grant())=
        ProjectMarketplaceRequestDrafts.view(f.storage(),data,grant,evidence(data,queue,grant))
    private fun raw(offer:ProjectMarketplaceRequestSources.Offer?=f.offer()):JSONObject {
        val data=f.empty();return ProjectMarketplaceRequestDrafts.save(f.storage(),f.target(),data,f.grant(),evidence(data),token(data),f.values(offer))
    }
    private fun sending():ProjectMarketplaceRequestDrafts.Transition {
        val pending=f.pending();return ProjectMarketplaceRequestDrafts.claim(pending.data,pending.queue,f.operation,f.claim,f.grant())
    }
    @Test fun readingAndRawSavingNeverQueueAnOrderOrChangeQuotedSupplierValues() {
        val data=f.empty();val shown=view(data);assertTrue(shown.getBoolean("canSave"));assertFalse(shown.getBoolean("canSubmit"))
        assertTrue(shown.isNull("values"));assertTrue(shown.isNull("submissionId"));assertTrue(shown.isNull("receipt"));assertFalse(data.has("slot"))
        val blank=raw(null);assertTrue(view(blank).getBoolean("canSave"));assertFalse(view(blank).getBoolean("canSubmit"))
        val selected=raw();assertEquals(f.offer().json().toString(),selected.getJSONObject("slot").getJSONObject("values").getJSONObject("offer").toString())
        assertFalse(selected.getJSONObject("slot").has("submission"));assertTrue(view(selected).getBoolean("canSubmit"))
        assertThrows(Exception::class.java) {ProjectMarketplaceRequestDrafts.submit(f.storage(),f.target(),blank,f.grant(),token(blank),f.operation,JSONObject())}
        assertThrows(Exception::class.java) {ProjectMarketplaceRequestDrafts.save(f.storage(),f.target(),selected,f.grant(),evidence(selected),token(data),f.values(null))}
        assertEquals(f.offer().json().toString(),selected.getJSONObject("slot").getJSONObject("values").getJSONObject("offer").toString())
    }
    @Test fun absentCurrentSourceRetainsTheExactOriginalWithAllWritesDisabledAndNoImplicitSeed() {
        val unavailable=ProjectMarketplaceRequestSources.Grant(null,false,emptyList())
        assertThrows(Exception::class.java) {view(f.empty(),grant=unavailable)}
        val data=raw();val old=data.toString();val shown=view(data,grant=unavailable)
        assertTrue(shown.isNull("currentTarget"));assertEquals(0,shown.getJSONArray("offers").length())
        for(flag in listOf("canSave","canSubmit","canStartCurrent","canStartFresh"))assertFalse(shown.getBoolean(flag))
        assertEquals(f.values().toString(),shown.getJSONObject("values").toString());assertEquals(old,data.toString())
    }
    @Test fun repricingWithdrawalAndChangedDemandRequireExplicitBlankArchiveRestart() {
        val original=raw();val before=original.toString()
        val variants=listOf(f.grant(offer=f.offer().copy(price="300.00",version=5)),f.grant().copy(offers=emptyList()),
            f.grant(target=f.target(4)),f.grant(target=f.target(0).copy(context=f.material+":"+"c".repeat(32))))
        for(grant in variants) {
            val shown=view(original,grant=grant);assertTrue(shown.getBoolean("conflict"));assertTrue(shown.getBoolean("canStartFresh"))
            assertFalse(shown.getBoolean("canSave"));assertFalse(shown.getBoolean("canSubmit"));assertEquals(before,original.toString())
            assertThrows(Exception::class.java) {ProjectMarketplaceRequestDrafts.save(f.storage(),requireNotNull(grant.target),original,grant,evidence(original,grant=grant),token(original,grant=grant),f.values(null))}
            val restarted=ProjectMarketplaceRequestDrafts.restart(f.storage(),requireNotNull(grant.target),original,grant,evidence(original,grant=grant),token(original,grant=grant),f.request,f.values(null),true)
            val archive=requireNotNull(restarted.archive);val meta=restarted.data.getJSONObject("archives").getJSONObject(restarted.archiveId)
            assertEquals(original.getJSONObject("slot").toString(),archive.getString("raw"));assertTrue(restarted.data.getJSONObject("slot").getJSONObject("values").isNull("offer"))
            assertFalse(restarted.data.getJSONObject("slot").has("submission"));assertFalse(view(restarted.data,grant=grant).getBoolean("canSubmit"))
            assertEquals(f.values().toString(),ProjectMarketplaceRequestDrafts.historyItem(restarted.data,restarted.archiveId,meta,archive).getJSONObject("values").toString())
            ProjectMarketplaceRequestDrafts.confirmArchive(f.storage(),restarted.data,grant,evidence(original,grant=grant),token(original,grant=grant),restarted.archiveId,archive,true)
            assertTrue(ProjectMarketplaceRequestDrafts.restart(f.storage(),requireNotNull(grant.target),restarted.data,grant,evidence(original,grant=grant),token(original,grant=grant),f.request,f.values(null),true).already)
        }
    }
    @Test fun revocationMissingOffersIncompatibleUnitsAndStaleSaveTokensNeverAuthorizeASubmission() {
        val raw=raw();val before=raw.toString()
        for(grant in listOf(f.grant().copy(submit=false),f.grant().copy(offers=emptyList()),f.grant().copy(target=null),f.grant(offer=f.offer().copy(unit="kg")))) {
            assertFalse(view(raw,grant=grant).getBoolean("canSubmit"))
            assertThrows(Exception::class.java) {ProjectMarketplaceRequestDrafts.submit(f.storage(),f.target(),raw,grant,token(raw,grant=grant),f.operation,JSONObject())}
        }
        assertEquals(before,raw.toString())
        val other=JSONObject().put("key",f.request).put("kind","site").put("state","sending").put("input",JSONObject().put("projectId",f.project).put("operation","upload"))
        val held=JSONObject().put("rows",JSONArray().put(other));assertTrue(evidence(raw,held).pending);assertFalse(view(raw,held).getBoolean("canSubmit"))
    }
    @Test fun queueingUsesOneImmutableSubmissionAcrossDuplicateTapsLostRepliesAndSourceRefreshes() {
        val pending=f.pending();val submission=pending.data.getJSONObject("slot").getJSONObject("submission");val expected=submission.getString("sourceToken")
        val duplicate=ProjectMarketplaceRequestDrafts.submit(f.storage(),f.target(),pending.data,ProjectMarketplaceRequestSources.Grant(null,false,emptyList()),expected,f.operation,pending.queue)
        assertTrue(duplicate.already);assertEquals(pending.queue.toString(),duplicate.queue.toString());assertEquals(1,duplicate.queue.getJSONArray("rows").length())
        assertThrows(Exception::class.java) {ProjectMarketplaceRequestDrafts.submit(f.storage(),f.target(),pending.data,f.grant(),expected,f.request,pending.queue)}
        assertThrows(Exception::class.java) {ProjectMarketplaceRequestDrafts.submit(f.storage(),f.target(4),pending.data,f.grant(f.target(4)),expected,f.operation,pending.queue)}
        assertFalse(view(pending.data,pending.queue).getBoolean("canSave"));assertFalse(view(pending.data,pending.queue).getBoolean("canSubmit"))
        assertThrows(Exception::class.java) {ProjectMarketplaceRequestDrafts.save(f.storage(),f.target(),pending.data,f.grant(),evidence(pending.data,pending.queue),token(pending.data,pending.queue),f.values(null))}
        assertThrows(Exception::class.java) {ProjectMarketplaceRequestDrafts.restart(f.storage(),f.target(4),pending.data,f.grant(f.target(4)),evidence(pending.data,pending.queue),token(pending.data,pending.queue),f.request,f.values(null),true)}
    }
    @Test fun changedMaterialSellerQuoteOrPermissionBeforeClaimCreatesOnlyACancellableUnsentHold() {
        val pending=f.pending()
        for(grant in listOf(f.grant(f.target(4)),f.grant(offer=f.offer().copy(price="300.00")),f.grant(offer=f.offer().copy(version=5)),
            f.grant(offer=f.offer().copy(sellerName="Changed supplier")),f.grant().copy(submit=false),f.grant().copy(target=null),f.grant().copy(offers=emptyList()))) {
            val held=ProjectMarketplaceRequestDrafts.claim(pending.data,pending.queue,f.operation,f.claim,grant)
            assertFalse(held.claimed);assertEquals("review",held.row.getString("state"));assertFalse(held.row.has("claim"))
            assertFalse(held.row.getJSONObject("projectMarketplaceRequest").has("receiptVersion"));assertFalse(held.data.getJSONObject("slot").getJSONObject("submission").has("receiptVersion"))
            assertEquals(pending.row.getJSONObject("input").toString(),held.row.getJSONObject("input").toString())
            assertTrue(ProjectMarketplaceRequestCancellation.neverDispatched(held.data,held.row));assertFalse(ProjectMarketplaceRequestDrafts.receiptReady(held.row))
        }
    }
    @Test fun claimedOrUncertainRequestsNeverReplayAndReceiptMissesNeverMutateOrRepriceThem() {
        val sending=sending();assertTrue(sending.claimed);assertTrue(ProjectMarketplaceRequestDrafts.receiptReady(sending.row));assertFalse(ProjectMarketplaceRequestCancellation.neverDispatched(sending.data,sending.row))
        val uncertain=ProjectMarketplaceRequestDrafts.resolve(sending.data,sending.queue,f.operation,f.claim,JSONObject().put("message","Response lost"))
        assertEquals("review",uncertain.row.getString("state"));assertFalse(ProjectMarketplaceRequestDrafts.ready(uncertain.row));assertTrue(ProjectMarketplaceRequestDrafts.receiptReady(uncertain.row))
        assertThrows(Exception::class.java) {ProjectMarketplaceRequestDrafts.claim(uncertain.data,uncertain.queue,f.operation,f.request,f.grant())}
        val stamps=f.stamps(uncertain.data);val ticket=ProjectMarketplaceRequestDrafts.prepareReceipt(uncertain.data,uncertain.queue,f.operation,stamps)
        val miss=ProjectMarketplaceRequestDrafts.reconcile(uncertain.data,uncertain.queue,f.operation,ticket.getString("receiptProof"),JSONObject(),stamps)
        assertFalse(miss.acknowledged);assertEquals(uncertain.data.toString(),miss.data.toString());assertEquals(uncertain.queue.toString(),miss.queue.toString())
        assertThrows(Exception::class.java) {ProjectMarketplaceRequestDrafts.reconcile(uncertain.data,uncertain.queue,f.operation,ticket.getString("receiptProof"),f.receipt(),stamps+mapOf(f.moduleKey to "f".repeat(64)))}
        val confirmed=ProjectMarketplaceRequestDrafts.reconcile(uncertain.data,uncertain.queue,f.operation,ticket.getString("receiptProof"),f.receipt(),stamps)
        assertTrue(confirmed.acknowledged);assertEquals(3L,confirmed.data.getLong("acknowledgedVersion"));assertEquals(f.receipt().toString(),confirmed.row.getJSONObject("receipt").toString())
        val noCurrent=ProjectMarketplaceRequestSources.Grant(null,false,emptyList());val shown=view(confirmed.data,confirmed.queue,noCurrent)
        assertEquals("done",shown.getString("status"));assertEquals(f.receipt().toString(),shown.getJSONObject("receipt").toString());assertFalse(shown.getBoolean("canStartCurrent"))
    }
    @Test fun onlyTheOriginalExactRequestedReceiptCanAcknowledgeTheFrozenDemandAndQuote() {
        val input=f.pending().row.getJSONObject("input");assertTrue(ProjectMarketplaceRequestCommands.receipt(input,f.operation,f.receipt()))
        val invalid=listOf(f.receipt().put("status","accepted"),f.receipt().put("status","rejected"),f.receipt().put("orderId","bad"),f.receipt().put("submissionId",f.request),
            f.receipt().put("total","2638.12"),f.receipt().put("total",2638.13),f.receipt().put("extra",true),f.receipt().put("materialId",f.project),
            f.receipt().apply {getJSONObject("offer").put("price","300.00")},f.receipt().apply {getJSONObject("offer").put("context",f.product+":"+"c".repeat(32))},
            f.receipt().apply {getJSONObject("target").put("version",4)},f.receipt().apply {getJSONObject("target").put("quantity","10.501")})
        for(result in invalid)assertFalse(ProjectMarketplaceRequestCommands.receipt(input,f.operation,result))
        assertEquals("project-marketplace-request",ProjectMarketplaceRequestCommands.envelope(f.owner,input,f.operation,false).getString("kind"))
        assertEquals("project-marketplace-request-receipt",ProjectMarketplaceRequestCommands.envelope(f.owner,input,f.operation,true).getString("kind"))
    }
    @Test fun acknowledgedRequestCanOnlyStartANewBlankChoiceAtANewEligibleMaterialRevision() {
        val sending=sending();val done=ProjectMarketplaceRequestDrafts.resolve(sending.data,sending.queue,f.operation,f.claim,f.receipt())
        assertFalse(view(done.data,done.queue).getBoolean("canStartCurrent"))
        val fresh=f.grant(f.target(5),f.offer(6).copy(price="260.00"));val evidence=evidence(done.data,done.queue,fresh);val expected=token(done.data,done.queue,fresh)
        assertTrue(view(done.data,done.queue,fresh).getBoolean("canStartCurrent"))
        val restarted=ProjectMarketplaceRequestDrafts.restart(f.storage(),requireNotNull(fresh.target),done.data,fresh,evidence,expected,f.request,f.values(null),false)
        val archive=requireNotNull(restarted.archive);val item=ProjectMarketplaceRequestDrafts.historyItem(restarted.data,restarted.archiveId,restarted.data.getJSONObject("archives").getJSONObject(restarted.archiveId),archive)
        assertEquals("done",item.getString("status"));assertEquals(f.values().toString(),item.getJSONObject("values").toString());assertFalse(restarted.data.getJSONObject("slot").has("submission"))
        assertFalse(view(restarted.data,done.queue,fresh).getBoolean("canSubmit"));assertEquals(done.row.toString(),done.queue.getJSONArray("rows").getJSONObject(0).toString())
        val archivedInput=f.copy(archive).put("owner",f.material+":"+f.owner.substringAfter(':'))
        assertThrows(Exception::class.java) {ProjectMarketplaceRequestDrafts.archived(restarted.data,restarted.archiveId,restarted.data.getJSONObject("archives").getJSONObject(restarted.archiveId),archivedInput)}
    }
    @Test fun versionZeroReceiptsRemainValidAndAChangedGenerationCanRestartWithoutComparingUnrelatedVersions() {
        val first=f.target(0);val pending=f.pending(first);val sending=ProjectMarketplaceRequestDrafts.claim(pending.data,pending.queue,f.operation,f.claim,f.grant(first))
        val done=ProjectMarketplaceRequestDrafts.resolve(sending.data,sending.queue,f.operation,f.claim,f.receipt(first));assertTrue(done.acknowledged);assertEquals(0L,done.data.getLong("acknowledgedVersion"))
        val changed=f.grant(first.copy(context=f.material+":"+"c".repeat(32)));assertTrue(view(done.data,done.queue,changed).getBoolean("canStartCurrent"))
        assertFalse(view(done.data,done.queue,f.grant(first)).getBoolean("canStartCurrent"))
    }
    @Test fun savedSourceLocatorIsBoundedIdempotentAndPreservesUnrelatedQueuedWork() {
        val original=JSONObject().put("version",9).put("contactDraft",JSONObject().put("name","Retained"))
        val first=ProjectMarketplaceRequestDrafts.retain(original,f.project,f.material);assertTrue(ProjectMarketplaceRequestDrafts.available(first));assertFalse(original.has("projectMarketplaceRequestSources"))
        assertEquals(10L,first.getLong("version"));assertEquals("Retained",first.getJSONObject("contactDraft").getString("name"))
        assertSame(first,ProjectMarketplaceRequestDrafts.retain(first,f.project,f.material))
        val entries=JSONObject();repeat(1000) {i->val id="cccccccc-cccc-4ccc-8ccc-"+i.toString().padStart(12,'0');entries.put("${f.project}:$id",JSONObject().put("projectId",f.project).put("materialId",id))}
        assertThrows(Exception::class.java) {ProjectMarketplaceRequestDrafts.retain(JSONObject().put("projectMarketplaceRequestSources",entries),f.project,f.material)}
        assertThrows(Exception::class.java) {ProjectMarketplaceRequestDrafts.retain(JSONObject().put("projectMarketplaceRequestSources",JSONArray()),f.project,f.material)}
    }
    @Test fun receiptRotationSelectsAttemptedRequestsOnlyAndGenericCleanupCannotRearmThem() {
        val pending=f.pending();val sending=sending();val held=ProjectMarketplaceRequestDrafts.claim(pending.data,pending.queue,f.operation,f.claim,f.grant().copy(submit=false))
        assertTrue(DocumentSync.ready(pending.row));assertFalse(DocumentSync.ready(sending.row));assertFalse(DocumentSync.ready(held.row))
        val values=DocumentSync.receiptCandidates(JSONArray().put(held.row).put(f.copy(sending.row).put("key",f.request)))
        assertEquals(1,values.size);assertEquals(f.request,values[0].getString("key"))
        for(row in listOf(sending.row,held.row))for(bundled in listOf(true,false))assertThrows(Exception::class.java) {
            ProjectMarketplaceRequestCommands.merge(JSONArray().put(row),JSONArray().put(f.copy(row).put("state","pending")),{true},bundled)
        }
    }
    @Test fun rawLocatorSubmissionClaimReceiptAndArchiveWritesAreAtomicUnderStorageFailureOrStaleQueue() {
        val app=RuntimeEnvironment.getApplication();val path=File(app.noBackupFilesDir,"market-transactions-${UUID.randomUUID()}.sqlite")
        fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"market-transactions-${LocalWork.digest(key)}"))
        WorkspaceDb(app,path).use {db->
            fun snap(key:String)=db.editorSnapshot(key,legacy(key)){_,bytes->bytes}
            val source=f.storage();val queue=f.queueKey;val independent="$queue:unrelated";db.saveJson(independent,legacy(independent),JSONObject().put("raw","Other phone draft")){_,bytes->bytes}
            val independentStamp=snap(independent).stamp
            fun commit(writes:LinkedHashMap<String,JSONObject>) {
                val before=writes.keys.associateWith {snap(it).stamp}
                for(fail in writes.keys) {
                    assertThrows(IllegalStateException::class.java) {db.editorTransaction(before,writes,::legacy,{true}){key,bytes->if(key==fail)error("Disk full") else bytes}}
                    assertEquals(before,writes.keys.associateWith {snap(it).stamp});assertEquals(independentStamp,snap(independent).stamp)
                }
                var checked=0;assertThrows(IllegalStateException::class.java) {db.editorTransaction(before,writes,::legacy,{++checked==1}){_,bytes->bytes}}
                assertEquals(before,writes.keys.associateWith {snap(it).stamp});assertTrue(db.editorTransaction(before,writes,::legacy,{true}){_,bytes->bytes})
            }
            commit(linkedMapOf(source to raw(),queue to ProjectMarketplaceRequestDrafts.retain(JSONObject(),f.project,f.material)))
            val pending=ProjectMarketplaceRequestDrafts.submit(source,f.target(),snap(source).value,f.grant(),token(snap(source).value,snap(queue).value),f.operation,snap(queue).value)
            commit(linkedMapOf(source to pending.data,queue to pending.queue))
            val claimed=ProjectMarketplaceRequestDrafts.claim(snap(source).value,snap(queue).value,f.operation,f.claim,f.grant());commit(linkedMapOf(source to claimed.data,queue to claimed.queue))
            val accepted=ProjectMarketplaceRequestDrafts.resolve(snap(source).value,snap(queue).value,f.operation,f.claim,f.receipt());commit(linkedMapOf(source to accepted.data,queue to accepted.queue))
            val current=f.grant(f.target(5));val value=snap(source).value;val outbox=snap(queue).value
            val restarted=ProjectMarketplaceRequestDrafts.restart(source,requireNotNull(current.target),value,current,evidence(value,outbox,current),token(value,outbox,current),f.request,f.values(null),false)
            commit(linkedMapOf("$source:archive:${restarted.archiveId}" to requireNotNull(restarted.archive),source to restarted.data))
            val stamps=mapOf(source to snap(source).stamp,queue to snap(queue).stamp);db.saveJson(queue,legacy(queue),f.copy(snap(queue).value).put("other",true)){_,bytes->bytes}
            assertFalse(db.editorTransaction(stamps,mapOf(source to JSONObject().put("bad",true)),::legacy,{true}){_,bytes->bytes})
            assertEquals(restarted.data.toString(),snap(source).value.toString());assertEquals(independentStamp,snap(independent).stamp)
        }
    }
}
