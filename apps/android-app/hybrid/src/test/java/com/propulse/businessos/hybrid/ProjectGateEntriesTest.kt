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
class ProjectGateEntriesTest {
    private val owner="11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222"
    private val project="33333333-3333-4333-8333-333333333333"
    private val first="44444444-4444-4444-8444-444444444444"
    private val second="55555555-5555-4555-8555-555555555555"
    private val third="66666666-6666-4666-8666-666666666666"
    private val request="77777777-7777-4777-8777-777777777777"
    private val claim="88888888-8888-4888-8888-888888888888"
    private val menu="a".repeat(64)
    private val storage=ProjectGateDrafts.key(owner,menu,project)
    private val indexKey=ProjectGateDrafts.indexKey(storage)
    private val queueKey=EditorRecovery.store(owner,menu)
    private val directoryKey="$queueKey:quotation-options:module:projects"
    private val projectKey="$queueKey:quotation-options:module:project-workspaces:$project"
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    private fun raw(text:String)=JSONObject().put("form",JSONObject().put("kind","labour").put("description",text).put("notes","  Original notes\n保留  "))
    private inner class State {
        var root=ProjectGateDrafts.document(owner,menu,project,JSONObject())
        var index=ProjectGateDrafts.index(owner,menu,project,JSONObject())
        var queue=JSONObject().put("rows",JSONArray())
        val children=linkedMapOf<String,JSONObject>()
        val reads=mutableListOf<String>()
        fun snapshot(key:String):WorkspaceDb.EditorSnapshot {
            reads.add(key)
            val value=when(key){storage->root;indexKey->index.takeIf {it.getJSONObject("entries").length()>0};queueKey->queue;else->children[key]}
            return if(value==null)WorkspaceDb.EditorSnapshot(JSONObject(),"") else WorkspaceDb.EditorSnapshot(copy(value),LocalWork.digest(value.toString()))
        }
        fun location(id:String)=ProjectGateDrafts.locate(owner,menu,project,id,::snapshot)
        fun proofs(source:JSONObject=root)=ProjectGateDrafts.pending(source,queue,index,storage,::snapshot)
        fun token()=ProjectGateDrafts.token(storage,root,true,false)
        fun save(text:String) {root=ProjectGateDrafts.save(storage,root,true,queue,token(),raw(text))}
        fun submit(id:String) {
            val proofs=proofs();val next=ProjectGateDrafts.submit(storage,root,true,queue,token(),id,proofs::contains)
            root=next.data;queue=next.queue
        }
        fun next(id:String=request,expected:String=token()):ProjectGateDrafts.NextEntry {
            val next=ProjectGateDrafts.writeNext(storage,root,index,queue,true,expected,id)
            if(next.child!=null)children[ProjectGateDrafts.childKey(storage,next.id)]=requireNotNull(next.child)
            else ProjectGateDrafts.child(root,index,next.id,children.getValue(ProjectGateDrafts.childKey(storage,next.id)))
            root=next.data;index=next.index;return next
        }
        fun claim(id:String,allowed:Boolean=true):ProjectGateDrafts.Transition {
            val located=location(id);val proofs=proofs(located.data)
            val next=ProjectGateDrafts.claim(located.data,queue,id,this@ProjectGateEntriesTest.claim,allowed,proofs::contains)
            if(next.claimed) {if(located.storage==storage)root=next.data else children[located.storage]=next.data;queue=next.queue}
            return next
        }
        fun resolve(id:String,result:JSONObject):ProjectGateDrafts.Transition {
            val located=location(id);val next=ProjectGateDrafts.resolve(located.data,queue,id,this@ProjectGateEntriesTest.claim,result)
            if(located.storage==storage)root=next.data else children[located.storage]=next.data;queue=next.queue;return next
        }
        fun stamps(located:ProjectGateDrafts.Located)=located.stamps+mapOf(queueKey to snapshot(queueKey).stamp,directoryKey to "b".repeat(64),projectKey to "c".repeat(64))
    }
    private fun receipt(id:String)=JSONObject().put("ok",true).put("operation","gate_add").put("projectId",project)
        .put("entryId",if(id==first)request else claim).put("submissionId",id)
    private fun pendingA()=State().also {it.save("Entry A");it.submit(first)}
    private fun twoPending()=pendingA().also {it.next();it.save("Entry B");it.submit(second)}

