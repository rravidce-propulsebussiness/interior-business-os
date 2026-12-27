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
class OperationFreshDraftsTest {
    private val owner="11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222"
    private val id="33333333-3333-4333-8333-333333333333"
    private val project="44444444-4444-4444-8444-444444444444"
    private val operation="55555555-5555-4555-8555-555555555555"
    private val other="66666666-6666-4666-8666-666666666666"
    private val ticket="77777777-7777-4777-8777-777777777777"
    private val menu="a".repeat(64)
    private val progress=OperationWorkspaces.TASK_PROGRESS
    private val note=OperationWorkspaces.NOTE
    private val now=10_000L
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    private fun key(action:String=progress)=OperationDrafts.key(owner,menu,id,action)
    private fun moduleKey(action:String=progress)="editor:$owner:$menu:quotation-options:module:${OperationWorkspaces.definition(action).name(id)}"
    private fun grant(action:String=progress,version:Long=4,complete:Boolean=true)=OperationDrafts.Grant(version,project,"in_progress",true,
        action,OperationWorkspaces.definition(action).entity,action==progress && complete)
    private fun raw(action:String=progress,incomplete:Boolean=false)=JSONObject().put("form",if(action==note)
        JSONObject().put("note","  Original unsent note\n保留  ") else JSONObject().put("status","in_progress")
            .put("completion_percentage",if(incomplete)"33." else "33.25").put("reason","  Original unsent reason\n保留  "))
    private fun saved(action:String=progress,value:JSONObject=raw(action)):JSONObject {
        val data=OperationDrafts.document(owner,menu,id,JSONObject(),action);val access=grant(action,3)
        return OperationDrafts.save(key(action),3,data,access,OperationDrafts.token(key(action),3,data,access),value)
    }
    private fun module(action:String=progress,version:Long=4,complete:Boolean=true):JSONObject {
        val codec=OperationWorkspaces.definition(action)
        val permissions=JSONObject().put("view",true).put("submit",true)
        if(action==progress)permissions.put("complete",complete)
        val access=JSONObject().put("schemaVersion",1).put("action",action).put("sourceEntity",codec.entity).put("sourceId",id)
            .put("sourceVersion",version).put("sourceStatus","in_progress").put("organizationId",owner.substringAfter(':')).put("projectId",project).put("permissions",permissions)
        val initial=JSONObject().put("id",id).put("version",version)
        if(action==note)initial.put("note","") else initial.put("status","in_progress").put("completion_percentage","40").put("reason","")
        val data=copy(access).put("initial",initial).put("choices",JSONObject())
        return JSONObject().put("mobileScope",owner).put("version","b".repeat(64)).put("verified",now).put("leaseMs",OfflineGrant.DAY)
            .put("options",JSONObject().put("module",codec.name(id)).put("props",JSONObject().put("access",access)
                .put("details",JSONArray().put(JSONObject().put("id",id).put("data",data)))))
    }
    private fun seed(action:String=progress,complete:Boolean=true)=OperationDrafts.seed(module(action,complete=complete),owner,id,grant(action,complete=complete),now)
    private fun reviewed(data:JSONObject,access:OperationDrafts.Grant=grant(data.getString("operation")),current:OperationDrafts.Seed=seed(data.getString("operation")),queue:JSONObject=JSONObject(),related:OperationDrafts.Related=OperationDrafts.Related())=
        OperationDrafts.view(key(data.getString("operation")),access.version,data,access,related=related,seed=current,queue=queue)
    private fun fresh(data:JSONObject=saved(),current:OperationDrafts.Seed=seed(),queue:JSONObject=JSONObject(),related:OperationDrafts.Related=OperationDrafts.Related()):OperationDrafts.Restart {
        val action=data.getString("operation");val access=grant(action)
        return OperationDrafts.startFresh(key(action),4,data,access,reviewed(data,access,current,queue,related).getString("token"),operation,current.values,current,queue,related=related)
    }
    private fun submitted(action:String=progress,version:Long=3):OperationDrafts.Submission {
        val data=saved(action).apply {getJSONObject("slot").put("version",version)};val access=grant(action,version)
        return OperationDrafts.submit(key(action),version,data,access,OperationDrafts.token(key(action),version,data,access),other,JSONObject())
    }
    private fun done(action:String=progress):OperationDrafts.Transition {
        val pending=submitted(action);val sending=OperationDrafts.claim(pending.data,pending.queue,other,ticket,grant(action,3))
        return OperationDrafts.resolve(sending.data,sending.queue,other,ticket,JSONObject().put("ok",true).put("id",id)
            .put("entity",OperationWorkspaces.definition(action).entity).put("version",4))
    }

