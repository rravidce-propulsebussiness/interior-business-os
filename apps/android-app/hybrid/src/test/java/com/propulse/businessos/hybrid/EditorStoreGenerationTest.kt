package com.propulse.businessos.hybrid

import android.app.Application
import android.content.Context
import android.net.Uri
import android.util.AtomicFile
import android.webkit.CookieManager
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
class EditorStoreGenerationTest {
    @Test fun gateMutationsRequireGenerationAndAllGateDeliveryActionsRequireSyncBeforeReadingOriginals() {
        val app=RuntimeEnvironment.getApplication();val owner="${UUID.randomUUID()}:${UUID.randomUUID()}";val menu="a".repeat(64)
        val project=UUID.randomUUID().toString();val storage=ProjectGateDrafts.key(owner,menu,project);val queue=EditorRecovery.store(owner,menu)
        val archive="$storage:archive:${LocalWork.digest("retained-gate-entry")}";val proposed="$storage:archive:${LocalWork.digest("next-gate-entry")}";val lineage="editor:$owner:menu-history"
        CookieManager.getInstance().setCookie(app.getString(R.string.business_os_origin),"session=gate-generation-fixture; Path=/")
        ChatFiles.bind(app,owner);app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().putString("menu",menu).commit()
        assertTrue(PhoneSync.set(app,owner,false));val db=WorkspaceDb.open(app)
        fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"gate-generation-${LocalWork.digest(key)}"))
        fun snapshot(key:String)=db.editorSnapshot(key,legacy(key)){_,bytes->bytes}
        val initial=linkedMapOf(storage to JSONObject().put("raw","Original entry"),queue to JSONObject().put("rows",JSONArray()),archive to JSONObject().put("raw","Acknowledged earlier entry"))
        assertTrue(db.editorTransaction(initial.keys.associateWith {""},initial,::legacy,{true}){_,bytes->bytes})
        val observed=initial.keys+setOf(proposed,lineage);val before=observed.associateWith {snapshot(it).stamp}
        val commands=listOf("save","submit","startAnother","writeNext").map {JSONObject().put("projectGateDraft",JSONObject().put("action",it).put("projectId",project))}+
            listOf("claim","resolve","prepareReceipt","reconcile").map {JSONObject().put("projectGateCommand",JSONObject().put("action",it).put("key",UUID.randomUUID().toString()))}
        val page=Uri.parse("/dashboard/projects/$project/labour")
        try {
            for(command in commands)for(generation in listOf<String?>(null,"",EditorRecovery.generation(EditorRecovery.store(owner,"b".repeat(64))))) {
                val request=JSONObject(command.toString()).put("id",UUID.randomUUID().toString()).put("owner",owner)
                if(generation!=null)request.put("generation",generation)
                val denied=JSONObject(EditorStore.handle(app,owner,request.toString(),page))
                assertFalse(denied.getBoolean("ok"));assertEquals("Workspace changed. Reopen before saving.",denied.getString("message"))
                assertEquals(before,observed.associateWith {snapshot(it).stamp})
            }
            val message="Turn on Sync to submit or check the original gate entry. Its text remains on this phone."
            for(command in commands.filter {it.has("projectGateCommand")}) {
                val request=JSONObject(command.toString()).put("id",UUID.randomUUID().toString()).put("owner",owner).put("generation",EditorRecovery.generation(queue))
                val denied=JSONObject(EditorStore.handle(app,owner,request.toString(),page))
                assertFalse(denied.getBoolean("ok"));assertEquals(message,denied.getString("message"));assertEquals(before,observed.associateWith {snapshot(it).stamp})
                assertTrue(PhoneSync.set(app,owner,true))
                val noGrant=JSONObject(EditorStore.handle(app,owner,request.toString(),page))
                assertFalse(noGrant.getBoolean("ok"));assertNotEquals(message,noGrant.optString("message"));assertEquals(before,observed.associateWith {snapshot(it).stamp})
                assertTrue(PhoneSync.set(app,owner,false))
            }
        } finally {
            for(key in observed)db.forget(key,legacy(key))
            app.getSharedPreferences("phone_sync",Context.MODE_PRIVATE).edit().clear().commit()
            app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().clear().commit();CookieManager.getInstance().removeAllCookies(null)
        }
    }

    @Test fun receiptPreparationAndReconciliationRejectSyncOffBeforeReadingOrChangingOriginals() {
        val app=RuntimeEnvironment.getApplication();val owner="${UUID.randomUUID()}:${UUID.randomUUID()}";val menu="a".repeat(64)
        val target=ProjectScheduleSources.Target(UUID.randomUUID().toString(),UUID.randomUUID().toString(),"work",0,"Foundation work",0)
        CookieManager.getInstance().setCookie(app.getString(R.string.business_os_origin),"session=receipt-consent-fixture; Path=/")
        ChatFiles.bind(app,owner);app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().putString("menu",menu).commit()
        assertTrue(PhoneSync.set(app,owner,false))
        val storage=ProjectScheduleDrafts.key(owner,menu,target);val queue=EditorRecovery.store(owner,menu)
        val archive="$storage:archive:${LocalWork.digest("retained-receipt-raw")}";val db=WorkspaceDb.open(app)
        fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"receipt-consent-${LocalWork.digest(key)}"))
        fun snapshot(key:String)=db.editorSnapshot(key,legacy(key)){_,bytes->bytes}
        val initial=linkedMapOf(storage to JSONObject().put("raw","Original uncertain dates"),queue to JSONObject().put("rows",JSONArray()),archive to JSONObject().put("raw","Earlier note"))
        assertTrue(db.editorTransaction(initial.keys.associateWith {""},initial,::legacy,{true}){_,bytes->bytes})
        val before=initial.keys.associateWith {snapshot(it).stamp}
        val message="Turn on Sync to check the original planning receipt. Saved dates and notes remain on this phone."
        try {
            for(action in listOf("prepareReceipt","reconcile")) {
                val request=JSONObject().put("id",UUID.randomUUID().toString()).put("owner",owner).put("generation",EditorRecovery.generation(queue))
                    .put("projectScheduleCommand",JSONObject().put("action",action).put("key",UUID.randomUUID().toString()))
                val denied=JSONObject(EditorStore.handle(app,owner,request.toString(),Uri.parse("/dashboard/projects/${target.projectId}/timeline")))
                assertFalse(denied.getBoolean("ok"));assertEquals(message,denied.getString("message"));assertEquals(before,initial.keys.associateWith {snapshot(it).stamp})
                assertTrue(PhoneSync.set(app,owner,true))
                val noGrant=JSONObject(EditorStore.handle(app,owner,request.toString(),Uri.parse("/dashboard/projects/${target.projectId}/timeline")))
                assertFalse(noGrant.getBoolean("ok"));assertNotEquals(message,noGrant.optString("message"));assertEquals(before,initial.keys.associateWith {snapshot(it).stamp})
                assertTrue(PhoneSync.set(app,owner,false))
            }
        } finally {
            for(key in initial.keys)db.forget(key,legacy(key))
            app.getSharedPreferences("phone_sync",Context.MODE_PRIVATE).edit().clear().commit()
            app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().clear().commit();CookieManager.getInstance().removeAllCookies(null)
        }
    }
    @Test fun everyPlanningMutationRejectsMissingOrStaleGenerationBeforeSourceQueueOrArchiveReads() {
        val app=RuntimeEnvironment.getApplication();val owner="${UUID.randomUUID()}:${UUID.randomUUID()}";val menu="a".repeat(64)
        val target=ProjectScheduleSources.Target(UUID.randomUUID().toString(),UUID.randomUUID().toString(),"work",0,"Foundation work",0)
        CookieManager.getInstance().setCookie(app.getString(R.string.business_os_origin),"session=planning-generation-fixture; Path=/")
        ChatFiles.bind(app,owner);app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().putString("menu",menu).commit()
        assertEquals(owner,ChatFiles.scope(app))
        val storage=ProjectScheduleDrafts.key(owner,menu,target);val queue=EditorRecovery.store(owner,menu)
        val archive="$storage:archive:${LocalWork.digest("retained-schedule")}"
        val proposed="$storage:archive:${LocalWork.digest("new-schedule")}";val lineage="editor:$owner:menu-history"
        val db=WorkspaceDb.open(app)
        fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"planning-generation-${LocalWork.digest(key)}"))
        fun snapshot(key:String)=db.editorSnapshot(key,legacy(key)){_,bytes->bytes}
        val initial=linkedMapOf(storage to JSONObject().put("raw","Unsent dates"),queue to JSONObject().put("rows",JSONArray()),archive to JSONObject().put("raw","Earlier note"))
        assertTrue(db.editorTransaction(initial.keys.associateWith {""},initial,::legacy,{true}){_,bytes->bytes})
        val observed=initial.keys+setOf(proposed,lineage);val before=observed.associateWith {snapshot(it).stamp}
        val commands=listOf("save","submit","start","startFresh").map {action ->
            JSONObject().put("projectScheduleDraft",JSONObject().put("action",action).put("target",target.json()))
        }+listOf("claim","resolve","prepareReceipt","reconcile").map {action ->JSONObject().put("projectScheduleCommand",JSONObject().put("action",action).put("key",UUID.randomUUID().toString()))}
        try {
            for(command in commands)for(generation in listOf<String?>(null,"",EditorRecovery.generation(EditorRecovery.store(owner,"c".repeat(64))))) {
                val request=JSONObject(command.toString()).put("id",UUID.randomUUID().toString()).put("owner",owner)
                if(generation!=null)request.put("generation",generation)
                val denied=JSONObject(EditorStore.handle(app,owner,request.toString(),Uri.parse("/dashboard/projects/${target.projectId}/timeline")))
                assertFalse(denied.getBoolean("ok"));assertEquals("Workspace changed. Reopen before saving.",denied.getString("message"))
                assertEquals(before,observed.associateWith {snapshot(it).stamp})
            }
            val current=JSONObject(commands.first().toString()).put("id",UUID.randomUUID().toString()).put("owner",owner).put("generation",EditorRecovery.generation(queue))
            val denied=JSONObject(EditorStore.handle(app,owner,current.toString(),Uri.parse("/dashboard/projects/${target.projectId}/timeline")))
            assertFalse(denied.getBoolean("ok"));assertNotEquals("Workspace changed. Reopen before saving.",denied.optString("message"))
            assertEquals(before,observed.associateWith {snapshot(it).stamp})
        } finally {
            for(key in observed)db.forget(key,legacy(key))
            app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().clear().commit();CookieManager.getInstance().removeAllCookies(null)
        }
    }

    @Test fun freshStartMissingOrStaleGenerationStopsBeforeReadingOrMutatingSourceArchiveAndQueue() {
        val app=RuntimeEnvironment.getApplication()
        val owner="${UUID.randomUUID()}:${UUID.randomUUID()}"
        val menu="a".repeat(64);val id=UUID.randomUUID().toString();val project=UUID.randomUUID().toString()
        val operation=OperationWorkspaces.TASK_PROGRESS;val requestId=UUID.randomUUID().toString()
        CookieManager.getInstance().setCookie(app.getString(R.string.business_os_origin),"session=editor-generation-fixture; Path=/")
        ChatFiles.bind(app,owner)
        app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().putString("menu",menu).commit()
        assertEquals(owner,ChatFiles.scope(app))
        val storage=OperationDrafts.key(owner,menu,id,operation);val queueKey=EditorRecovery.store(owner,menu)
        val old=JSONObject().put("form",JSONObject().put("status","in_progress").put("completion_percentage","33.").put("reason","Unsent text"))
        val source=OperationDrafts.document(owner,menu,id,JSONObject(),operation).put("slot",JSONObject().put("version",1)
            .put("projectId",project).put("values",old).put("epoch",UUID.randomUUID().toString()))
        val access=OperationDrafts.Grant(2,project,"in_progress",true,operation,OperationWorkspaces.TASKS,false)
        val seed=OperationDrafts.Seed(JSONObject().put("form",JSONObject().put("status","in_progress").put("completion_percentage","40").put("reason","")),"b".repeat(64))
        val queue=JSONObject().put("rows",JSONArray())
        val reviewed=OperationDrafts.view(storage,2,source,access,seed=seed,queue=queue).getString("token")
        val planned=OperationDrafts.startFresh(storage,2,source,access,reviewed,requestId,seed.values,seed,queue)
        val archiveKey="$storage:archive:${planned.archiveId}"
        val retainedKey="$storage:archive:${LocalWork.digest("earlier-copy")}"
        val lineage="editor:$owner:menu-history"
        val db=WorkspaceDb.open(app)
        fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"generation-fixture-${LocalWork.digest(key)}"))
        fun snapshot(key:String)=db.editorSnapshot(key,legacy(key)){_,bytes->bytes}
        val initial=linkedMapOf(storage to source,queueKey to queue,retainedKey to JSONObject().put("retained","Earlier saved copy"))
        // Opaque fixture documents are intentional: the real bridge must reject
        // generation before policy/storage decryption or any archive write.
        assertTrue(db.editorTransaction(initial.keys.associateWith {""},initial,::legacy,{true}){_,bytes->bytes})
        val observed=initial.keys+setOf(archiveKey,lineage)
        val before=observed.associateWith {snapshot(it).stamp}
        val request=JSONObject().put("id",requestId).put("owner",owner).put("operationDraft",JSONObject()
            .put("operation",operation).put("action","startFresh").put("id",id).put("version",2).put("token",reviewed)
            .put("restart",requestId).put("values",seed.values))
        val page=Uri.parse("${OperationWorkspaces.definition(operation).path}?id=$id&project=$project")
        try {
            for(generation in listOf<String?>(null,"",EditorRecovery.generation(EditorRecovery.store(owner,"c".repeat(64))))) {
                val input=JSONObject(request.toString())
                if(generation!=null)input.put("generation",generation)
                val denied=JSONObject(EditorStore.handle(app,owner,input.toString(),page))
                assertFalse(denied.getBoolean("ok"))
                assertEquals("Workspace changed. Reopen before saving.",denied.getString("message"))
                assertFalse(denied.has("operationDraft"))
                assertEquals(before,observed.associateWith {snapshot(it).stamp})
                assertEquals(source.toString(),snapshot(storage).value.toString())
                assertEquals(0,snapshot(archiveKey).value.length())
            }
            // The valid generation only passes that guard. Current route and
            // module authorization remain required; this fixture has no grant.
            val valid=JSONObject(request.toString()).put("generation",EditorRecovery.generation(queueKey))
            val denied=JSONObject(EditorStore.handle(app,owner,valid.toString(),page))
            assertFalse(denied.getBoolean("ok"))
            assertNotEquals("Workspace changed. Reopen before saving.",denied.optString("message"))
            assertEquals(before,observed.associateWith {snapshot(it).stamp})
        } finally {
            for(key in observed)db.forget(key,legacy(key))
            app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().clear().commit()
            CookieManager.getInstance().removeAllCookies(null)
        }
    }
}
