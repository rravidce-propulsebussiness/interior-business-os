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
import java.util.UUID

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class LocalWorkFileRecoveryTest {
    private fun file()=AtomicFile(File(RuntimeEnvironment.getApplication().noBackupFilesDir,UUID.randomUUID().toString()))

    @Test fun committedBackupIsRecoveredWhileUncommittedNewFileIsNeverAdopted() {
        val file=file()
        val backup=File(file.baseFile.path+".bak")
        val writing=File(file.baseFile.path+".new")
        writing.writeBytes(byteArrayOf(9,9))
        assertFalse(LocalWork.hasFile(file))
        assertNull(LocalWork.readFile(file) { error("Uncommitted bytes must not be opened") })
        backup.writeBytes(byteArrayOf(1,2,3))
        assertTrue(LocalWork.hasFile(file))
        assertArrayEquals(byteArrayOf(1,2,3),LocalWork.readFile(file) { it })
        assertTrue(file.baseFile.exists())
        assertArrayEquals(byteArrayOf(1,2,3),LocalWork.readFile(file) { it })
    }

    @Test fun failedAuthenticationPreservesBackupBytesForRecovery() {
        val file=file()
        val backup=File(file.baseFile.path+".bak")
        val old=byteArrayOf(3,2,1)
        file.baseFile.writeBytes(byteArrayOf(8))
        backup.writeBytes(old)
        assertThrows(IllegalStateException::class.java) {
            LocalWork.readFile(file) { error("Authentication rejected") }
        }
        assertTrue(LocalWork.hasFile(file))
        assertArrayEquals(old,LocalWork.readFile(file) { it })
    }
}
