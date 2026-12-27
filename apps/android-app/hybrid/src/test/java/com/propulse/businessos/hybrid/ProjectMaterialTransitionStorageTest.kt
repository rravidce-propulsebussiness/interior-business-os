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
class ProjectMaterialTransitionStorageTest {
    private val f=MaterialFixture
    @Test fun rawLocatorSubmissionAndClaimUseOneAtomicCasAndPreserveConcurrentOriginals() {
        val app=RuntimeEnvironment.getApplication();val path=File(app.noBackupFilesDir,"material-atomic-${UUID.randomUUID()}.sqlite")
        fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"material-atomic-${LocalWork.digest(key)}"))
        WorkspaceDb(app,path).use {db->
            fun snap(key:String)=db.editorSnapshot(key,legacy(key)){_,bytes->bytes}
            val raw=f.raw();val source=f.storage();val queue=f.queueKey;val retained=ProjectMaterialTransitionDrafts.retain(JSONObject(),f.project,f.material)
            val empty=mapOf(source to snap(source).stamp,queue to snap(queue).stamp)
            assertThrows(android.database.sqlite.SQLiteFullException::class.java){db.editorTransaction(empty,mapOf(source to raw,queue to retained),::legacy,{true}){key,bytes->if(key==queue)throw android.database.sqlite.SQLiteFullException("simulated full");bytes}}
            assertEquals("",snap(source).stamp);assertEquals("",snap(queue).stamp)
            assertTrue(db.editorTransaction(empty,mapOf(source to raw,queue to retained),::legacy,{true}){_,bytes->bytes})
            val old=mapOf(source to snap(source).stamp,queue to snap(queue).stamp)
            val pending=ProjectMaterialTransitionDrafts.submit(source,f.target(),raw,f.grant(),f.token(raw,retained),f.operation,retained)
            val other=JSONObject().put("key",f.request).put("kind","crm").put("state","review").put("input",JSONObject().put("raw","Keep another original"))
            val concurrent=f.copy(retained).put("version",retained.getLong("version")+1).put("rows",JSONArray().put(other)).put("contactDraft",JSONObject().put("name","Keep contact"))
            db.saveJson(queue,legacy(queue),concurrent){_,bytes->bytes}
            assertFalse(db.editorTransaction(old,mapOf(source to pending.data,queue to pending.queue),::legacy,{true}){_,bytes->bytes});f.same(raw,snap(source).value)
            val latest=snap(queue);val next=ProjectMaterialTransitionDrafts.submit(source,f.target(),raw,f.grant(),f.token(raw,latest.value),f.operation,latest.value)
            val stamps=mapOf(source to snap(source).stamp,queue to latest.stamp)
            var checks=0;assertThrows(IllegalStateException::class.java){db.editorTransaction(stamps,mapOf(source to next.data,queue to next.queue),::legacy,{++checks<2}){_,bytes->bytes}}
            f.same(raw,snap(source).value);f.same(concurrent,snap(queue).value)
            assertTrue(db.editorTransaction(stamps,mapOf(source to next.data,queue to next.queue),::legacy,{true}){_,bytes->bytes})
            val saved=snap(queue).value;assertEquals(2,saved.getJSONArray("rows").length());f.same(other,saved.getJSONArray("rows").getJSONObject(0));assertEquals("Keep contact",saved.getJSONObject("contactDraft").getString("name"))
            val sourceBefore=snap(source);val queueBefore=snap(queue);val claim=ProjectMaterialTransitionDrafts.claim(sourceBefore.value,queueBefore.value,f.operation,f.claim,f.grant())
            val observed=mapOf(source to sourceBefore.stamp,queue to queueBefore.stamp)
            assertThrows(android.database.sqlite.SQLiteFullException::class.java){db.editorTransaction(observed,mapOf(source to claim.data,queue to claim.queue),::legacy,{true}){key,bytes->if(key==queue)throw android.database.sqlite.SQLiteFullException("claim interrupted");bytes}}
            assertEquals(sourceBefore.stamp,snap(source).stamp);assertEquals(queueBefore.stamp,snap(queue).stamp)
            assertTrue(db.editorTransaction(observed,mapOf(source to claim.data,queue to claim.queue),::legacy,{true}){_,bytes->bytes})
            assertEquals("sending",snap(source).value.getJSONObject("slot").getJSONObject("submission").getString("phase"));assertFalse(ProjectMaterialTransitionCancellation.neverDispatched(snap(source).value,snap(queue).value.getJSONArray("rows").getJSONObject(1)))
            assertFalse(db.editorTransaction(observed,mapOf(source to next.data,queue to next.queue),::legacy,{true}){_,bytes->bytes})
        }
    }
    @Test fun everyMaterialBridgeActionRejectsStaleGenerationBeforeDecryptingOrSchedulingAnything() {
        val app=RuntimeEnvironment.getApplication();val owner="${UUID.randomUUID()}:${UUID.randomUUID()}";val queue=EditorRecovery.store(owner,f.menu)
        CookieManager.getInstance().setCookie(app.getString(R.string.business_os_origin),"session=material-generation; Path=/")
        ChatFiles.bind(app,owner);app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().putString("menu",f.menu).commit();assertTrue(PhoneSync.set(app,owner,false))
        val db=WorkspaceDb.open(app);fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"material-generation-${LocalWork.digest(key)}"))
        db.saveJson(queue,legacy(queue),JSONObject().put("raw","Never decrypt this fixture")){_,bytes->bytes};val before=db.editorSnapshot(queue,legacy(queue)){_,bytes->bytes}.stamp
        try {
            for((field,actions) in listOf("projectMaterialTransitionDraft" to listOf("list","read","save","submit","start","startFresh","history","checkReceipt"),
                "projectMaterialTransitionCancellation" to listOf("list","inspect","cancel")))for(action in actions)for(generation in listOf<String?>(null,"","f".repeat(64))) {
                val request=JSONObject().put("id",UUID.randomUUID().toString()).put("owner",owner).put(field,JSONObject().put("action",action))
                if(generation!=null)request.put("generation",generation)
                val response=JSONObject(EditorStore.handle(app,owner,request.toString(),Uri.parse("/dashboard")))
                assertFalse(response.getBoolean("ok"));assertEquals("Workspace changed. Reopen before saving.",response.getString("message"));assertEquals(before,db.editorSnapshot(queue,legacy(queue)){_,bytes->bytes}.stamp);assertFalse(PhoneSync.enabled(app,owner))
            }
        } finally {
            db.forget(queue,legacy(queue));app.getSharedPreferences("phone_sync",Context.MODE_PRIVATE).edit().clear().commit()
            app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().clear().commit();CookieManager.getInstance().removeAllCookies(null)
        }
    }
}
