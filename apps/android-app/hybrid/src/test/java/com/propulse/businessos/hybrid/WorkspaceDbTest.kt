package com.propulse.businessos.hybrid

import android.app.Application
import android.util.AtomicFile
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
}