    @Test fun freshSeedComesFromTheExactCurrentScopedAuthorizedModuleForEveryFixedAction() {
        for(action in OperationWorkspaces.definitions.map {it.action}) {
            val source=module(action);val current=OperationDrafts.seed(source,owner,id,grant(action),now)
            assertEquals("b".repeat(64),current.moduleVersion)
            assertEquals(if(action==note)"" else "40",current.values.getJSONObject("form").getString(if(action==note)"note" else "completion_percentage"))
            for(changed in listOf(copy(source).put("mobileScope","$other:${owner.substringAfter(':')}"),copy(source).put("version","unknown"),
                copy(source).put("verified",now-OfflineGrant.DAY),copy(source).put("leaseMs",2*OfflineGrant.DAY)))
                assertThrows(Exception::class.java) {OperationDrafts.seed(changed,owner,id,grant(action),now)}
            val changed=copy(source).apply {getJSONObject("options").getJSONObject("props").getJSONArray("details").getJSONObject(0).getJSONObject("data").put("projectId",other)}
            assertThrows(Exception::class.java) {OperationDrafts.seed(changed,owner,id,grant(action),now)}
            assertThrows(Exception::class.java) {OperationDrafts.seed(source,owner,other,grant(action),now)}
            assertThrows(Exception::class.java) {OperationDrafts.seed(source,owner,id,grant(action).copy(submit=false),now)}
            assertThrows(Exception::class.java) {OperationDrafts.seed(source,owner,id,grant(action,5),now)}
        }
    }
    @Test fun explicitFreshStartArchivesAllUnsentRawValuesWithoutCreatingOrChangingAnyCommand() {
        for(action in OperationWorkspaces.definitions.map {it.action}) {
            val data=saved(action,raw(action,true));val original=data.toString();val current=seed(action);val queue=JSONObject().put("rows",JSONArray())
            val view=reviewed(data,current=current,queue=queue)
            assertTrue(view.getBoolean("conflict"));assertTrue(view.getBoolean("canStartFresh"));assertFalse(view.getBoolean("canStartCurrent"))
            val next=fresh(data,current,queue);val archive=requireNotNull(next.archive)
            val item=OperationDrafts.historyItem(next.data,next.archiveId,next.data.getJSONObject("archives").getJSONObject(next.archiveId),archive,grant(action))
            assertEquals("draft",item.getString("status"));assertEquals(raw(action,true).toString(),item.getJSONObject("values").toString())
            assertEquals(data.getJSONObject("slot").toString(),OperationDrafts.archived(owner,menu,id,archive.getString("fingerprint"),archive,action).toString())
            assertEquals(current.values.toString(),next.data.getJSONObject("slot").getJSONObject("values").toString())
            assertEquals(4L,next.data.getJSONObject("slot").getLong("version"));assertFalse(next.data.getJSONObject("slot").has("submission"))
            assertEquals(0,queue.getJSONArray("rows").length());assertEquals(original,data.toString())
            assertFalse(OperationDrafts.view(key(action),4,next.data,grant(action),seed=current,queue=queue).getBoolean("canStartFresh"))
        }
    }
    @Test fun noSubmissionPropertyAndStrictlyNewerMountedVersionAreRequired() {
        val pending=submitted();val sending=OperationDrafts.claim(pending.data,pending.queue,other,ticket,grant(version=3))
        val review=OperationDrafts.resolve(sending.data,sending.queue,other,ticket,JSONObject())
        for(data in listOf(pending.data,sending.data,review.data,done().data,saved().apply {getJSONObject("slot").put("submission",JSONObject.NULL)},
            saved().apply {getJSONObject("slot").put("submission","unknown")},saved().apply {getJSONObject("slot").put("submission",JSONObject())})) {
            assertFalse(OperationDrafts.canStartFresh(key(),4,data,grant(),JSONObject()))
            assertThrows(Exception::class.java) {OperationDrafts.startFresh(key(),4,data,grant(),"old",operation,seed().values,seed(),JSONObject())}
        }
        val data=saved()
        assertFalse(OperationDrafts.canStartFresh(key(),3,data,grant(version=3),JSONObject()))
        assertFalse(OperationDrafts.canStartFresh(key(),3,data,grant(),JSONObject()))
        assertFalse(OperationDrafts.canStartFresh(key(),2,data,grant(version=2),JSONObject()))
        assertFalse(OperationDrafts.canStartFresh(key(),4,OperationDrafts.document(owner,menu,id,JSONObject(),progress),grant(),JSONObject()))
    }
    @Test fun sourceIdentityProjectAndCurrentCapabilitiesCannotBeChangedByAReviewedFreshToken() {
        val data=saved();val current=seed();val token=reviewed(data).getString("token")
        for(access in listOf(grant().copy(project=other),grant().copy(submit=false),grant().copy(action=note),grant().copy(entity=OperationWorkspaces.ENTITY),grant(version=5)))
            assertThrows(Exception::class.java) {OperationDrafts.startFresh(key(),4,data,access,token,operation,current.values,current,JSONObject())}
        for(storage in listOf(OperationDrafts.key(owner,"c".repeat(64),id,progress),OperationDrafts.key("$other:${owner.substringAfter(':')}",menu,id,progress),
            OperationDrafts.key(owner,menu,other,progress),key(note)))
            assertThrows(Exception::class.java) {OperationDrafts.startFresh(storage,4,data,grant(),token,operation,current.values,current,JSONObject())}
        val reduced=grant(complete=false);val reducedSeed=seed(complete=false)
        assertThrows(Exception::class.java) {OperationDrafts.startFresh(key(),4,data,reduced,token,operation,reducedSeed.values,reducedSeed,JSONObject())}
        assertTrue(OperationDrafts.view(key(),4,data,reduced,seed=reducedSeed,queue=JSONObject()).getBoolean("canStartFresh"))
        assertEquals(raw().toString(),data.getJSONObject("slot").getJSONObject("values").toString())
    }
    @Test fun queueLegacySiblingAndDurableReceiptHoldsApplyEvenAfterQueueCleanup() {
        val data=saved();val pending=submitted(note)
        val sending=OperationDrafts.claim(pending.data,pending.queue,other,ticket,grant(note,3))
        val uncertain=OperationDrafts.resolve(sending.data,sending.queue,other,ticket,JSONObject())
        for(queue in listOf(pending.queue,sending.queue,uncertain.queue))assertFalse(OperationDrafts.canStartFresh(key(),4,data,grant(),queue))
        for(sibling in listOf(pending.data,sending.data,uncertain.data)) {
            val related=OperationDrafts.related(data,listOf(sibling))
            assertFalse(OperationDrafts.canStartFresh(key(),4,data,grant(),JSONObject(),related=related))
        }
        assertFalse(OperationDrafts.canStartFresh(key(),4,data,grant(),JSONObject(),legacy=true))
        val acknowledged=done(note);val related=OperationDrafts.related(data,listOf(acknowledged.data))
        assertTrue(OperationDrafts.canStartFresh(key(),4,data,grant(),JSONObject(),related=related))
        assertFalse(OperationDrafts.canStartFresh(key(),4,data,grant(),JSONObject(),related=OperationDrafts.Related(5)))
        assertFalse(OperationDrafts.canStartFresh(key(),4,copy(data).put("acknowledgedVersion",5),grant(),JSONObject()))
        assertTrue(OperationDrafts.canStartFresh(key(),4,copy(data).put("acknowledgedVersion",4),grant(),acknowledged.queue,related=related))
        val newer=copy(acknowledged.queue).apply {getJSONArray("rows").getJSONObject(0).apply {put("acknowledgedVersion",5);getJSONObject("input").getJSONObject("input").put("version",4)}}
        assertFalse(OperationDrafts.canStartFresh(key(),4,data,grant(),newer))
        val malformed=copy(acknowledged.queue).apply {getJSONArray("rows").getJSONObject(0).remove("acknowledgedVersion")}
        assertFalse(OperationDrafts.canStartFresh(key(),4,data,grant(),malformed))
        val unrelated=copy(pending.queue).apply {getJSONArray("rows").getJSONObject(0).getJSONObject("input").getJSONObject("input").put("id",project)}
        assertTrue(OperationDrafts.canStartFresh(key(),4,data,grant(),unrelated))
    }
    @Test fun callerCannotReuseOldTextAsTheFreshSeedOrIgnoreAChangedCurrentModule() {
        val data=saved();val current=seed();val token=reviewed(data).getString("token")
        assertThrows(Exception::class.java) {OperationDrafts.startFresh(key(),4,data,grant(),token,operation,raw(),current,JSONObject())}
        val changed=module().apply {getJSONObject("options").getJSONObject("props").getJSONArray("details").getJSONObject(0).getJSONObject("data").getJSONObject("initial").put("completion_percentage","41")}
        val updated=OperationDrafts.seed(changed,owner,id,grant(),now)
        assertThrows(Exception::class.java) {OperationDrafts.startFresh(key(),4,data,grant(),token,operation,updated.values,updated,JSONObject())}
        val reissued=current.copy(moduleVersion="c".repeat(64))
        assertThrows(Exception::class.java) {OperationDrafts.startFresh(key(),4,data,grant(),token,operation,reissued.values,reissued,JSONObject())}
    }
    @Test fun exactFreshRetryIsBoundToModeReviewedTokenSeedEpochAndCurrentAuthorization() {
        val data=saved();val current=seed();val token=reviewed(data).getString("token");val next=fresh(data)
        val again=OperationDrafts.startFresh(key(),4,next.data,grant(),token,operation,current.values,current,JSONObject())
        assertTrue(again.already);assertEquals(next.archiveId,again.archiveId);assertEquals(next.data.toString(),again.data.toString())
        OperationDrafts.confirmFreshArchive(key(),4,next.data,grant(),token,current,next.archiveId,requireNotNull(next.archive))
        assertThrows(Exception::class.java) {OperationDrafts.restart(key(),4,next.data,grant(),token,operation,current.values)}
        for(changed in listOf(copy(next.data).apply {getJSONObject("slot").put("epoch",other)},copy(next.data).apply {getJSONObject("slot").put("values",raw())},
            copy(next.data).apply {getJSONObject("slot").getJSONObject("restart").put("mode","acknowledged")}))
            assertThrows(Exception::class.java) {OperationDrafts.startFresh(key(),4,changed,grant(),token,operation,current.values,current,JSONObject())}
        assertThrows(Exception::class.java) {OperationDrafts.startFresh(key(),4,next.data,grant(),"wrong",operation,current.values,current,JSONObject())}
        assertThrows(Exception::class.java) {OperationDrafts.startFresh(key(),4,next.data,grant(),token,other,current.values,current,JSONObject())}
        assertThrows(Exception::class.java) {OperationDrafts.startFresh(key(),4,next.data,grant(complete=false),token,operation,seed(complete=false).values,seed(complete=false),JSONObject())}
        val edited=OperationDrafts.save(key(),4,next.data,grant(),OperationDrafts.token(key(),4,next.data,grant()),current.values)
        assertThrows(Exception::class.java) {OperationDrafts.startFresh(key(),4,edited,grant(),token,operation,current.values,current,JSONObject())}
        val submitted=OperationDrafts.submit(key(),4,next.data,grant(),OperationDrafts.token(key(),4,next.data,grant()),other,JSONObject())
        assertThrows(Exception::class.java) {OperationDrafts.startFresh(key(),4,submitted.data,grant(),token,operation,current.values,current,submitted.queue)}
    }
    @Test fun historyDistinguishesUnsentFromProvenAcknowledgedAndRejectsMissingOrDivergentArchives() {
        val data=saved();val token=reviewed(data).getString("token");val next=fresh(data);val archive=requireNotNull(next.archive)
        val meta=next.data.getJSONObject("archives").getJSONObject(next.archiveId)
        for(changed in listOf(JSONObject(),copy(archive).put("raw",copy(data.getJSONObject("slot")).put("version",2).toString()),copy(archive).put("owner","$other:${owner.substringAfter(':')}")))
            assertThrows(Exception::class.java) {OperationDrafts.confirmFreshArchive(key(),4,next.data,grant(),token,seed(),next.archiveId,changed)}
        assertThrows(Exception::class.java) {OperationDrafts.historyItem(next.data,next.archiveId,copy(meta).apply {remove("status")},archive,grant())}
        assertThrows(Exception::class.java) {OperationDrafts.historyItem(next.data,next.archiveId,copy(meta).put("status","done"),archive,grant())}
        val acknowledged=done();val reviewed=OperationDrafts.token(key(),4,acknowledged.data,grant())
        val restart=OperationDrafts.restart(key(),4,acknowledged.data,grant(),reviewed,operation,seed().values)
        val oldMeta=copy(restart.data.getJSONObject("archives").getJSONObject(restart.archiveId)).apply {remove("status")}
        val old=OperationDrafts.historyItem(restart.data,restart.archiveId,oldMeta,requireNotNull(restart.archive),grant())
        assertEquals("done",old.getString("status"))
        val compatible=copy(restart.data).apply {getJSONObject("slot").getJSONObject("restart").remove("mode")}
        assertTrue(OperationDrafts.restart(key(),4,compatible,grant(),reviewed,operation,seed().values).already)
        assertThrows(Exception::class.java) {OperationDrafts.startFresh(key(),4,compatible,grant(),reviewed,operation,seed().values,seed(),JSONObject())}
    }
    @Test fun sourceSiblingQueueArchiveAndModuleStampsAllParticipateInOneFreshStartCas() {
        val app=RuntimeEnvironment.getApplication();val queueKey=EditorRecovery.store(owner,menu)
        for(changedKind in listOf("source","sibling","queue","module","archive")) {
            val folder=File(app.noBackupFilesDir,UUID.randomUUID().toString()).apply {mkdirs()}
            fun legacy(key:String)=AtomicFile(File(folder,LocalWork.digest(key)))
            WorkspaceDb(app,File(folder,"fresh-cas.sqlite")).use {db->
                fun snapshot(key:String)=db.editorSnapshot(key,legacy(key)){_,bytes->bytes}
                val data=saved();val sibling=saved(note);val currentModule=module();val queue=JSONObject().put("rows",JSONArray())
                val initial=mapOf(key() to data,key(note) to sibling,queueKey to queue,moduleKey() to currentModule)
                assertTrue(db.editorTransaction(initial.keys.associateWith {""},initial,::legacy,{true}){_,bytes->bytes})
                val related=OperationDrafts.sources(data,::snapshot);val next=fresh(data,queue=queue,related=related.related)
                val archiveKey="${key()}:archive:${next.archiveId}"
                val expected=initial.keys.associateWith {snapshot(it).stamp}+mapOf(archiveKey to "")
                val writes=linkedMapOf(key() to next.data,archiveKey to requireNotNull(next.archive))
                val change=when(changedKind) {"source"->key();"sibling"->key(note);"queue"->queueKey;"module"->moduleKey();else->archiveKey}
                val updated=copy(snapshot(change).value).put("interleaved",true)
                assertTrue(db.editorTransaction(mapOf(change to snapshot(change).stamp),mapOf(change to updated),::legacy,{true}){_,bytes->bytes})
                val preserved=expected.keys.associateWith {snapshot(it).stamp}
                assertFalse(db.editorTransaction(expected,writes,::legacy,{true}){_,bytes->bytes})
                assertEquals(preserved,expected.keys.associateWith {snapshot(it).stamp})
                assertEquals(sibling.toString(),if(change==key(note))copy(snapshot(key(note)).value).apply {remove("interleaved")}.toString() else snapshot(key(note)).value.toString())
            }
        }
    }
    @Test fun interruptedArchiveOrRevocationRollsBackAndSuccessfulStartKeepsQueueSiblingAndLeaseUntouched() {
        val app=RuntimeEnvironment.getApplication();val folder=File(app.noBackupFilesDir,UUID.randomUUID().toString()).apply {mkdirs()}
        fun legacy(key:String)=AtomicFile(File(folder,LocalWork.digest(key)))
        WorkspaceDb(app,File(folder,"fresh-rollback.sqlite")).use {db->
            fun snapshot(key:String)=db.editorSnapshot(key,legacy(key)){_,bytes->bytes}
            val data=saved();val sibling=saved(note);val queueKey=EditorRecovery.store(owner,menu)
            val initial=mapOf(key() to data,key(note) to sibling,queueKey to JSONObject().put("rows",JSONArray()),moduleKey() to module())
            assertTrue(db.editorTransaction(initial.keys.associateWith {""},initial,::legacy,{true}){_,bytes->bytes})
            val next=fresh(data);val archiveKey="${key()}:archive:${next.archiveId}"
            val expected=initial.keys.associateWith {snapshot(it).stamp}+mapOf(archiveKey to "")
            val writes=linkedMapOf(key() to next.data,archiveKey to requireNotNull(next.archive))
            assertThrows(IllegalStateException::class.java) {db.editorTransaction(expected,writes,::legacy,{true}){key,bytes->if(key==archiveKey)error("Interrupted archive") else bytes}}
            assertEquals(data.toString(),snapshot(key()).value.toString());assertEquals("",snapshot(archiveKey).stamp)
            var allowed=true
            assertThrows(IllegalStateException::class.java) {db.editorTransaction(expected,writes,::legacy,{allowed}){_,bytes->allowed=false;bytes}}
            assertEquals(data.toString(),snapshot(key()).value.toString());assertEquals("",snapshot(archiveKey).stamp)
            assertTrue(db.editorTransaction(expected,writes,::legacy,{true}){_,bytes->bytes})
            for(storage in listOf(key(note),queueKey,moduleKey()))assertEquals(expected[storage],snapshot(storage).stamp)
            assertEquals(next.data.toString(),snapshot(key()).value.toString())
            OperationDrafts.confirmFreshArchive(key(),4,snapshot(key()).value,grant(),reviewed(data).getString("token"),seed(),next.archiveId,snapshot(archiveKey).value)
        }
    }
    @Test fun archiveCapacityRetainsEveryEarlierCopyWithoutEviction() {
        val data=saved().put("archives",JSONObject().also {history->repeat(128) {history.put(it.toString(),JSONObject().put("unchanged",it))}})
        val before=data.toString()
        assertThrows(Exception::class.java) {fresh(data)}
        assertEquals(before,data.toString());assertEquals(128,data.getJSONObject("archives").length())
    }
    @Test fun freshStartNeverUsesTheDeferredRawSaveRouteException() {
        for(action in OperationWorkspaces.definitions.map {it.action}) {
            val codec=OperationWorkspaces.definition(action)
            assertTrue(OperationDrafts.route(Uri.parse("${codec.path}?id=$id&project=$project"),id,"startFresh",action))
            for(page in listOf("/dashboard","/dashboard/operations/project_tasks","${codec.path}?id=$other","${codec.path}?id=$id&id=$id","${codec.path}?id=$id&plan=$project"))
                assertFalse(OperationDrafts.route(Uri.parse(page),id,"startFresh",action))
        }
    }
}
