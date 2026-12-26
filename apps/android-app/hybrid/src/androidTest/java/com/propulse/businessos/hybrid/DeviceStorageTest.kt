package com.propulse.businessos.hybrid

import android.util.AtomicFile
import android.util.Base64
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec

/** Only the isolated validation application is eligible for this rehearsal. */
@RunWith(AndroidJUnit4::class)
class DeviceStorageTest {
    private val context get() = InstrumentationRegistry.getInstrumentation().targetContext.also {
        check(it.packageName=="com.propulse.businessos.validation")
    }

    private fun seal(id:String,plain:ByteArray):ByteArray {
        val cipher=Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE,InboxPreview.key())
        cipher.updateAAD(id.toByteArray())
        return cipher.iv+cipher.doFinal(plain)
    }

    private fun open(id:String,bytes:ByteArray):ByteArray {
        val cipher=Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE,InboxPreview.key(),GCMParameterSpec(128,bytes,0,12))
        cipher.updateAAD(id.toByteArray())
        return cipher.doFinal(bytes,12,bytes.size-12)
    }

    @Test fun authenticatedLegacyImportAndRestart() {
        val root=File(context.noBackupFilesDir,UUID.randomUUID().toString()).apply { mkdirs() }
        val path=File(root,"device.sqlite")
        val file=AtomicFile(File(root,"legacy"))
        val id="history:synthetic:line:911111111111"
        val doc=JSONObject().put("rows",JSONArray((1..81).map {
            JSONObject().put("id",it.toString()).put("body","Synthetic attachment receipt")
        }))
        val bytes=doc.toString().toByteArray()
        file.baseFile.writeBytes(seal(id,bytes))
        WorkspaceDb(context,path).use { db ->
            val rejected=runCatching { db.read("history:other",file){open("history:other",it)} }
            assertTrue(rejected.isFailure)
            assertTrue(file.baseFile.exists())
            assertArrayEquals(bytes,db.read(id,file){open(id,it)})
            assertFalse(file.baseFile.exists())
            db.saveJson(id,file,doc,::seal)
        }
        WorkspaceDb(context,path).use { db ->
            val latest=db.history(id,file,null,null,::open)
            assertEquals(40,latest.getJSONArray("rows").length())
            assertEquals("42",latest.getString("before"))
            val earlier=db.history(id,file,"42",null,::open)
            assertEquals("2",earlier.getString("before"))
            assertEquals(0,db.readJson("history:other",file,0,40,::open).length())
        }
        assertFalse(String(path.readBytes(),Charsets.ISO_8859_1).contains("Synthetic attachment receipt"))
    }

    @Test fun installedUpgradeRetainsPendingWork() {
        val args=InstrumentationRegistry.getArguments()
        val phase=args.getString("phase") ?: "self"
        val token=args.getString("fixture") ?: UUID.randomUUID().toString()
        val expected=args.getString("expectedCode")?.toLong()
        val offlineRestart=args.getString("offlineRestart")=="true"
        if(offlineRestart) {
            // Confirm the guest's radio state and the same validated-network
            // predicate used by the app. Sync OFF alone is not an offline test.
            check(expected==39L || expected==40L)
            assertEquals(1,android.provider.Settings.Global.getInt(context.contentResolver,
                android.provider.Settings.Global.AIRPLANE_MODE_ON,0))
            val deadline=android.os.SystemClock.elapsedRealtime()+30_000L
            while(SavedWebsite.internet(context) && android.os.SystemClock.elapsedRealtime()<deadline)
                android.os.SystemClock.sleep(250)
            assertFalse("Emulator still has validated internet",SavedWebsite.internet(context))
        }
        if(expected!=null) {
            val installed=androidx.core.content.pm.PackageInfoCompat.getLongVersionCode(context.packageManager.getPackageInfo(context.packageName,0))
            assertEquals(expected,installed)
            assertEquals(when(installed) {
                31L,36L -> "legacy"
                37L -> "seed"
                38L,39L -> "verify"
                40L -> "recovery"
                else -> error("Unknown rehearsal build")
            },phase)
            verifyLegacyWork(token,installed)
            if(phase=="legacy") {
                assertFalse(ModuleRuntime.enabled(context))
                return
            }
        }
        val id="editor:synthetic:$token"
        assertFalse(PhoneSync.enabled(context,"1".repeat(73)))
        if(phase=="seed" || phase=="self") {
            val row=JSONObject().put("key",token).put("state","pending").put("kind","crm")
            LocalWork.save(context,id,JSONObject().put("rows",JSONArray().put(row)))
            LocalWork.saveBytes(context,"$id:file:$token:0",token.toByteArray())
        }
        val row=LocalWork.read(context,id).getJSONArray("rows").getJSONObject(0)
        assertEquals(token,row.getString("key"))
        assertEquals("pending",row.getString("state"))
        assertArrayEquals(token.toByteArray(),LocalWork.bytes(context,"$id:file:$token:0"))
        if(phase=="recovery")assertFalse(ModuleRuntime.enabled(context))
        else assertTrue(ModuleRuntime.enabled(context))
        verifyConversationUpgrade(token,phase=="seed" || phase=="self")
        verifyRetiredDraftUpgrade(token,phase)
        verifyBillUpgrade(token,phase)
        if(offlineRestart) {
            assertFalse(SavedWebsite.internet(context))
            InstrumentationRegistry.getInstrumentation().sendStatus(2,android.os.Bundle().apply {
                putString("business_os_offline_restart","Retained work, attachments and receipts verified offline after force-stop on code $expected")
            })
        }
    }

    // A committed retirement must remain retired even when an interrupted
    // filesystem cleanup leaves an authenticated older AtomicFile backup.
    // Keep this fixture separate from active editor jobs and customer data.
    private fun verifyRetiredDraftUpgrade(token:String,phase:String) {
        val root=File(context.noBackupFilesDir,"retirement-${UUID.fromString(token)}")
        val seed=phase=="seed" || phase=="self"
        if(seed)check(root.mkdirs())
        val path=File(root,"retirement.sqlite")
        val legacy=AtomicFile(File(root,"retired-v1"))
        val kept=AtomicFile(File(root,"pending-v1"))
        val owner="$token:11111111-1111-4111-8111-111111111111"
        val id="editor:$owner:retired"
        val pending="editor:$owner:pending"
        val old=JSONObject().put("rows",JSONArray().put(JSONObject()
            .put("key",token).put("kind","crm").put("state","draft")))
        val retained=JSONObject().put("rows",JSONArray().put(JSONObject()
            .put("key",token).put("kind","crm").put("state","pending")))
        val before=File(root,"before-stamp")
        val retired=File(root,"retired-stamp")
        val backup=File(legacy.baseFile.path+".bak")
        if(seed) {
            WorkspaceDb(context,path).use { db ->
                db.saveJson(id,legacy,old,::seal)
                db.saveJson(pending,kept,retained,::seal)
                before.writeText(db.editorSnapshot(id,legacy,::open).stamp)
                assertEquals("draft",db.readJson(id,legacy,0,10,::open)
                    .getJSONArray("rows").getJSONObject(0).getString("state"))
            }
            if(phase=="seed")return
        }
        val installed=androidx.core.content.pm.PackageInfoCompat.getLongVersionCode(context.packageManager.getPackageInfo(context.packageName,0))
        if(phase=="self" || installed==38L) {
            val stale=seal(id,old.toString().toByteArray())
            backup.writeBytes(stale)
            WorkspaceDb(context,path).use { db ->
                val key=LocalWork.digest(id)
                db.writableDatabase.execSQL("""CREATE TRIGGER reject_retirement BEFORE INSERT ON documents
                    WHEN NEW.token='$key' AND NEW.part=-1 BEGIN SELECT RAISE(ABORT,'synthetic write failure'); END""")
                assertTrue(runCatching { db.forget(id,legacy) }.exceptionOrNull() is android.database.sqlite.SQLiteException)
                assertArrayEquals(stale,backup.readBytes())
                assertEquals(before.readText(),db.editorSnapshot(id,legacy,::open).stamp)
                db.writableDatabase.execSQL("DROP TRIGGER reject_retirement")
                db.forget(id,legacy)
                assertFalse(LocalWork.hasFile(legacy))
                retired.writeText(db.editorSnapshot(id,legacy,::open).stamp)
                assertNotEquals(before.readText(),retired.readText())
            }
            // Simulate process death after the database commit and before
            // filesystem cleanup. Later APKs must not import this backup.
            backup.writeBytes(stale)
        }
        assertTrue(backup.isFile)
        WorkspaceDb(context,path).use { db ->
            val forbidden:(String,ByteArray)->ByteArray={ _,_ -> error("Retired draft was decrypted") }
            assertNull(db.read(id,legacy){error("Retired draft was decrypted")})
            assertEquals(0,db.readJson(id,legacy,0,10,forbidden).length())
            assertEquals(retired.readText(),db.editorSnapshot(id,legacy,forbidden).stamp)
            assertFalse(db.editorTransaction(mapOf(id to before.readText()),mapOf(id to old),
                {legacy},{true},::seal))
            assertEquals(retired.readText(),db.editorSnapshot(id,legacy,forbidden).stamp)
            val active=db.readJson(pending,kept,0,10,::open).getJSONArray("rows").getJSONObject(0)
            assertEquals(token,active.getString("key"))
            assertEquals("pending",active.getString("state"))
        }
        assertTrue(backup.isFile)
        InstrumentationRegistry.getInstrumentation().sendStatus(2,android.os.Bundle().apply {
            putString("business_os_retirement","Retired draft stayed absent and pending draft survived code $installed")
        })
    }

    // These are synthetic historical formats, never production package identities.
    private fun verifyLegacyWork(token:String,installed:Long) {
        val root=File(context.noBackupFilesDir,"workspace").apply { mkdirs() }
        for(code in listOf(31L,36L,37L).filter { it<=installed }) {
            val id="editor:legacy:$token:$code"
            val file=AtomicFile(File(root,LocalWork.digest(id)))
            val key=UUID.nameUUIDFromBytes("$token-$code".toByteArray()).toString()
            val part="$id:file:$key:0"
            val bytes="Private synthetic attachment $key".toByteArray()
            val row=JSONObject().put("key",key).put("state","pending").put("kind","crm")
            val doc=JSONObject().put("rows",JSONArray().put(row))
            if(installed==code) {
                assertFalse(LocalWork.hasFile(file))
                val sealed=seal(id,doc.toString().toByteArray())
                // Simulate an interrupted AtomicFile replace on the second installation.
                if(code==36L) {
                    File(file.baseFile.path+".bak").writeBytes(sealed)
                    file.baseFile.writeBytes(byteArrayOf(1,2))
                } else file.baseFile.writeBytes(sealed)
                LocalWork.saveBytes(context,part,bytes)
            }
            assertArrayEquals(bytes,LocalWork.bytes(context,part))
            if(installed<38L) {
                assertTrue(LocalWork.hasFile(file))
                continue
            }
            if(installed==38L)assertTrue(LocalWork.hasFile(file))
            else assertFalse(LocalWork.hasFile(file))
            val saved=LocalWork.read(context,id)
            val records=saved.getJSONArray("rows")
            assertEquals(1,records.length())
            assertEquals(key,records.getJSONObject(0).getString("key"))
            assertEquals("pending",records.getJSONObject(0).getString("state"))
            assertFalse(LocalWork.hasFile(file))
            if(installed==38L)LocalWork.save(context,id,saved)
        }
        InstrumentationRegistry.getInstrumentation().sendStatus(2,android.os.Bundle().apply {
            putString("business_os_legacy","Checked code $installed, localFirst="+ModuleRuntime.enabled(context))
        })
    }

    private fun verifyBillUpgrade(token:String,phase:String) {
        val key="editor:synthetic-billing:$token"
        val revision=UUID.nameUUIDFromBytes("revision-$token".toByteArray()).toString()
        val first=ByteArray(EditorFiles.CHUNK) { (it*31+7).toByte() }
        val last="Synthetic invoice attachment $token".toByteArray()
        val bytes=first.size+last.size
        val request=JSONObject().put("part",token)
        fun writePart(index:Int,part:ByteArray) {
            val reply=JSONObject()
            val write=JSONObject(request.toString()).put("index",index)
                .put("data",Base64.encodeToString(part,Base64.NO_WRAP))
            EditorFiles.handle(context,key,LocalWork.read(context,key),write,reply) { true }
            assertTrue(reply.getBoolean("written"))
        }
        // Persist only the first chunk on the initial installation.
        if (phase=="seed" || phase=="self") {
            writePart(0,first)
            EditorFiles.collect(context,key,null,JSONArray())
            assertArrayEquals(first,LocalWork.bytes(context,"$key:file:$token:0"))
            if (phase=="seed") return
        }
        val stored=LocalWork.read(context,key)
        val installed=androidx.core.content.pm.PackageInfoCompat.getLongVersionCode(context.packageManager.getPackageInfo(context.packageName,0))
        if (phase=="self" || installed==38L) {
            assertFalse(stored.has("rows"))
            assertArrayEquals(first,LocalWork.bytes(context,"$key:file:$token:0"))
            assertEquals(first.size,LocalWork.read(context,"$key:uploads").getJSONObject(token).getInt("size"))
            writePart(0,first)
            val changed=first.clone().also { it[0]=0 }
            assertTrue(runCatching { writePart(0,changed) }.exceptionOrNull() is IllegalArgumentException)
            writePart(1,last)
            val file=JSONObject().put("key",token).put("name","fixture.pdf")
                .put("type","application/pdf").put("size",bytes)
            val input=JSONObject().put("kind","purchase_bill").put("billVersion",revision)
                .put("fields",JSONObject().put("notes","Synthetic supplier")).put("state",JSONObject())
            val row=JSONObject().put("key",revision).put("state","draft").put("kind","bill")
                .put("label","Synthetic bill").put("file",file).put("input",input)
            val rows=JSONArray().put(row)
            EditorFiles.validate(context,key,rows)
            LocalWork.save(context,key,JSONObject().put("version",1).put("rows",rows))
        }
        // The second upgrade must read the committed draft without reseeding.
        val saved=LocalWork.read(context,key)
        val rows=saved.getJSONArray("rows")
        assertEquals(1,rows.length())
        assertEquals("draft",rows.getJSONObject(0).getString("state"))
        assertEquals(revision,rows.getJSONObject(0).getJSONObject("input").getString("billVersion"))
        EditorFiles.validate(context,key,rows)
        for ((index,expected) in listOf(first,last).withIndex()) {
            val reply=JSONObject()
            request.put("index",index)
            EditorFiles.handle(context,key,saved,request,reply) { true }
            assertArrayEquals(expected,Base64.decode(reply.getString("data"),Base64.NO_WRAP))
            assertTrue(runCatching {
                EditorFiles.handle(context,key,saved,request,JSONObject()) { false }
            }.exceptionOrNull() is IllegalArgumentException)
        }
        InstrumentationRegistry.getInstrumentation().sendStatus(2,android.os.Bundle().apply {
            putString("business_os_bill","Verified $bytes bytes and draft revision on code $installed")
        })
    }

    // Keep the rehearsal outbox isolated from all jobs and notification
    // services. Only the first install creates the fixture.
    private fun verifyConversationUpgrade(token:String,seed:Boolean) {
        val root=File(context.noBackupFilesDir,"upgrade-${UUID.fromString(token)}")
        if(seed)check(root.mkdirs())
        val file=File(root,"conversations.sqlite")
        val legacy=AtomicFile(File(root,"queue-v1"))
        val historyFile=AtomicFile(File(root,"history-v1"))
        val scope="$token:11111111-1111-4111-8111-111111111111"
        val line="22222222-2222-4222-8222-222222222222"
        val to="911111111111"
        val history="history:$scope:$line:$to"
        if(seed) {
            fun pending(id:String,check:Boolean)=JSONObject().put("scope",scope).put("line",line)
                .put("to",to).put("body","Synthetic pending message").put("created",123456789L)
                .put("id",id).put("check",check).put("replyToId",token)
            val queue=JSONArray().put(pending(token,false)).put(pending(line,true))
            legacy.baseFile.writeBytes(seal("queue",JSONObject().put("rows",queue).toString().toByteArray()))
            WorkspaceDb(context,file){ 0L }.use { db ->
                assertEquals(2,db.readJson("queue",legacy,0,100,::open).getJSONArray("rows").length())
                assertTrue(legacy.baseFile.exists())
            }
            WorkspaceDb(context,file).use { db ->
                val rows=JSONArray()
                for(i in 1..1000)rows.put(JSONObject().put("id","m$i").put("body","Synthetic message $i"))
                db.saveJson(history,historyFile,JSONObject().put("rows",rows),::seal)
            }
        }
        assertTrue(file.isFile)
        WorkspaceDb(context,file).use { db ->
            val queue=db.readJson("queue",legacy,0,100,::open).getJSONArray("rows")
            assertFalse(legacy.baseFile.exists())
            val visible=PhoneOutbox.rows(queue,scope,line,to,"")
            assertEquals(2,visible.length())
            assertEquals(token,visible.getJSONObject(0).getString("id"))
            assertEquals("queued",visible.getJSONObject(0).getString("status"))
            assertEquals("uncertain",visible.getJSONObject(1).getString("status"))
            assertEquals(token,visible.getJSONObject(1).getString("replyToId"))
            assertEquals(0,PhoneOutbox.rows(queue,"$scope-other",line,to,"").length())
            assertEquals(0,PhoneOutbox.rows(queue,scope,token,to,"").length())
            // A third, independently acknowledged operation must not reappear
            // as pending on an upgrade or on the hosted recovery build.
            val accepted=JSONObject(queue.getJSONObject(1).toString())
                .put("id","33333333-3333-4333-8333-333333333333")
                .put("body","Synthetic acknowledged reply")
            if(seed) {
                assertFalse(db.acceptedReply(accepted,::open))
                queue.put(accepted)
                db.saveJson("queue",legacy,JSONObject().put("rows",queue),::seal)
                db.acknowledgeReply(queue,2,accepted,::seal)
            }
            assertTrue(db.acceptedReply(accepted,::open))
            assertFalse(db.acceptedReply(queue.getJSONObject(0),::open))
            assertFalse(db.acceptedReply(queue.getJSONObject(1),::open))
            assertTrue(runCatching {
                db.acceptedReply(JSONObject(accepted.toString()).put("body","Changed"),::open)
            }.exceptionOrNull() is IllegalArgumentException)
            val retained=db.readJson("queue",legacy,0,100,::open).getJSONArray("rows")
            assertEquals(2,retained.length())
            assertEquals(visible.toString(),PhoneOutbox.rows(retained,scope,line,to,"").toString())
            InstrumentationRegistry.getInstrumentation().sendStatus(2,android.os.Bundle().apply {
                putString("business_os_reply","1 accepted receipt, 1 queued and 1 uncertain reply")
            })
            var reads=0
            val start=android.os.SystemClock.elapsedRealtime()
            val latest=db.history(history,historyFile,null,null) { id,data ->
                if(id.startsWith("$history:item:"))reads++
                open(id,data)
            }
            val elapsed=android.os.SystemClock.elapsedRealtime()-start
            assertEquals(40,reads)
            assertEquals("m961",latest.getString("before"))
            assertEquals("m1000",latest.getJSONArray("rows").getJSONObject(39).getString("id"))
            assertEquals("m921",db.history(history,historyFile,"m961",null,::open).getString("before"))
            InstrumentationRegistry.getInstrumentation().sendStatus(2,android.os.Bundle().apply {
                putString("business_os_history","1000 messages, 40 encrypted rows, first window ${elapsed}ms")
            })
        }
    }
}
