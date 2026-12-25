package com.propulse.businessos.hybrid

import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class ChatPreviewsTest {
    @get:Rule val folder = TemporaryFolder()
    private val files = ChatPreviews()
    private val bytes = byteArrayOf(7, 8, 9)
    private fun reserve() = files.reserve(folder.root, "Floor plan", "pdf")

    @Test fun activityRecreationPreservesLiveViewerButColdStartClearsAbandonedCopies() {
        val pending = folder.newFile("queued-part").apply { writeBytes(bytes) }
        val update = folder.newFolder("updates").resolve("update.apk").apply { writeBytes(bytes) }
        val preview = reserve()
        files.prepare(preview, bytes, { true }) { assertArrayEquals(bytes, it.readBytes()) }
        files.sweep(folder.root)
        assertTrue(preview.exists())
        ChatPreviews().sweep(folder.root)
        assertFalse(preview.exists())
        assertArrayEquals(bytes, pending.readBytes())
        assertArrayEquals(bytes, update.readBytes())
    }

    @Test fun revokedScopeInvalidatesEvenLiveViewers() {
        val preview = reserve()
        files.prepare(preview, bytes, { true }) { it.length() }
        files.revoke()
        val newViewer = reserve()
        files.sweep(folder.root)
        assertTrue(newViewer.exists())
        assertFalse(preview.exists())
        files.release(preview)
        assertFalse(preview.exists())
    }

    @Test fun failedProviderAndRevokedAccessDuringWriteLeaveNoPlaintext() {
        val failed = reserve()
        val failure = runCatching {
            files.prepare(failed, bytes, { true }) { error("No provider") }
        }.exceptionOrNull()
        assertTrue(failure is IllegalStateException)
        assertFalse(failed.exists())
        val changed = reserve()
        var checks = 0
        val denied = runCatching {
            files.prepare(changed, bytes, { ++checks == 1 }) { error("Cannot share") }
        }.exceptionOrNull()
        assertTrue(denied is IllegalArgumentException)
        assertEquals(2, checks)
        assertFalse(changed.exists())
    }
}
