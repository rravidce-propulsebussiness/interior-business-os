package com.propulse.businessos.hybrid

import android.app.Application
import android.util.AtomicFile
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.File

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = Application::class)
class WorkspaceDbTest {
    private val app get() = RuntimeEnvironment.getApplication()

    @Test fun importRequiresAuthenticationAndSurvivesRestart() {
        val path = File(app.noBackupFilesDir, "test.sqlite")
        val legacy = AtomicFile(File(app.noBackupFilesDir, "old"))
        val data = ByteArray(3 * 1024 * 1024 + 11) { (it % 233).toByte() }
        legacy.baseFile.writeBytes(data)
        WorkspaceDb(app, path).use { db ->
            assertThrows(IllegalStateException::class.java) {
                db.read("editor:a", legacy) { error("Invalid GCM tag") }
            }
            assertTrue(legacy.baseFile.exists())
            assertArrayEquals(data, db.read("editor:a", legacy) { it })
            assertFalse(legacy.baseFile.exists())
        }
        WorkspaceDb(app, path).use { db ->
            assertNull(db.read("editor:b", legacy) { it })
            assertArrayEquals(data, db.read("editor:a", legacy) { it })
            assertThrows(IllegalArgumentException::class.java) { db.write("editor:a", legacy, byteArrayOf()) }
            assertArrayEquals(data, db.read("editor:a", legacy) { it })
            db.write("queue", legacy, byteArrayOf(1))
            db.clear(false)
            assertNull(db.read("editor:a", legacy) { it })
            assertArrayEquals(byteArrayOf(1), db.read("queue", legacy) { it })
            db.clear(true)
            assertNull(db.read("queue", legacy) { it })
        }
    }

    @Test fun lowSpaceDefersImportWithoutLosingPendingWork(){
        val path=File(app.noBackupFilesDir,"defer.sqlite")
        val legacy=AtomicFile(File(app.noBackupFilesDir,"deferred-queue"))
        val pending="""{"rows":[{"id":"op1","check":true}]}""".toByteArray()
        legacy.baseFile.writeBytes(pending)
        WorkspaceDb(app,path){ 1024L }.use { db ->
            assertThrows(SecurityException::class.java) {
                db.read("queue",legacy){ throw SecurityException("Invalid envelope") }
            }
            val rows=db.readJson("queue",legacy,0,100){ _,bytes -> bytes }.getJSONArray("rows")
            assertTrue(rows.getJSONObject(0).getBoolean("check"))
            assertArrayEquals(pending,legacy.readFully())
            assertEquals(0L,android.database.DatabaseUtils.longForQuery(db.readableDatabase,
                "SELECT count(*) FROM documents",null))
        }
        WorkspaceDb(app,path){ Long.MAX_VALUE }.use { db ->
            assertArrayEquals(pending,db.read("queue",legacy){ it })
            assertFalse(legacy.baseFile.exists())
        }
        WorkspaceDb(app,path){ 0L }.use { db ->
            assertArrayEquals(pending,db.read("queue",legacy){ it })
        }
    }

    @Test fun staleLegacyCannotReplaceAnUnreadableOrNewerDatabaseRecord(){
        val path=File(app.noBackupFilesDir,"precedence.sqlite")
        val legacy=AtomicFile(File(app.noBackupFilesDir,"old-generation"))
        legacy.baseFile.writeBytes(byteArrayOf(1))
        WorkspaceDb(app,path){ 0L }.use { db ->
            db.write("edits",legacy,byteArrayOf(2))
            assertThrows(SecurityException::class.java) {
                db.read("edits",legacy){ if(it.first().toInt()==2)throw SecurityException() else it }
            }
            assertArrayEquals(byteArrayOf(2),db.read("edits",legacy){ it })
            assertArrayEquals(byteArrayOf(1),legacy.readFully())
        }
    }

