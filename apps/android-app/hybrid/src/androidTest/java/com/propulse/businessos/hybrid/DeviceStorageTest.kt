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
    }
}
