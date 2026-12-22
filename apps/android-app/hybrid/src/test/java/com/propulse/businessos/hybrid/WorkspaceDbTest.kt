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
}