    @Test fun failedRetirementKeepsBothDatabaseAndLegacyCopies() {
        val path=File(app.noBackupFilesDir,"retirement-failure.sqlite")
        val legacy=AtomicFile(File(app.noBackupFilesDir,"retirement-old"))
        val old="old saved draft".toByteArray()
        val current="current saved draft".toByteArray()
        legacy.baseFile.writeBytes(old)
        WorkspaceDb(app,path).use { db ->
            db.write("edits",legacy,current)
            val token=LocalWork.digest("edits")
            db.writableDatabase.execSQL("""CREATE TRIGGER reject_retirement BEFORE INSERT ON documents
                WHEN NEW.token='$token' AND NEW.part=-1 BEGIN SELECT RAISE(ABORT,'full'); END""")
            assertThrows(android.database.sqlite.SQLiteException::class.java) { db.forget("edits",legacy) }
            assertArrayEquals(old,legacy.readFully())
            assertArrayEquals(current,db.read("edits",legacy){it})
        }
        WorkspaceDb(app,path).use { db ->
            assertArrayEquals(old,legacy.readFully())
            assertArrayEquals(current,db.read("edits",legacy){it})
        }
    }

    @Test fun retirementSurvivesAnUnremovedLegacyBackupAndRejectsAnOlderAbsentWriter() {
        val path=File(app.noBackupFilesDir,"retirement-restart.sqlite")
        val legacy=AtomicFile(File(app.noBackupFilesDir,"retirement-source"))
        val owner="00000000-0000-4000-8000-000000000001:00000000-0000-4000-8000-000000000002"
        val key="editor:$owner:menu:module:leads"
        val codec:(String,ByteArray)->ByteArray={ _,bytes -> bytes }
        var deletedStamp=""
        WorkspaceDb(app,path).use { db ->
            assertEquals("",db.editorSnapshot(key,legacy,codec).stamp)
            db.forget(key,legacy)
            deletedStamp=db.editorSnapshot(key,legacy,codec).stamp
            assertTrue(deletedStamp.isNotEmpty())
            assertFalse(db.editorTransaction(mapOf(key to ""),mapOf(key to JSONObject().put("stale",true)),
                {legacy},{true},codec))
            assertEquals(deletedStamp,db.editorSnapshot(key,legacy,codec).stamp)
        }
        // A killed process or unsuccessful filesystem cleanup can leave an
        // old base or backup. Neither may become current after the delete.
        legacy.baseFile.writeText("{\"retired\":true}")
        File(legacy.baseFile.path+".bak").writeText("{\"retiredBackup\":true}")
        WorkspaceDb(app,path).use { db ->
            val forbidden:(String,ByteArray)->ByteArray={ _,_ -> error("Retired data was decrypted") }
            assertNull(db.read(key,legacy){error("Retired data was decrypted")})
            assertEquals(0,db.readJson(key,legacy,0,10,forbidden).length())
            assertEquals(0,db.header(key,legacy,true,forbidden).length())
            assertEquals(0,db.moduleSnapshot(key,legacy,forbidden).value.length())
            assertEquals(deletedStamp,db.editorSnapshot(key,legacy,forbidden).stamp)
            assertTrue(db.editorTransaction(mapOf(key to deletedStamp),mapOf(key to JSONObject().put("new",true)),
                {legacy},{true},codec))
            assertTrue(db.readJson(key,legacy,0,10,codec).getBoolean("new"))
            db.forget(key,legacy)
            db.forget(key,legacy)
            assertNull(db.read(key,legacy){it})
            assertFalse(legacy.baseFile.exists())
            assertFalse(File(legacy.baseFile.path+".bak").exists())
        }
    }