    @Test fun firstSaveAllocatesAStableDraftIdentityAndQueueHoldsNeverRenewItsRawToken() {
        val state=State();assertNull(ProjectGateDrafts.draftId(state.root))
        state.save("Entry A");val id=ProjectGateDrafts.draftId(state.root);val previous=state.token()
        state.save("Updated A");assertEquals(id,ProjectGateDrafts.draftId(state.root));assertNotEquals(previous,state.token())
        assertEquals(state.token(),ProjectGateDrafts.token(storage,state.root,true,true))
        assertThrows(IllegalArgumentException::class.java) {ProjectGateDrafts.save(storage,state.root,true,state.queue,previous,raw("Stale binding"))}
    }
    @Test fun explicitNextRetainsTheExactSubmittedSourceAndDoesNotEnqueueOrSendTheBlankDraft() {
        val state=pendingA();val original=state.root.getJSONObject("slot").toString();val queued=state.queue.toString();val oldId=ProjectGateDrafts.draftId(state.root)
        val next=state.next();assertEquals(2,state.root.getInt("format"));assertNotEquals(oldId,ProjectGateDrafts.draftId(state.root))
        assertEquals(original,requireNotNull(next.child).getJSONObject("slot").toString());assertEquals(queued,state.queue.toString())
        assertFalse(state.root.getJSONObject("slot").has("submission"));assertEquals(ProjectGateCommands.seed().toString(),state.root.getJSONObject("slot").getJSONObject("values").toString())
        val ref=state.index.getJSONObject("entries").getJSONObject(first)
        assertEquals(ProjectGateDrafts.childKey(storage,first),ref.getString("key"));assertFalse(ref.has("status"));assertFalse(ref.has("receipt"))
        assertThrows(IllegalArgumentException::class.java) {ProjectGateDrafts.writeNext(storage,state.root,state.index,state.queue,true,state.token(),second)}
    }
    @Test fun anUnsubmittedFormCannotBeParkedAndLostNextAckRetryCannotClearANewerBEdit() {
        val state=pendingA();val token=state.token();val next=state.next(expected=token);val blank=state.root.toString();val index=state.index.toString()
        val retry=ProjectGateDrafts.writeNext(storage,state.root,state.index,state.queue,true,token,request)
        assertTrue(retry.already);assertNull(retry.child);assertEquals(blank,retry.data.toString());assertEquals(index,retry.index.toString())
        assertThrows(IllegalArgumentException::class.java) {ProjectGateDrafts.writeNext(storage,state.root,state.index,state.queue,true,state.token(),second)}
        state.save("B edited in another binding");val edited=state.root.toString()
        assertThrows(IllegalArgumentException::class.java) {ProjectGateDrafts.writeNext(storage,state.root,state.index,state.queue,true,token,request)}
        assertEquals(edited,state.root.toString());assertEquals("Entry A",requireNotNull(next.child).getJSONObject("slot").getJSONObject("values").getJSONObject("form").getString("description"))
    }
    @Test fun anEarlierReceiptMayArriveBeforeTheSameNextRequestIsRetriedWithoutChangingB() {
        val state=pendingA();state.claim(first);val oldToken=state.token();state.next(expected=oldToken)
        val blank=state.root.toString();val index=state.index.toString();state.resolve(first,receipt(first))
        val retry=state.next(expected=oldToken);assertTrue(retry.already);assertEquals(blank,state.root.toString());assertEquals(index,state.index.toString())
        assertEquals("done",state.children.getValue(ProjectGateDrafts.childKey(storage,first)).getJSONObject("slot").getJSONObject("submission").getString("phase"))
    }
    @Test fun knownProtectedPendingEntriesCanDispatchSeriallyWhileAnotherRawDraftKeepsItsIdentity() {
        val state=twoPending();state.next(third);state.save("Unfinished C");val raw=state.root.toString();val token=state.token();val index=state.index.toString()
        val firstClaim=state.claim(first);assertTrue(firstClaim.claimed)
        val heldQueue=state.queue.toString();val originalB=state.children.getValue(ProjectGateDrafts.childKey(storage,second)).toString()
        val waiting=state.claim(second);assertFalse(waiting.claimed);assertEquals(heldQueue,state.queue.toString())
        assertEquals(originalB,waiting.data.toString());assertEquals("pending",waiting.row.getString("state"));assertFalse(waiting.row.getJSONObject("projectGate").has("receiptVersion"))
        assertTrue(state.resolve(first,receipt(first)).acknowledged);assertTrue(state.claim(second).claimed);assertTrue(state.resolve(second,receipt(second)).acknowledged)
        assertEquals(raw,state.root.toString());assertEquals(token,state.token());assertEquals(index,state.index.toString())
        assertEquals(listOf("done","done"),(0 until state.queue.getJSONArray("rows").length()).map {state.queue.getJSONArray("rows").getJSONObject(it).getString("state")})
    }
    @Test fun uncertaintyOrLegacyEvidenceHoldsSubmitAndClaimButStillPermitsRawCapture() {
        val state=twoPending();state.next(third);state.claim(first);state.resolve(first,JSONObject())
        val beforeB=state.children.getValue(ProjectGateDrafts.childKey(storage,second)).toString();val queued=state.queue.toString()
        assertFalse(state.claim(second).claimed);assertEquals(queued,state.queue.toString());assertEquals(beforeB,state.children.getValue(ProjectGateDrafts.childKey(storage,second)).toString())
        state.save("C captured while A is uncertain");val proofs=state.proofs();val view=ProjectGateDrafts.view(storage,state.root,true,state.queue,proofs::contains,state.index.getJSONObject("entries").length())
        assertTrue(view.getBoolean("canSaveDraft"));assertFalse(view.getBoolean("conflict"));assertFalse(view.getBoolean("canSubmit"))
        assertThrows(IllegalArgumentException::class.java) {state.submit(third)}
        val legacy=copy(state.queue.getJSONArray("rows").getJSONObject(0)).put("key",request).apply {remove("projectGate");put("state","pending")}
        val malformed=JSONObject().put("rows",JSONArray().put(legacy).put(JSONObject().put("key",second).put("kind","site").put("projectGate",JSONObject()).put("state","review")))
        val saved=ProjectGateDrafts.save(storage,state.root,true,malformed,state.token(),raw("Raw remains writable"))
        assertTrue(ProjectGateDrafts.view(storage,saved,true,malformed).getBoolean("canSaveDraft"));assertFalse(ProjectGateDrafts.view(storage,saved,true,malformed).getBoolean("canSubmit"))
        assertThrows(IllegalArgumentException::class.java) {ProjectGateDrafts.save(storage,state.root,false,state.queue,state.token(),raw("Permission denied"))}
    }
    @Test fun deniedUnattemptedClaimsRemainPendingAndExistingReviewCopiesCannotBeRearmed() {
        val state=pendingA();val source=state.root.toString();val queued=state.queue.toString()
        val held=state.claim(first,false);assertFalse(held.claimed);assertEquals(source,held.data.toString());assertEquals(queued,held.queue.toString())
        assertTrue(state.claim(first).claimed);state.resolve(first,JSONObject())
        assertThrows(IllegalArgumentException::class.java) {state.claim(first)}
    }
    @Test fun onlyProvenSameScopePendingSourcesAreExemptFromMutualHolds() {
        val state=twoPending();val ref=copy(state.index.getJSONObject("entries").getJSONObject(first));val childKey=ProjectGateDrafts.childKey(storage,first)
        assertTrue(state.proofs().ids.contains(first))
        val original=state.children.getValue(childKey)
        for(bad in listOf(copy(original).put("owner","$project:$project"),copy(original).apply {getJSONObject("slot").getJSONObject("values").getJSONObject("form").put("description","Different text")},
            copy(original).apply {getJSONObject("slot").put("epoch",request)})) {
            state.children[childKey]=bad;val proofs=state.proofs();assertFalse(proofs.ids.contains(first))
            val held=ProjectGateDrafts.claim(state.root,state.queue,second,claim,true,proofs::contains);assertFalse(held.claimed)
        }
        state.children.remove(childKey);assertFalse(state.proofs().ids.contains(first));state.children[childKey]=original
        state.index.getJSONObject("entries").put(first,copy(ref).put("inputFingerprint","f".repeat(64)));assertFalse(state.proofs().ids.contains(first))
    }
    @Test fun childLookupReadsNoActiveFormOrUnrelatedDoneBodiesAndLegacyFallbackPinsChildAbsence() {
        val state=pendingA();state.reads.clear();val root=state.location(first)
        assertEquals(storage,root.storage);assertEquals("",root.stamps.getValue(ProjectGateDrafts.childKey(storage,first)))
        assertEquals(setOf(indexKey,storage,ProjectGateDrafts.childKey(storage,first)),state.reads.toSet())
        state.next();state.save("B");state.reads.clear();val child=state.location(first)
        assertEquals(ProjectGateDrafts.childKey(storage,first),child.storage);assertFalse(child.stamps.containsKey(storage))
        assertEquals(listOf(indexKey,ProjectGateDrafts.childKey(storage,first)),state.reads)
        val rogue=State();rogue.save("Original root");rogue.submit(first);rogue.children[ProjectGateDrafts.childKey(storage,first)]=copy(requireNotNull(state.children[child.storage]))
        assertThrows(IllegalArgumentException::class.java) {rogue.location(first)}
    }
    @Test fun oldRootReceiptProofFailsAfterTransferAndNewChildProofIgnoresActiveRawChanges() {
        val state=pendingA();state.claim(first);val root=state.location(first);val rootProof=ProjectGateDrafts.prepareReceipt(root.data,state.queue,first,state.stamps(root)).getString("receiptProof")
        state.next();val child=state.location(first)
        assertThrows(IllegalArgumentException::class.java) {ProjectGateDrafts.reconcile(child.data,state.queue,first,rootProof,receipt(first),state.stamps(child))}
        val proof=ProjectGateDrafts.prepareReceipt(child.data,state.queue,first,state.stamps(child)).getString("receiptProof")
        state.save("New B text");val raw=state.root.toString();val current=state.location(first)
        val checked=ProjectGateDrafts.reconcile(current.data,state.queue,first,proof,receipt(first),state.stamps(current))
        assertTrue(checked.acknowledged);assertEquals(raw,state.root.toString());assertEquals(first,checked.row.getString("key"))
    }
    @Test fun retainedHistoryReportsLivePhasesAndOnlyAnExactDoneReceiptCreatesAnEntryIdentity() {
        val state=twoPending();state.next(third);state.claim(first)
        var firstItem=ProjectGateDrafts.retainedHistory(state.root,state.index,first,state.children.getValue(ProjectGateDrafts.childKey(storage,first)),state.queue)
        assertEquals("sending",firstItem.getString("status"));assertFalse(firstItem.has("entryId"));assertEquals(first,firstItem.getString("submissionId"))
        state.resolve(first,receipt(first));state.queue.getJSONArray("rows").remove(0)
        firstItem=ProjectGateDrafts.retainedHistory(state.root,state.index,first,state.children.getValue(ProjectGateDrafts.childKey(storage,first)),state.queue)
        assertEquals("done",firstItem.getString("status"));assertEquals(request,firstItem.getString("entryId"))
        val secondItem=ProjectGateDrafts.retainedHistory(state.root,state.index,second,state.children.getValue(ProjectGateDrafts.childKey(storage,second)),state.queue)
        assertEquals("pending",secondItem.getString("status"));assertEquals(raw("Entry B").toString(),secondItem.getJSONObject("values").toString())
    }
    @Test fun combinedArchiveAndRetainedAdmissionIsBoundedWithoutDroppingEitherOriginal() {
        val state=pendingA();val original=state.root.toString()
        state.root.put("archives",JSONObject().apply {repeat(128){put(LocalWork.digest("old-$it"),JSONObject())}})
        assertThrows(IllegalArgumentException::class.java) {state.next()};assertEquals(0,state.index.getJSONObject("entries").length());assertTrue(state.children.isEmpty())
        assertEquals(JSONObject(original).getJSONObject("slot").toString(),state.root.getJSONObject("slot").toString())
        val roomy=State();roomy.save("New raw");val queue=JSONObject().put("rows",JSONArray().apply {repeat(250){put(JSONObject().put("key",UUID.randomUUID().toString()).put("kind","boq").put("state","done"))}})
        assertThrows(IllegalArgumentException::class.java) {ProjectGateDrafts.submit(storage,roomy.root,true,queue,roomy.token(),first)}
    }
    @Test fun nextEntryTransactionRollsBackOnEveryRaceOrFailureAndRawSaveIgnoresQueueChanges() {
        val app=RuntimeEnvironment.getApplication();val path=File(app.noBackupFilesDir,"gate-entries-${UUID.randomUUID()}.sqlite")
        fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"gate-entries-${LocalWork.digest(key)}.legacy"))
        WorkspaceDb(app,path).use {db->
            val state=pendingA();val originalToken=state.token();val next=ProjectGateDrafts.writeNext(storage,state.root,state.index,state.queue,true,originalToken,request)
            val childKey=ProjectGateDrafts.childKey(storage,first)
            val initial=linkedMapOf(storage to state.root,queueKey to state.queue,directoryKey to JSONObject().put("directory","current"),projectKey to JSONObject().put("gate","current"))
            for((key,value) in initial)db.saveJson(key,legacy(key),value){_,bytes->bytes}
            fun snapshot(key:String)=db.editorSnapshot(key,legacy(key)){_,bytes->bytes}
            val keys=initial.keys+setOf(indexKey,childKey)
            fun expected()=keys.associateWith {snapshot(it).stamp}
            val writes=linkedMapOf(storage to next.data,indexKey to next.index,childKey to requireNotNull(next.child))
            for(changed in keys) {
                val before=expected();val original=snapshot(changed).value
                db.saveJson(changed,legacy(changed),copy(original).put("race",UUID.randomUUID().toString())){_,bytes->bytes}
                val after=expected();assertFalse(db.editorTransaction(before,writes,::legacy,{true}){_,bytes->bytes});assertEquals(after,expected())
                if(original.length()==0)db.forget(changed,legacy(changed)) else db.saveJson(changed,legacy(changed),original){_,bytes->bytes}
            }
            val before=expected()
            assertThrows(IllegalStateException::class.java) {db.editorTransaction(before,writes,::legacy,{true}){id,bytes->if(id==childKey)error("Full disk") else bytes}}
            assertEquals(before,expected());assertEquals(0,snapshot(childKey).value.length());assertEquals(0,snapshot(indexKey).value.length())
            var checks=0
            assertThrows(IllegalStateException::class.java) {db.editorTransaction(before,writes,::legacy,{++checks==1}){_,bytes->bytes}}
            assertEquals(before,expected())
            assertTrue(db.editorTransaction(before,writes,::legacy,{true}){_,bytes->bytes})
            val active=snapshot(storage);val saved=ProjectGateDrafts.save(storage,active.value,true,state.queue,ProjectGateDrafts.token(storage,active.value,true,false),raw("New B text"))
            val rawExpected=mapOf(storage to active.stamp,directoryKey to snapshot(directoryKey).stamp,projectKey to snapshot(projectKey).stamp)
            val claimed=ProjectGateDrafts.claim(snapshot(childKey).value,snapshot(queueKey).value,first,claim,true)
            val claimExpected=listOf(childKey,indexKey,queueKey,directoryKey,projectKey).associateWith {snapshot(it).stamp}
            assertTrue(db.editorTransaction(claimExpected,mapOf(childKey to claimed.data,queueKey to claimed.queue),::legacy,{true}){_,bytes->bytes})
            assertTrue(db.editorTransaction(rawExpected,mapOf(storage to saved),::legacy,{true}){_,bytes->bytes})
            assertThrows(IllegalArgumentException::class.java) {ProjectGateDrafts.writeNext(storage,snapshot(storage).value,snapshot(indexKey).value,snapshot(queueKey).value,true,originalToken,request)}
            assertEquals(raw("Entry A").toString(),snapshot(childKey).value.getJSONObject("slot").getJSONObject("values").toString())
            assertEquals(raw("New B text").toString(),snapshot(storage).value.getJSONObject("slot").getJSONObject("values").toString())
        }
    }
}
