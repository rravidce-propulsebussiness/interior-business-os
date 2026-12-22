package com.propulse.businessos.hybrid

import android.util.AtomicFile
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
        assertTrue(ModuleRuntime.enabled(context))
        verifyConversationUpgrade(token,phase=="seed" || phase=="self")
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