    @Test fun emptyCiphertextAndMalformedDeletionMarkersNeverFallBackToLegacy() {
        val path=File(app.noBackupFilesDir,"retirement-invalid.sqlite")
        val legacy=AtomicFile(File(app.noBackupFilesDir,"retirement-corrupt"))
        val key="editor:a:module:leads"
        legacy.baseFile.writeText("{\"old\":true}")
        WorkspaceDb(app,path).use { db ->
            val sql=db.writableDatabase
            val token=LocalWork.digest(key)
            fun row(part:Int,bytes:ByteArray) {
                sql.compileStatement("INSERT INTO documents VALUES (0,?,?,?)").use {
                    it.bindString(1,token);it.bindLong(2,part.toLong());it.bindBlob(3,bytes);it.execute()
                }
            }
            for(parts in listOf(listOf(0 to byteArrayOf()),listOf(-1 to byteArrayOf(1)),
                listOf(-1 to byteArrayOf(),0 to byteArrayOf(1)))) {
                sql.delete("documents",null,null)
                for((part,bytes) in parts)row(part,bytes)
                assertThrows(IllegalStateException::class.java) { db.read(key,legacy){it} }
                assertThrows(IllegalStateException::class.java) { db.editorSnapshot(key,legacy){_,bytes->bytes} }
                assertEquals("{\"old\":true}",legacy.baseFile.readText())
            }
            sql.delete("documents",null,null)
            legacy.baseFile.writeBytes(byteArrayOf())
            assertThrows(IllegalStateException::class.java) { db.editorSnapshot(key,legacy){_,bytes->bytes} }
        }
    }

    @Test fun acceptedReplyRetiresOnlyTheSentRowAndSurvivesRestart() {
        val path=File(app.noBackupFilesDir,"reply.sqlite")
        val old=AtomicFile(File(app.noBackupFilesDir,"old-queue"))
        val sent=JSONObject().put("id","a1").put("scope","tenant-a").put("line","line-a")
            .put("to","919999999999").put("body","Synthetic text").put("check",true)
        fun changed(key:String,value:String)=JSONObject(sent.toString()).put(key,value)
        val waiting=changed("id","a2").put("check",false)
        val rows=JSONArray().put(sent).put(waiting)
        val codec:(String,ByteArray)->ByteArray={ _,bytes -> bytes }
        fun pending(db:WorkspaceDb)=db.readJson("queue",old,0,Int.MAX_VALUE,codec).getJSONArray("rows")
        WorkspaceDb(app,path).use { db ->
            db.saveJson("queue",old,JSONObject().put("rows",rows),codec)
            assertFalse(db.acceptedReply(sent,codec))
            assertThrows(IllegalArgumentException::class.java) {
                db.acknowledgeReply(rows,0,changed("replyToId","other"),codec)
            }
            // Abort the receipt insertion after the queue has been rewritten.
            val token=LocalWork.digest(PhoneOutbox.receiptKey(sent))
            db.writableDatabase.execSQL("""CREATE TRIGGER reject_receipt BEFORE INSERT ON documents
                WHEN NEW.token='$token' BEGIN SELECT RAISE(ABORT,'full'); END""")
            assertThrows(android.database.sqlite.SQLiteException::class.java) {
                db.acknowledgeReply(rows,0,sent,codec)
            }
            assertFalse(db.acceptedReply(sent,codec))
            assertEquals(2,pending(db).length())
            assertTrue(pending(db).getJSONObject(0).getBoolean("check"))
            db.writableDatabase.execSQL("DROP TRIGGER reject_receipt")
            db.acknowledgeReply(rows,0,sent,codec)
            db.clear(false)
        }
        WorkspaceDb(app,path).use { db ->
            assertEquals(1,pending(db).length())
            assertEquals("a2",pending(db).getJSONObject(0).getString("id"))
            assertTrue(db.acceptedReply(sent,codec))
            assertTrue(db.acceptedReply(changed("id","A1"),codec))
            assertFalse(db.acceptedReply(waiting,codec))
            assertFalse(db.acceptedReply(changed("scope","tenant-b"),codec))
            for(field in listOf("body","line","to","replyToId")) {
                assertThrows(IllegalArgumentException::class.java) {
                    db.acceptedReply(changed(field,"changed"),codec)
                }
            }
            assertThrows(SecurityException::class.java) {
                db.acceptedReply(sent) { _,_ -> throw SecurityException("Authentication failed") }
            }
        }
    }
}
