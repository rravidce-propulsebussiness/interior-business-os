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

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class ProjectStageFieldStorageTest {
    private val f=FieldFixture
    @Test fun sameStageIndexAndUploadUuidHaveIndependentWriterStorageAndCannotExchangeManifests() {
        val app=RuntimeEnvironment.getApplication();val path=File(app.noBackupFilesDir,"field-kinds-${UUID.randomUUID()}.sqlite")
        fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"field-kinds-${LocalWork.digest(key)}"))
        WorkspaceDb(app,path).use {db->
            fun snap(key:String)=db.editorSnapshot(key,legacy(key)){_,bytes->bytes}
            val imports=listOf("work","activity","check").associateWith {kind->f.imported(complete=false,action=if(kind=="work")"start" else "done",target=f.target(kind=kind),parts=1)}
            var queue=JSONObject()
            for((kind,imported) in imports) {
                val target=f.target(kind=kind);val source=f.storage(target);val photo=ProjectStageFieldFiles.key(f.owner,f.menu,target,f.upload)
                queue=ProjectStageFieldDrafts.retain(queue,f.project,f.stage,kind,0)
                val writes=linkedMapOf(source to imported.data,photo to imported.manifest,ProjectStageFieldFiles.partKey(photo,0) to imported.chunks.getValue(0),f.queueKey to queue)
                assertTrue(db.editorTransaction(writes.keys.associateWith {snap(it).stamp},writes,::legacy,{true}){_,bytes->bytes})
            }
            assertEquals(3,snap(f.queueKey).value.getJSONObject("projectStageFieldSources").length())
            for((kind,imported) in imports) {
                val target=f.target(kind=kind);val source=f.storage(target);val photo=ProjectStageFieldFiles.key(f.owner,f.menu,target,f.upload)
                assertEquals(EditorRecovery.fingerprint(imported.data),EditorRecovery.fingerprint(snap(source).value));assertEquals(kind,snap(photo).value.getString("kind"))
                assertArrayEquals(imported.bytes.copyOfRange(0,ProjectStageFieldFiles.CHUNK),ProjectStageFieldFiles.bytes(snap(photo).value,0,snap(ProjectStageFieldFiles.partKey(photo,0)).value))
                for(other in imports.keys.filter {it!=kind})assertThrows(Exception::class.java){
                    ProjectStageFieldFiles.document(f.owner,f.menu,f.target(kind=other),f.upload,imported.manifest.getString("name"),imported.manifest.getJSONObject("photo"),snap(photo).value)
                }
            }
        }
    }
    @Test fun everyFieldBridgeActionRejectsStaleGenerationBeforeDecryptingOrSchedulingAnything() {
        val app=RuntimeEnvironment.getApplication();val owner="${UUID.randomUUID()}:${UUID.randomUUID()}";val queue=EditorRecovery.store(owner,f.menu)
        CookieManager.getInstance().setCookie(app.getString(R.string.business_os_origin),"session=field-generation; Path=/")
        ChatFiles.bind(app,owner);app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().putString("menu",f.menu).commit();assertTrue(PhoneSync.set(app,owner,false))
        val db=WorkspaceDb.open(app);fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"field-generation-${LocalWork.digest(key)}"))
        db.saveJson(queue,legacy(queue),JSONObject().put("raw","Never decrypt this fixture")){_,bytes->bytes};val before=db.editorSnapshot(queue,legacy(queue)){_,bytes->bytes}.stamp
        try {
            for((field,actions) in listOf("projectStageFieldDraft" to listOf("list","read","save","submit","start","startFresh","history","checkReceipt"),
                "projectStageFieldAttachment" to listOf("begin","part","seal","read"),"projectStageFieldCancellation" to listOf("list","inspect","cancel")))for(action in actions)for(generation in listOf<String?>(null,"","f".repeat(64))) {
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
