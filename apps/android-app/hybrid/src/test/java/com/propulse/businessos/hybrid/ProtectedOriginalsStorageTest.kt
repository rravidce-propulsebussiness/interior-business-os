package com.propulse.businessos.hybrid

import android.app.Application
import android.content.Context
import android.net.Uri
import android.util.AtomicFile
import android.webkit.CookieManager
import java.io.File
import java.util.UUID
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** These require a genuine Android/Robolectric SQLite runtime. The local pure
 * compiler harness compiles this suite but must not report it as executed. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class ProtectedOriginalsStorageTest {
    private val f=OriginalFixture
    @Test fun exactReceiptWritesOnlyOriginalSourceAndQueueWhileComparingCurrentAuthority() {
        val app=RuntimeEnvironment.getApplication();val suffix=UUID.randomUUID().toString()
        fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"original-cas-$suffix-${LocalWork.digest(key)}"))
        WorkspaceDb(app,File(app.noBackupFilesDir,"original-cas-$suffix.sqlite")).use {db->
            fun snapshot(key:String)=db.editorSnapshot(key,legacy(key)){_,bytes->bytes}
            for(case in f.cases().map(f::claimed)) {
                val oldQueue=EditorRecovery.store(f.owner,f.oldMenu);val activeQueue=EditorRecovery.store(f.owner,f.activeMenu)
                val activeSource=ProtectedOriginals.storage(f.owner,case.currentRef)
                val active=JSONObject().put("version",23).put("unrelatedCurrentPreparation","Keep current raw work")
                val originalValues=linkedMapOf(case.source to case.data,oldQueue to case.queue,activeQueue to active,activeSource to active)
                for(key in f.stamps(case).keys)if(key !in originalValues)originalValues[key]=JSONObject().put("authority",key).put("lease",1)
                for((key,value) in originalValues)db.saveJson(key,legacy(key),value){_,bytes->bytes}
                val stamps=f.stamps(case).keys.associateWith {snapshot(it).stamp}
                val proof=ProtectedOriginals.prepareReceipt(case.ref,case.data,case.queue,f.operation,stamps,f.activeMenu)
                val next=ProtectedOriginals.reconcile(case.ref,case.data,case.queue,f.operation,proof.getString("receiptProof"),case.receipt,stamps,f.activeMenu)
                assertTrue(next.acknowledged)
                val writes=mapOf(case.source to next.data,oldQueue to next.queue)
                assertTrue(db.editorTransaction(stamps,writes,::legacy,{true}){_,bytes->bytes})
                assertEquals("done",snapshot(case.source).value.getJSONObject("slot").getJSONObject("submission").getString("phase"))
                f.same(active,snapshot(activeQueue).value);f.same(active,snapshot(activeSource).value)
                for(key in stamps.keys-writes.keys)f.same(originalValues.getValue(key),snapshot(key).value)
                f.same(case.data.getJSONObject("slot").getJSONObject("values"),snapshot(case.source).value.getJSONObject("slot").getJSONObject("values"))
            }
        }
    }
    @Test fun staleCurrentAuthorityConcurrentOriginalDiskFailureAndSessionRevocationLeaveBothOriginalsIntact() {
        val app=RuntimeEnvironment.getApplication();val suffix=UUID.randomUUID().toString();val case=f.claimed(f.cases().last())
        fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"original-race-$suffix-${LocalWork.digest(key)}"))
        WorkspaceDb(app,File(app.noBackupFilesDir,"original-race-$suffix.sqlite")).use {db->
            fun snapshot(key:String)=db.editorSnapshot(key,legacy(key)){_,bytes->bytes}
            val queueKey=EditorRecovery.store(f.owner,f.oldMenu)
            val values=f.stamps(case).keys.associateWith {key->when(key) {case.source->case.data;queueKey->case.queue;else->JSONObject().put("proof",key)}}
            for((key,value) in values)db.saveJson(key,legacy(key),value){_,bytes->bytes}
            val stamps=values.keys.associateWith {snapshot(it).stamp}
            val proof=ProtectedOriginals.prepareReceipt(case.ref,case.data,case.queue,f.operation,stamps,f.activeMenu)
            val next=ProtectedOriginals.reconcile(case.ref,case.data,case.queue,f.operation,proof.getString("receiptProof"),case.receipt,stamps,f.activeMenu)
            val writes=linkedMapOf(case.source to next.data,queueKey to next.queue)
            assertThrows(android.database.sqlite.SQLiteFullException::class.java){db.editorTransaction(stamps,writes,::legacy,{true}){key,bytes->if(key==queueKey)throw android.database.sqlite.SQLiteFullException("receipt interrupted");bytes}}
            f.same(case.data,snapshot(case.source).value);f.same(case.queue,snapshot(queueKey).value)
            var checks=0
            assertThrows(IllegalStateException::class.java){db.editorTransaction(stamps,writes,::legacy,{++checks<2}){_,bytes->bytes}}
            f.same(case.data,snapshot(case.source).value);f.same(case.queue,snapshot(queueKey).value)
            val authority=stamps.keys.first {it.contains(":module:")}
            db.saveJson(authority,legacy(authority),JSONObject().put("revoked",true)){_,bytes->bytes}
            assertFalse(db.editorTransaction(stamps,writes,::legacy,{true}){_,bytes->bytes})
            f.same(case.data,snapshot(case.source).value);f.same(case.queue,snapshot(queueKey).value)
            val current=values.keys.associateWith {snapshot(it).stamp}
            val changed=JSONObject(case.queue.toString()).put("contactDraft",JSONObject().put("name","Preserve concurrent work"))
            db.saveJson(queueKey,legacy(queueKey),changed){_,bytes->bytes}
            assertFalse(db.editorTransaction(current,writes,::legacy,{true}){_,bytes->bytes})
            f.same(case.data,snapshot(case.source).value);f.same(changed,snapshot(queueKey).value)
        }
    }
    @Test fun allProtectedActionsRejectMissingOrStaleActiveGenerationBeforeOpeningOldStorage() {
        val app=RuntimeEnvironment.getApplication();val owner="${UUID.randomUUID()}:${UUID.randomUUID()}";val queue=EditorRecovery.store(owner,f.activeMenu)
        CookieManager.getInstance().setCookie(app.getString(R.string.business_os_origin),"session=original-generation; Path=/")
        ChatFiles.bind(app,owner);app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().putString("menu",f.activeMenu).commit();assertTrue(PhoneSync.set(app,owner,false))
        val db=WorkspaceDb.open(app);fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"original-generation-${LocalWork.digest(key)}"))
        db.saveJson(queue,legacy(queue),JSONObject().put("raw","Must not be decrypted by a stale page")){_,bytes->bytes}
        val before=db.editorSnapshot(queue,legacy(queue)){_,bytes->bytes}.stamp
        try {
            for(action in listOf("list","read","history","checkReceipt"))for(generation in listOf<String?>(null,"","f".repeat(64))) {
                val request=JSONObject().put("id",UUID.randomUUID().toString()).put("owner",owner).put("protectedOriginal",JSONObject().put("action",action))
                if(generation!=null)request.put("generation",generation)
                val reply=JSONObject(EditorStore.handle(app,owner,request.toString(),Uri.parse("/dashboard")))
                assertFalse(reply.getBoolean("ok"));assertEquals("Workspace changed. Reopen before saving.",reply.getString("message"))
                assertEquals(before,db.editorSnapshot(queue,legacy(queue)){_,bytes->bytes}.stamp);assertFalse(PhoneSync.enabled(app,owner))
            }
        } finally {
            db.forget(queue,legacy(queue));app.getSharedPreferences("phone_sync",Context.MODE_PRIVATE).edit().clear().commit()
            app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().clear().commit();CookieManager.getInstance().removeAllCookies(null)
        }
    }
}
