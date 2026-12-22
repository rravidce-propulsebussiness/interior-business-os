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
class ProjectGateDraftsTest {
    private val project="11111111-1111-4111-8111-111111111111"
    private val other="22222222-2222-4222-8222-222222222222"
    private val operation="33333333-3333-4333-8333-333333333333"
    private val claim="44444444-4444-4444-8444-444444444444"
    private val entry="55555555-5555-4555-8555-555555555555"
    private val owner="$other:$entry"
    private val menu="a".repeat(64)
    private val storage=ProjectGateDrafts.key(owner,menu,project)
    private val queueKey=EditorRecovery.store(owner,menu)
    private val directoryKey="$queueKey:quotation-options:module:projects"
    private val projectKey="$queueKey:quotation-options:module:project-workspaces:$project"
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    private fun empty()=ProjectGateDrafts.document(owner,menu,project,JSONObject())
    private fun queue()=JSONObject().put("rows",JSONArray())
    private fun raw(description:String="  Original gate entry\n保留  ",notes:String="\tNotes / </ >  ",kind:String="labour")=
        JSONObject().put("form",JSONObject().put("kind",kind).put("description",description).put("notes",notes))
    private fun saved(values:JSONObject=raw()):JSONObject {
        val data=empty();return ProjectGateDrafts.save(storage,data,true,queue(),ProjectGateDrafts.token(storage,data,true,false),values)
    }
    private fun pending():ProjectGateDrafts.Submission {
        val data=saved();return ProjectGateDrafts.submit(storage,data,true,queue(),ProjectGateDrafts.token(storage,data,true,false),operation)
    }
    private fun sending():ProjectGateDrafts.Transition {
        val value=pending();return ProjectGateDrafts.claim(value.data,value.queue,operation,claim,true)
    }
    private fun uncertain():ProjectGateDrafts.Transition {
        val value=sending();return ProjectGateDrafts.resolve(value.data,value.queue,operation,claim,JSONObject())
    }
    private fun receipt()=JSONObject().put("ok",true).put("operation","gate_add").put("projectId",project).put("entryId",entry).put("submissionId",operation)
    private fun done():ProjectGateDrafts.Transition {
        val value=sending();return ProjectGateDrafts.resolve(value.data,value.queue,operation,claim,receipt())
    }
    private fun stamps()=listOf(storage,queueKey,directoryKey,projectKey).associateWith {LocalWork.digest(it)}
    private fun proof(data:JSONObject,queue:JSONObject,expected:Map<String,String> = stamps())=
        ProjectGateDrafts.prepareReceipt(data,queue,operation,expected).getString("receiptProof")

