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
class CompanySettingsStorageTest {
    private val f=SettingsFixture
    @Test fun rawLocatorSubmissionAndClaimUseOneAtomicCasAndPreserveConcurrentOriginals() {
        val app=RuntimeEnvironment.getApplication();val path=File(app.noBackupFilesDir,"settings-atomic-${UUID.randomUUID()}.sqlite")
        fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"settings-atomic-${LocalWork.digest(key)}"))
        WorkspaceDb(app,path).use {db->
            fun snap(key:String)=db.editorSnapshot(key,legacy(key)){_,bytes->bytes}
            val raw=f.raw();val source=f.storage();val queue=f.queueKey;val retained=CompanySettingsDrafts.retain(JSONObject(),f.org,"company")
            val empty=mapOf(source to snap(source).stamp,queue to snap(queue).stamp)
            assertThrows(android.database.sqlite.SQLiteFullException::class.java){db.editorTransaction(empty,mapOf(source to raw,queue to retained),::legacy,{true}){key,bytes->if(key==queue)throw android.database.sqlite.SQLiteFullException("simulated full");bytes}}
            assertEquals("",snap(source).stamp);assertEquals("",snap(queue).stamp)
            assertTrue(db.editorTransaction(empty,mapOf(source to raw,queue to retained),::legacy,{true}){_,bytes->bytes})
            val old=mapOf(source to snap(source).stamp,queue to snap(queue).stamp)
            val pending=CompanySettingsDrafts.submit(source,f.target(),raw,f.grant(),f.token(raw,retained),f.operation,retained)
            val other=JSONObject().put("key",f.request).put("kind","crm").put("state","review").put("input",JSONObject().put("raw","Keep another original"))
            val concurrent=f.copy(retained).put("version",retained.getLong("version")+1).put("rows",JSONArray().put(other)).put("contactDraft",JSONObject().put("name","Keep contact"))
            db.saveJson(queue,legacy(queue),concurrent){_,bytes->bytes}
            assertFalse(db.editorTransaction(old,mapOf(source to pending.data,queue to pending.queue),::legacy,{true}){_,bytes->bytes});f.same(raw,snap(source).value)
            val latest=snap(queue);val next=CompanySettingsDrafts.submit(source,f.target(),raw,f.grant(),f.token(raw,latest.value),f.operation,latest.value)
            val stamps=mapOf(source to snap(source).stamp,queue to latest.stamp)
            var checks=0;assertThrows(IllegalStateException::class.java){db.editorTransaction(stamps,mapOf(source to next.data,queue to next.queue),::legacy,{++checks<2}){_,bytes->bytes}}
            f.same(raw,snap(source).value);f.same(concurrent,snap(queue).value)
            assertTrue(db.editorTransaction(stamps,mapOf(source to next.data,queue to next.queue),::legacy,{true}){_,bytes->bytes})
            val saved=snap(queue).value;assertEquals(2,saved.getJSONArray("rows").length());f.same(other,saved.getJSONArray("rows").getJSONObject(0));assertEquals("Keep contact",saved.getJSONObject("contactDraft").getString("name"))
            val sourceBefore=snap(source);val queueBefore=snap(queue);val claim=CompanySettingsDrafts.claim(sourceBefore.value,queueBefore.value,f.operation,f.claim,f.grant())
            val observed=mapOf(source to sourceBefore.stamp,queue to queueBefore.stamp)
            assertThrows(android.database.sqlite.SQLiteFullException::class.java){db.editorTransaction(observed,mapOf(source to claim.data,queue to claim.queue),::legacy,{true}){key,bytes->if(key==queue)throw android.database.sqlite.SQLiteFullException("claim interrupted");bytes}}
            assertEquals(sourceBefore.stamp,snap(source).stamp);assertEquals(queueBefore.stamp,snap(queue).stamp)
            assertTrue(db.editorTransaction(observed,mapOf(source to claim.data,queue to claim.queue),::legacy,{true}){_,bytes->bytes})
            assertEquals("sending",snap(source).value.getJSONObject("slot").getJSONObject("submission").getString("phase"));assertFalse(CompanySettingsCancellation.neverDispatched(snap(source).value,snap(queue).value.getJSONArray("rows").getJSONObject(1)))
            assertFalse(db.editorTransaction(observed,mapOf(source to next.data,queue to next.queue),::legacy,{true}){_,bytes->bytes})
        }
    }
    @Test fun everySettingsBridgeActionRejectsStaleGenerationBeforeDecryptingOrSchedulingAnything() {
        val app=RuntimeEnvironment.getApplication();val owner="${UUID.randomUUID()}:${UUID.randomUUID()}";val queue=EditorRecovery.store(owner,f.menu)
        CookieManager.getInstance().setCookie(app.getString(R.string.business_os_origin),"session=settings-generation; Path=/")
        ChatFiles.bind(app,owner);app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().putString("menu",f.menu).commit();assertTrue(PhoneSync.set(app,owner,false))
        val db=WorkspaceDb.open(app);fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"settings-generation-${LocalWork.digest(key)}"))
        db.saveJson(queue,legacy(queue),JSONObject().put("raw","Never decrypt this fixture")){_,bytes->bytes};val before=db.editorSnapshot(queue,legacy(queue)){_,bytes->bytes}.stamp
        try {
            for((field,actions) in listOf("companySettingsDraft" to listOf("list","read","save","submit","start","startFresh","history","checkReceipt"),
                "companySettingsAttachment" to listOf("begin","part","seal","read","prepare","clear"),
                "companySettingsCancellation" to listOf("list","inspect","cancel")))for(action in actions)for(generation in listOf<String?>(null,"","f".repeat(64))) {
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
    @Test fun originalImageDraftAndChunkCommitAtomicallyAndClearNeverDeletesOriginalBytes() {
        val app=RuntimeEnvironment.getApplication();val path=File(app.noBackupFilesDir,"settings-image-${UUID.randomUUID()}.sqlite")
        fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"settings-image-${LocalWork.digest(key)}"))
        WorkspaceDb(app,path).use {db->
            fun snap(key:String)=db.editorSnapshot(key,legacy(key)){_,bytes->bytes}
            val target=f.target("branding");val raw=f.raw(f.values("branding"),target);val source=f.storage(target);val image=byteArrayOf(1,2,3,4)
            val selection=JSONObject().put("key",f.operation).put("name","Original 保留.png").put("mime","image/png").put("byteSize",image.size).put("sha256",CompanySettingsFiles.digest(image)).put("preparedHash",JSONObject.NULL)
            val fileKey=CompanySettingsFiles.key(f.owner,f.menu,target,"logoDataUri",f.operation);val manifest=CompanySettingsFiles.document(f.owner,f.menu,target,"logoDataUri",selection,JSONObject())
            val read=CompanySettingsDrafts.Read(source,raw,f.queueKey,JSONObject(),CompanySettingsSources.Snapshot(f.grant(target),emptyMap()),emptyMap())
            val selected=CompanySettingsFiles.begin(read,target,f.token(raw,grant=f.grant(target)),f.values("branding"),"logoDataUri",manifest,JSONObject())
            val before=mapOf(source to "",fileKey to "");val writes=mapOf(source to selected,fileKey to manifest)
            assertThrows(android.database.sqlite.SQLiteFullException::class.java){db.editorTransaction(before,writes,::legacy,{true}){key,bytes->if(key==fileKey)throw android.database.sqlite.SQLiteFullException("original manifest full");bytes}}
            assertEquals("",snap(source).stamp);assertEquals("",snap(fileKey).stamp)
            assertTrue(db.editorTransaction(before,writes,::legacy,{true}){_,bytes->bytes})
            val appended=CompanySettingsFiles.append(manifest,0,image,null);val partKey=CompanySettingsFiles.partKey(fileKey,0)
            val stamps=mapOf(source to snap(source).stamp,fileKey to snap(fileKey).stamp,partKey to "");val partWrites=mapOf(fileKey to appended.manifest,partKey to appended.chunk)
            var checks=0;assertThrows(IllegalStateException::class.java){db.editorTransaction(stamps,partWrites,::legacy,{++checks<2}){_,bytes->bytes}}
            assertEquals(0,snap(fileKey).value.getInt("bytes"));assertEquals("",snap(partKey).stamp)
            assertTrue(db.editorTransaction(stamps,partWrites,::legacy,{true}){_,bytes->bytes})
            val sealed=CompanySettingsFiles.seal(snap(fileKey).value){snap(partKey).value};val sealStamps=mapOf(source to snap(source).stamp,fileKey to snap(fileKey).stamp,partKey to snap(partKey).stamp)
            assertTrue(db.editorTransaction(sealStamps,mapOf(fileKey to sealed),::legacy,{true}){_,bytes->bytes})
            val selectedRead=read.copy(data=selected);val files=JSONObject().put("logoDataUri",CompanySettingsFiles.descriptor(sealed));val preparedValues=f.values("branding").put("logoDataUri","data:image/png;base64,AAAA")
            val prepared=CompanySettingsFiles.prepare(selectedRead,target,f.token(selected,grant=f.grant(target)),"logoDataUri",f.operation,preparedValues,files)
            val observed=mapOf(source to snap(source).stamp,fileKey to snap(fileKey).stamp,partKey to snap(partKey).stamp)
            assertThrows(android.database.sqlite.SQLiteFullException::class.java){db.editorTransaction(observed,mapOf(source to prepared),::legacy,{true}){_,_->throw android.database.sqlite.SQLiteFullException("prepare full")}}
            f.same(selected,snap(source).value);assertArrayEquals(image,CompanySettingsFiles.bytes(sealed,0,snap(partKey).value))
            assertTrue(db.editorTransaction(observed,mapOf(source to prepared),::legacy,{true}){_,bytes->bytes})
            val descriptor=CompanySettingsFiles.descriptor(sealed,prepared.getJSONObject("slot").getJSONObject("attachments").getJSONObject("logoDataUri"))
            val cleared=CompanySettingsFiles.prepare(selectedRead.copy(data=prepared),target,f.token(prepared,grant=f.grant(target)),"logoDataUri",f.operation,f.values("branding"),JSONObject().put("logoDataUri",descriptor),true)
            assertTrue(db.editorTransaction(mapOf(source to snap(source).stamp),mapOf(source to cleared),::legacy,{true}){_,bytes->bytes})
            assertFalse(snap(source).value.getJSONObject("slot").has("attachments"));assertArrayEquals(image,CompanySettingsFiles.bytes(snap(fileKey).value,0,snap(partKey).value))
        }
    }
    @Test fun cancellationArchiveAndBothLiveCopiesRollbackTogetherAndDoNotTouchIndependentHistory() {
        val app=RuntimeEnvironment.getApplication();val path=File(app.noBackupFilesDir,"settings-cancel-${UUID.randomUUID()}.sqlite")
        fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"settings-cancel-${LocalWork.digest(key)}"))
        WorkspaceDb(app,path).use {db->
            fun snap(key:String)=db.editorSnapshot(key,legacy(key)){_,bytes->bytes}
            val pending=f.pending();val source=f.storage();db.saveJson(source,legacy(source),pending.data){_,bytes->bytes};db.saveJson(f.queueKey,legacy(f.queueKey),pending.queue){_,bytes->bytes}
            db.saveJson(f.moduleKey,legacy(f.moduleKey),f.module()){_,bytes->bytes}
            val archiveKey=source+":archive:"+LocalWork.digest(source+"\u0000"+EditorRecovery.fingerprint(pending.data.getJSONObject("slot")))
            val stamps=mapOf(source to snap(source).stamp,f.queueKey to snap(f.queueKey).stamp,f.moduleKey to snap(f.moduleKey).stamp,archiveKey to "")
            val review=CompanySettingsCancellation.inspect(pending.data,pending.row,stamps);val plan=CompanySettingsCancellation.cancel(pending.data,pending.queue,f.operation,review.getString("token"),f.request,stamps)
            val writes=linkedMapOf(archiveKey to plan.archive,source to plan.data,f.queueKey to plan.queue)
            assertThrows(android.database.sqlite.SQLiteFullException::class.java){db.editorTransaction(stamps,writes,::legacy,{true}){key,bytes->if(key==f.queueKey)throw android.database.sqlite.SQLiteFullException("cancel full");bytes}}
            assertEquals("",snap(archiveKey).stamp);f.same(pending.data,snap(source).value);f.same(pending.queue,snap(f.queueKey).value)
            var checks=0;assertThrows(IllegalStateException::class.java){db.editorTransaction(stamps,writes,::legacy,{++checks<2}){_,bytes->bytes}}
            assertEquals("",snap(archiveKey).stamp);f.same(pending.data,snap(source).value)
            assertTrue(db.editorTransaction(stamps,writes,::legacy,{true}){_,bytes->bytes})
            f.same(plan.reply,CompanySettingsCancellation.terminal(snap(source).value,snap(f.queueKey).value,f.operation,snap(archiveKey).value))
            assertFalse(db.editorTransaction(stamps,writes,::legacy,{true}){_,bytes->bytes})
        }
    }

}
