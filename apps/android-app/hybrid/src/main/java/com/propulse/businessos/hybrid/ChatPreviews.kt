package com.propulse.businessos.hybrid

import java.io.File

/** Only FileProvider viewer copies live here. Never scan encrypted storage or the upload queue. */
internal class ChatPreviews {
    private val live = mutableSetOf<File>()

    // Process death loses the delayed deletion callback and the live set together.
    // Activity recreation in a running process must not disrupt an open viewer.
    @Synchronized fun revoke() = live.clear()

    @Synchronized fun sweep(cache: File) {
        File(cache, "chat-view").listFiles()?.forEach { file ->
            if (file.isFile && file !in live) file.delete()
        }
    }

    @Synchronized fun reserve(cache: File, base: String, extension: String): File {
        require(base.matches(Regex("[a-zA-Z0-9 _-]{1,55}")))
        require(extension.matches(Regex("[a-zA-Z0-9]{1,10}")))
        val dir = File(cache, "chat-view").apply { mkdirs() }
        return File.createTempFile("OS-$base-", ".$extension", dir).also { live.add(it) }
    }

    @Synchronized fun release(file: File) {
        live.remove(file)
        file.delete()
    }

    fun <T> prepare(file: File, bytes: ByteArray, allowed: () -> Boolean, share: (File) -> T): T {
        try {
            require(allowed())
            file.writeBytes(bytes)
            require(allowed())
            synchronized(this) { require(file in live && file.isFile) }
            return share(file)
        } catch (failure: Throwable) {
            release(file)
            throw failure
        }
    }
}