    @Test fun unfinishedRawTextIsIndependentPerProjectAndNeverCreatesACommand() {
        val incomplete=raw("  ","\nUnfinished notes","");val data=saved(incomplete)
        val view=ProjectGateDrafts.view(storage,data,true,queue())
        assertEquals(incomplete.toString(),view.getJSONObject("values").toString());assertEquals("draft",view.getString("status"))
        assertFalse(view.getBoolean("canStartAnother"));assertFalse(data.getJSONObject("slot").has("submission"))
        val another=ProjectGateDrafts.document(owner,menu,other,JSONObject())
        assertTrue(ProjectGateDrafts.view(ProjectGateDrafts.key(owner,menu,other),another,true,queue()).isNull("values"))
        assertThrows(IllegalArgumentException::class.java) {ProjectGateDrafts.submit(storage,data,true,queue(),view.getString("token"),operation)}
        assertEquals(incomplete.toString(),data.getJSONObject("slot").getJSONObject("values").toString())
    }
    @Test fun staleTokensOwnerMenuAndRevokedWriteCapabilityCannotOverwriteEarlierRaw() {
        val original=empty();val token=ProjectGateDrafts.token(storage,original,true,false);val data=saved()
        assertThrows(IllegalArgumentException::class.java) {ProjectGateDrafts.save(storage,data,true,queue(),token,raw("Overwrite"))}
        assertThrows(IllegalArgumentException::class.java) {ProjectGateDrafts.save(storage,data,false,queue(),ProjectGateDrafts.token(storage,data,true,false),raw("Overwrite"))}
        assertThrows(IllegalArgumentException::class.java) {ProjectGateDrafts.document("$entry:$entry",menu,project,data)}
        assertThrows(IllegalArgumentException::class.java) {ProjectGateDrafts.document(owner,"b".repeat(64),project,data)}
        assertEquals(raw().toString(),data.getJSONObject("slot").getJSONObject("values").toString())
        val view=ProjectGateDrafts.view(storage,data,false,queue());assertTrue(view.getBoolean("conflict"));assertFalse(view.getBoolean("canStartAnother"))
    }
    @Test fun canonicalTextUsesAsciiSpaceTrimCodePointsAndExactJsonbBytesWithoutRewritingRaw() {
        assertThrows(IllegalArgumentException::class.java) {ProjectGateCommands.derive(project,raw("😀😀"))}
        for(description in listOf("😀😀x","\t\nx","\u00a0\tx","😀".repeat(1500))) {
            val value=raw(description,"")
            assertEquals(description,ProjectGateCommands.derive(project,value).getJSONObject("values").getString("description"))
        }
        val astral=raw("abc","😀".repeat(3000));ProjectGateCommands.derive(project,astral)
        val padded=raw(" ".repeat(2000)+"abc"+" ".repeat(2000),"");assertTrue(ProjectGateCommands.valid(ProjectGateCommands.derive(project,padded)))
        assertThrows(IllegalArgumentException::class.java) {ProjectGateCommands.derive(project,raw("😀".repeat(1501),""))}
        assertThrows(IllegalArgumentException::class.java) {ProjectGateCommands.derive(project,raw("abc","😀".repeat(3001)))}
        ProjectGateCommands.validateValues(raw("a\u0000b"))
        assertThrows(IllegalArgumentException::class.java) {ProjectGateCommands.derive(project,raw("a\u0000b"))}
        val retained=saved();val before=retained.toString();val token=ProjectGateDrafts.token(storage,retained,true,false)
        for(bad in listOf("a\ud800b","a\udc00b")) {
            assertThrows(IllegalArgumentException::class.java) {ProjectGateCommands.validateValues(raw(bad))}
            assertThrows(IllegalArgumentException::class.java) {ProjectGateDrafts.save(storage,retained,true,queue(),token,raw(bad))}
            assertEquals(before,retained.toString())
        }
        val form=raw("abc","\u0001".repeat(2657)+"/////").getJSONObject("form")
        // Canonical jsonb text is exactly 16,000 bytes, including five slash bytes.
        assertTrue(ProjectGateCommands.inputFits(form))
        ProjectGateCommands.derive(project,JSONObject().put("form",copy(form)))
        form.put("notes",form.getString("notes")+"/");assertFalse(ProjectGateCommands.inputFits(form))
        val exact=raw("abc","/".repeat(3000));assertTrue(ProjectGateCommands.valid(ProjectGateCommands.derive(project,exact)))
        ProjectGateCommands.validateValues(raw(" ".repeat(16000)))
        assertThrows(IllegalArgumentException::class.java) {ProjectGateCommands.validateValues(raw("x".repeat(16001)))}
    }
    @Test fun onlyTheFixedAppendAndStrictCurrentGateCapabilityAreAccepted() {
        for(kind in ProjectGateCommands.kinds)assertTrue(ProjectGateCommands.valid(ProjectGateCommands.derive(project,raw(kind=kind))))
        val input=ProjectGateCommands.derive(project,raw())
        assertFalse(input.has("version"));assertEquals(0,input.getJSONObject("target").length())
        assertFalse(ProjectGateCommands.valid(copy(input).put("version",0)))
        assertFalse(ProjectGateCommands.valid(copy(input).put("target",JSONObject().put("id",entry))))
        assertFalse(ProjectGateCommands.valid(copy(input).put("operation","survey")))
        val header=JSONObject().put("projectAccess",JSONObject().put("gate",JSONObject().put("schemaVersion",1).put("complete",true).put("submit",true)))
        assertTrue(ProjectGateCommands.writable(header))
        for(field in listOf("schemaVersion","complete","submit")) {
            val missing=copy(header);missing.getJSONObject("projectAccess").getJSONObject("gate").remove(field);assertFalse(ProjectGateCommands.writable(missing))
            val string=copy(header);string.getJSONObject("projectAccess").getJSONObject("gate").put(field,if(field=="schemaVersion")"1" else "true");assertFalse(ProjectGateCommands.writable(string))
        }
        header.getJSONObject("projectAccess").getJSONObject("gate").put("submit",false);assertFalse(ProjectGateCommands.writable(header))
    }
    @Test fun onlyCanonicalLabourRouteMayOpenSubmitOrRestartWhilePinnedRawSaveCanFinishAfterNavigation() {
        val path="/dashboard/projects/$project/labour"
        for(action in listOf("read","submit","startAnother","writeNext","history")) {
            assertTrue(ProjectGateDrafts.route(Uri.parse(path),project,action))
            for(bad in listOf("$path?","$path?id=$project","$path/",path.replace("labour","%6cabour"),"/dashboard/projects/$other/labour","/dashboard"))
                assertFalse(ProjectGateDrafts.route(Uri.parse(bad),project,action))
        }
        assertTrue(ProjectGateDrafts.route(Uri.parse("/dashboard/projects/$other/timeline"),project,"save"))
        assertFalse(ProjectGateDrafts.route(Uri.parse("/dashboard-old"),project,"save"))
        assertFalse(ProjectGateDrafts.route(Uri.parse(path),project,"unknown"))
        val data=saved();val token=ProjectGateDrafts.token(storage,data,true,false)
        assertThrows(IllegalArgumentException::class.java) {ProjectGateDrafts.save(storage,data,true,queue(),LocalWork.digest("foreign session"),raw("Lost tail"))}
        assertEquals("Lost tail",ProjectGateDrafts.save(storage,data,true,queue(),token,raw("Lost tail")).getJSONObject("slot").getJSONObject("values").getJSONObject("form").getString("description"))
    }
    @Test fun projectReadScopeAndMembershipRemainRequiredWhenGateWritePermissionIsLost() {
        val now=10000L;val row=uncertain().row
        val header=JSONObject().put("module","project-workspaces:$project").put("mobileScope",owner).put("version","b".repeat(64))
            .put("verified",now).put("leaseMs",OfflineGrant.DAY).put("projectAccess",JSONObject().put("projectId",project).put("organizationId",entry)
                .put("gate",JSONObject().put("schemaVersion",1).put("complete",true).put("submit",false)))
        fun policy(current:JSONObject,member:Boolean=true)=EditorAccess.Policy(owner,menu,"session",now,true,
            {if(it=="sites")JSONObject().put("module","sites").put("mobileScope",owner).put("version","c".repeat(64)).put("verified",now) else current},
            {JSONObject()},{JSONObject()},{false},{member},{false})
        assertFalse(ProjectGateCommands.writable(header));assertTrue(policy(header).allows(row))
        assertFalse(policy(header,false).allows(row));assertFalse(policy(JSONObject()).allows(row))
        assertFalse(policy(copy(header).put("verified",now-OfflineGrant.DAY)).allows(row))
        assertFalse(policy(copy(header).put("mobileScope","$project:$entry")).allows(row))
        val retained=ProjectGateCommands.merge(JSONArray().put(row),JSONArray(),policy(header,false)::allows,true)
        assertEquals(row.toString(),retained.getJSONObject(0).toString())
    }
    @Test fun explicitSubmitUsesOneImmutableUuidAndRetainsOriginalFormAcrossRetry() {
        val value=pending();val row=value.row;val submitted=value.data.getJSONObject("slot").getJSONObject("submission")
        assertTrue(ProjectGateDrafts.ready(row));assertFalse(row.getJSONObject("projectGate").has("receiptVersion"))
        assertEquals(raw().getJSONObject("form").toString(),row.getJSONObject("input").getJSONObject("values").toString())
        val repeated=ProjectGateDrafts.submit(storage,value.data,true,value.queue,submitted.getString("sourceToken"),operation)
        assertTrue(repeated.already);assertEquals(value.queue.toString(),repeated.queue.toString())
        assertThrows(IllegalArgumentException::class.java) {ProjectGateDrafts.submit(storage,value.data,true,value.queue,submitted.getString("sourceToken"),entry)}
        assertThrows(IllegalArgumentException::class.java) {ProjectGateDrafts.save(storage,value.data,true,value.queue,ProjectGateDrafts.token(storage,value.data,true,false),raw("New text"))}
    }
    @Test fun onlyAnAuthorizedDurableFirstClaimEnablesReceiptLookup() {
        val value=pending();val denied=ProjectGateDrafts.claim(value.data,value.queue,operation,claim,false)
        assertFalse(denied.claimed);assertEquals("pending",denied.row.getString("state"));assertFalse(ProjectGateDrafts.receiptReady(denied.row))
        assertEquals(value.data.toString(),denied.data.toString());assertEquals(value.queue.toString(),denied.queue.toString())
        assertFalse(denied.data.getJSONObject("slot").getJSONObject("submission").has("receiptVersion"))
        assertThrows(IllegalArgumentException::class.java) {proof(denied.data,denied.queue)}
        val claimed=sending();assertTrue(claimed.claimed);assertTrue(ProjectGateDrafts.receiptReady(claimed.row))
        assertEquals(1,claimed.data.getJSONObject("slot").getJSONObject("submission").getInt("receiptVersion"))
        val old=copy(claimed.data);old.getJSONObject("slot").getJSONObject("submission").remove("receiptVersion")
        assertThrows(IllegalArgumentException::class.java) {proof(old,claimed.queue)}
        assertThrows(IllegalArgumentException::class.java) {ProjectGateDrafts.claim(claimed.data,claimed.queue,operation,entry,true)}
    }
    @Test fun exactFiveFieldReceiptRetainsRawAndEntryIdentityWithoutInventingAVersion() {
        val claimed=sending()
        for(bad in listOf(JSONObject(),copy(receipt()).put("ok","true"),copy(receipt()).put("projectId",other),copy(receipt()).put("submissionId",entry),
            copy(receipt()).put("entryId","not-an-id"),copy(receipt()).put("version",1),copy(receipt()).apply {remove("entryId")})) {
            val held=ProjectGateDrafts.resolve(claimed.data,claimed.queue,operation,claim,bad)
            assertFalse(held.acknowledged);assertEquals("review",held.row.getString("state"))
            assertEquals(claimed.row.getJSONObject("input").toString(),held.row.getJSONObject("input").toString())
        }
        val acknowledged=done();assertTrue(acknowledged.acknowledged);assertEquals(entry,acknowledged.row.getString("remote"))
        assertEquals(receipt().toString(),acknowledged.data.getJSONObject("slot").getJSONObject("submission").getJSONObject("receipt").toString())
        assertEquals(raw().toString(),acknowledged.data.getJSONObject("slot").getJSONObject("values").toString())
        assertFalse(acknowledged.data.getJSONObject("slot").has("version"))
        assertThrows(IllegalArgumentException::class.java) {ProjectGateDrafts.resolve(claimed.data,claimed.queue,operation,entry,receipt())}
    }
    @Test fun missingReceiptIsReadOnlyAndAnExactOriginalReceiptResolvesSendingOrReview() {
        for(value in listOf(sending(),uncertain())) {
            val before=value.data.toString();val queued=value.queue.toString();val proof=proof(value.data,value.queue)
            val missing=ProjectGateDrafts.reconcile(value.data,value.queue,operation,proof,JSONObject().put("ok",false),stamps())
            assertFalse(missing.acknowledged);assertEquals(before,missing.data.toString());assertEquals(queued,missing.queue.toString())
            val checked=ProjectGateDrafts.reconcile(value.data,value.queue,operation,proof,receipt(),stamps())
            assertTrue(checked.acknowledged);assertEquals("done",checked.row.getString("state"));assertEquals(raw().toString(),checked.data.getJSONObject("slot").getJSONObject("values").toString())
            assertEquals(before,value.data.toString());assertEquals(queued,value.queue.toString())
        }
    }
    @Test fun receiptProofRejectsWrongSourceQueueScopeAndEveryChangedGrantStamp() {
        val value=uncertain();val expected=stamps();val proof=proof(value.data,value.queue,expected)
        for(key in expected.keys)assertThrows(IllegalArgumentException::class.java) {
            ProjectGateDrafts.reconcile(value.data,value.queue,operation,proof,receipt(),expected+mapOf(key to LocalWork.digest("changed:$key")))
        }
        val changed=copy(value.data);changed.getJSONObject("slot").getJSONObject("values").getJSONObject("form").put("description","Changed text")
        assertThrows(IllegalArgumentException::class.java) {ProjectGateDrafts.reconcile(changed,value.queue,operation,proof,receipt(),expected)}
        val wrong=copy(value.queue);wrong.getJSONArray("rows").getJSONObject(0).getJSONObject("projectGate").put("epoch",entry)
        assertThrows(IllegalArgumentException::class.java) {ProjectGateDrafts.reconcile(value.data,wrong,operation,proof,receipt(),expected)}
        assertThrows(IllegalArgumentException::class.java) {ProjectGateDrafts.prepareReceipt(copy(value.data).put("menu","b".repeat(64)),value.queue,operation,expected)}
        val send=ProjectGateCommands.envelope(owner,value.row.getJSONObject("input"),operation,false)
        val lookup=ProjectGateCommands.envelope(owner,value.row.getJSONObject("input"),operation,true)
        assertEquals("project-gate",send.getString("kind"));assertEquals("project-gate-receipt",lookup.getString("kind"));assertFalse(lookup.has("receiptOnly"))
        assertEquals(setOf("owner","kind","input","submissionId"),lookup.keys().asSequence().toSet())
    }
    @Test fun acknowledgedRestartArchivesFullRawReceiptAndOnlySeedsAnExplicitEmptyNextEntry() {
        val value=done();val pruned=queue();val oldToken=ProjectGateDrafts.token(storage,value.data,true,false)
        assertTrue(ProjectGateDrafts.view(storage,value.data,true,pruned).getBoolean("canStartAnother"))
        val restart=ProjectGateDrafts.startAnother(storage,value.data,true,pruned,oldToken,entry)
        val metadata=restart.data.getJSONObject("archives").getJSONObject(restart.archiveId);val archive=requireNotNull(restart.archive)
        val history=ProjectGateDrafts.historyItem(restart.data,restart.archiveId,metadata,archive)
        assertEquals(raw().toString(),history.getJSONObject("values").toString());assertEquals(operation,history.getString("submissionId"));assertEquals(entry,history.getString("entryId"))
        assertEquals(ProjectGateCommands.seed().toString(),restart.data.getJSONObject("slot").getJSONObject("values").toString())
        assertFalse(restart.data.getJSONObject("slot").has("submission"));assertEquals(0,pruned.getJSONArray("rows").length())
        val retry=ProjectGateDrafts.startAnother(storage,restart.data,true,pruned,oldToken,entry)
        assertTrue(retry.already);assertEquals(restart.archiveId,retry.archiveId);assertNull(retry.archive)
        assertThrows(IllegalArgumentException::class.java) {ProjectGateDrafts.startAnother(storage,restart.data,true,pruned,"wrong",entry)}
        val corrupt=copy(archive).put("raw",copy(value.data.getJSONObject("slot")).put("values",raw("Corrupt")).toString())
        assertThrows(IllegalArgumentException::class.java) {ProjectGateDrafts.archived(restart.data,restart.archiveId,metadata,corrupt)}
        assertThrows(IllegalArgumentException::class.java) {ProjectGateDrafts.startAnother(storage,value.data,false,pruned,oldToken,entry)}
    }
    @Test fun pendingUncertainLegacyAndArchiveLimitsCannotBeClearedByStartingAnother() {
        for(value in listOf(pending().let {ProjectGateDrafts.Transition(it.data,it.queue,it.row)},sending(),uncertain())) {
            assertFalse(ProjectGateDrafts.view(storage,value.data,true,value.queue).getBoolean("canStartAnother"))
            assertThrows(IllegalArgumentException::class.java) {ProjectGateDrafts.startAnother(storage,value.data,true,value.queue,ProjectGateDrafts.token(storage,value.data,true,false),entry)}
        }
        val value=done();val legacy=copy(pending().row).put("key",other).apply {remove("projectGate")};val held=JSONObject().put("rows",JSONArray().put(legacy))
        assertFalse(ProjectGateDrafts.view(storage,value.data,true,held).getBoolean("canStartAnother"))
        assertThrows(IllegalArgumentException::class.java) {ProjectGateDrafts.startAnother(storage,value.data,true,held,ProjectGateDrafts.token(storage,value.data,true,false),entry)}
        val full=copy(value.data).put("archives",JSONObject().apply {repeat(128){put(LocalWork.digest("history-$it"),JSONObject())}})
        assertThrows(IllegalArgumentException::class.java) {ProjectGateDrafts.startAnother(storage,full,true,queue(),ProjectGateDrafts.token(storage,full,true,false),entry)}
        assertEquals(raw().toString(),full.getJSONObject("slot").getJSONObject("values").toString())
    }
    @Test fun legacyInterlocksAndGenericMergesCannotConvertRetargetRearmOrDropEvidence() {
        val value=pending();val legacy=copy(value.row).apply {remove("projectGate")}
        assertTrue(ProjectGateCommands.held(JSONObject().put("rows",JSONArray().put(legacy)),project))
        val otherItem=copy(legacy).put("input",JSONObject().put("operation","schedule").put("projectId",project))
        assertFalse(ProjectGateCommands.held(JSONObject().put("rows",JSONArray().put(otherItem)),project))
        otherItem.put("state","sending");assertTrue(ProjectGateCommands.held(JSONObject().put("rows",JSONArray().put(otherItem)),project))
        assertThrows(IllegalStateException::class.java) {ProjectGateCommands.merge(JSONArray().put(otherItem),JSONArray().put(legacy),{true},true)}
        val retargeted=copy(legacy);retargeted.getJSONObject("input").put("projectId",other)
        assertThrows(IllegalArgumentException::class.java) {ProjectGateCommands.merge(JSONArray().put(legacy),JSONArray().put(retargeted),{true},true)}
        for(state in listOf("review","done"))assertThrows(IllegalArgumentException::class.java) {ProjectGateCommands.merge(JSONArray().put(copy(legacy).put("state",state)),JSONArray().put(legacy),{true},true)}
        assertThrows(IllegalArgumentException::class.java) {ProjectGateCommands.merge(JSONArray().put(value.row),JSONArray().put(copy(value.row).put("state","done")),{true},true)}
        val retained=ProjectGateCommands.merge(JSONArray().put(value.row).put(copy(legacy).put("key",other)),JSONArray(),{false},true)
        assertEquals(2,retained.length());assertTrue(DocumentSync.ready(legacy))
        assertThrows(IllegalArgumentException::class.java) {DocumentSync.resolve(copy(value.row),receipt())}
    }
    @Test fun gateAndPlanningReceiptChecksShareOneBoundedRotatingPass() {
        val value=uncertain();val rows=JSONArray()
        repeat(5){i->rows.put(copy(value.row).put("key","77777777-7777-4777-8777-${i.toString().padStart(12,'0')}"))}
        val target=ProjectScheduleSources.Target(project,other,"work",0,"Work",0)
        val source=ProjectScheduleDrafts.document(owner,menu,target,JSONObject());val grant=ProjectScheduleSources.Grant(target,true)
        val evidence=ProjectScheduleDrafts.evidence(source,queue(),target)
        val scheduleStorage=ProjectScheduleDrafts.key(owner,menu,target)
        val dates=JSONObject().put("form",JSONObject().put("planned_start","2027-01-01").put("planned_finish","2027-01-02").put("note",""))
        val saved=ProjectScheduleDrafts.save(scheduleStorage,target,source,grant,evidence,ProjectScheduleDrafts.token(scheduleStorage,target,source,grant,evidence),dates)
        val pending=ProjectScheduleDrafts.submit(scheduleStorage,target,saved,grant,ProjectScheduleDrafts.token(scheduleStorage,target,saved,grant,evidence),entry,queue())
        val sending=ProjectScheduleDrafts.claim(pending.data,pending.queue,entry,claim,grant)
        rows.put(sending.row)
        val first=DocumentSync.receiptCandidates(rows);val second=DocumentSync.receiptCandidates(rows,first.last().getString("key"))
        assertEquals(4,first.size);assertEquals(4,second.size);assertEquals(6,(first+second).map {it.getString("key")}.toSet().size)
        assertFalse(DocumentSync.hasPending(rows));assertTrue((first+second).any(ProjectGateCommands::marked));assertTrue((first+second).any(ProjectScheduleCommands::marked))
    }
    @Test fun receiptAndRestartTransactionsPreserveEveryOriginalOnScopeRaceWriteFailureOrFinalDenial() {
        val app=RuntimeEnvironment.getApplication();val path=File(app.noBackupFilesDir,"gate-transactions-${UUID.randomUUID()}.sqlite")
        fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"gate-test-${LocalWork.digest(key)}.legacy"))
        WorkspaceDb(app,path).use {db->
            val value=uncertain();val initial=linkedMapOf(storage to value.data,queueKey to value.queue,directoryKey to JSONObject().put("directory","current"),projectKey to JSONObject().put("gate","current"))
            for((key,data) in initial)db.saveJson(key,legacy(key),data){_,bytes->bytes}
            fun snapshot(key:String)=db.editorSnapshot(key,legacy(key)){_,bytes->bytes}
            fun expected()=initial.keys.associateWith {snapshot(it).stamp}
            for(changed in initial.keys) {
                val before=expected();val data=snapshot(storage).value;val queue=snapshot(queueKey).value
                val next=ProjectGateDrafts.reconcile(data,queue,operation,proof(data,queue,before),receipt(),before)
                db.saveJson(changed,legacy(changed),snapshot(changed).value.put("race",UUID.randomUUID().toString())){_,bytes->bytes}
                val raced=expected();assertFalse(db.editorTransaction(before,mapOf(storage to next.data,queueKey to next.queue),::legacy,{true}){_,bytes->bytes});assertEquals(raced,expected())
            }
            val before=expected();val source=snapshot(storage).value;val queued=snapshot(queueKey).value
            val next=ProjectGateDrafts.reconcile(source,queued,operation,proof(source,queued,before),receipt(),before)
            assertThrows(IllegalStateException::class.java) {db.editorTransaction(before,linkedMapOf(storage to next.data,queueKey to next.queue),::legacy,{true}){id,bytes->if(id==queueKey)error("Full disk") else bytes}}
            assertEquals(before,expected())
            assertTrue(db.editorTransaction(before,mapOf(storage to next.data,queueKey to next.queue),::legacy,{true}){_,bytes->bytes})
            val done=snapshot(storage).value;val restart=ProjectGateDrafts.startAnother(storage,done,true,snapshot(queueKey).value,ProjectGateDrafts.token(storage,done,true,false),entry)
            val archiveKey="$storage:archive:${restart.archiveId}";val stamps=expected()+mapOf(archiveKey to snapshot(archiveKey).stamp)
            val writes=linkedMapOf(storage to restart.data,archiveKey to requireNotNull(restart.archive));var checks=0
            assertThrows(IllegalStateException::class.java) {db.editorTransaction(stamps,writes,::legacy,{++checks==1}){_,bytes->bytes}}
            assertEquals(stamps,stamps.keys.associateWith {snapshot(it).stamp});assertEquals(0,snapshot(archiveKey).value.length())
            assertTrue(db.editorTransaction(stamps,writes,::legacy,{true}){_,bytes->bytes})
            val history=ProjectGateDrafts.historyItem(snapshot(storage).value,restart.archiveId,restart.data.getJSONObject("archives").getJSONObject(restart.archiveId),snapshot(archiveKey).value)
            assertEquals(raw().toString(),history.getJSONObject("values").toString());assertEquals("done",snapshot(queueKey).value.getJSONArray("rows").getJSONObject(0).getString("state"))
        }
    }
}
