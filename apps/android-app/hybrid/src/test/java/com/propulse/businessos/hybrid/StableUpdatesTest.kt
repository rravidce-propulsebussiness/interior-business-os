package com.propulse.businessos.hybrid

import java.io.ByteArrayOutputStream
import java.net.URL
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = android.app.Application::class)
class StableUpdatesTest {
    private val id = "com.propulse.businessos.stable"
    private val cert = "78893c1ebaef7438800b9b685bdb7227ab079bab4c93561190afaf282fb88378"
    private fun manifest() = JSONObject()
        .put("versionCode", 32).put("versionName", "1.0.32").put("packageName", id)
        .put("bytes", 65536).put("sha256", "a".repeat(64)).put("certificateSha256", cert)

    @Test fun requiresSameStableIdentityAndHigherVersion() {
        val release = StableRelease.parse(manifest())
        assertTrue(release.accepts(id, cert, false, 32, "1.0.32", 31))
        assertFalse(release.accepts(id, cert, false, 32, "1.0.32", 32))
        assertFalse(release.accepts(id, cert, false, 32, "1.0.32", 33))
        assertFalse(release.accepts(id, cert, true, 32, "1.0.32", 31))
        assertFalse(release.accepts(id, null, false, 32, "1.0.32", 31))
        assertFalse(release.accepts(id, "a".repeat(64), false, 32, "1.0.32", 31))
        assertFalse(release.accepts("com.propulse.businessos", cert, false, 32, "1.0.32", 31))
        assertFalse(release.accepts(id, cert, false, 34, "1.0.32", 31))
        assertFalse(release.accepts(id, cert, false, 32, "1.0.32-test", 31))
    }

    @Test fun rejectsInvalidFeedAndNeverUsesRemoteUrls() {
        val release = StableRelease.parse(manifest().put("url", "https://example.org/other.apk"))
        assertEquals("https://github.com/rravidce-propulsebussiness/interior-business-os/releases/download/business-os-android-32/Business-OS-Stable-1.0.32.apk", release.asset)
        listOf("packageName" to "com.propulse.businessos", "certificateSha256" to "a".repeat(64),
            "versionCode" to 33, "versionName" to "../other", "bytes" to 0, "bytes" to 200000000,
            "sha256" to "abc").forEach { (key, bad) ->
            assertTrue(runCatching { StableRelease.parse(manifest().put(key, bad)) }.isFailure)
        }
        assertTrue(StableRelease.allowed(URL(release.asset)))
        assertTrue(StableRelease.allowed(URL("https://release-assets.githubusercontent.com/a")))
        listOf("http://github.com/a", "https://github.com.evil.invalid/a", "https://evil@github.com/a",
            "https://github.com:8443/a").forEach { assertFalse(StableRelease.allowed(URL(it))) }
    }

    @Test fun downloadIsBoundedAndHashed() {
        val output = ByteArrayOutputStream()
        val hash = StableRelease.copy("abc".byteInputStream(), output, 3)
        assertEquals("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", hash)
        assertEquals("abc", output.toString())
        assertEquals(hash, StableRelease.copy("abc".byteInputStream(), null, 3))
        assertTrue(runCatching { StableRelease.copy("abcd".byteInputStream(), output, 3) }.isFailure)
    }
}
