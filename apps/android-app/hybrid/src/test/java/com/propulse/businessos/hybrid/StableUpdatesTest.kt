package com.propulse.businessos.hybrid

import java.io.ByteArrayOutputStream
import java.net.URL
import org.json.JSONObject
import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = android.app.Application::class)
class StableUpdatesTest {
    @Test fun progressCountsOnlyBytesWritten() {
        val progress = mutableListOf<Int>()
        val bytes = ByteArray(131072)
        val output = ByteArrayOutputStream()
        StableRelease.copy(bytes.inputStream(), output, bytes.size.toLong()) {
            assertEquals(output.size() * 100 / bytes.size, it)
            progress.add(it)
        }
        assertEquals(listOf(50, 100), progress)
    }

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

    @Test fun originalIsIndependentAndChecksAllReleaseMetadata() {
        val signer="9aa8ab6fdc7356423e18dab3e74e5cdef2bb83d9033a18536797810173745f9d"
        fun row(code:Int)=JSONObject().put("tag_name","business-os-native-$code")
            .put("draft",false).put("prerelease",false)
            .put("assets",JSONArray().put(JSONObject().put("state","uploaded")
                .put("name","Business-OS-Native-1.0.$code-Update.apk")
                .put("browser_download_url","https://untrusted.example/bad")
                .put("digest","sha256:"+"b".repeat(64)).put("size",50000000)))
        val list=JSONArray().put(row(36).put("draft",true)).put(row(37).put("prerelease",true))
            .put(row(35)).put(row(34)).put(row(39).put("tag_name","business-os-android-39"))
        val r=checkNotNull(StableRelease.originalRelease(list))
        assertEquals(35L,r.code)
        assertEquals("https://github.com/rravidce-propulsebussiness/interior-business-os/releases/download/business-os-native-35/Business-OS-Native-1.0.35-Update.apk",r.asset)
        assertTrue(r.accepts("com.propulse.businessos",signer,false,35,"1.0.35",34))
        assertFalse(r.accepts("com.propulse.businessos",cert,false,35,"1.0.35",34))
        assertFalse(r.accepts(id,signer,false,35,"1.0.35",34))
        assertFalse(r.accepts("com.propulse.businessos",signer,false,35,"1.0.35",35))
        assertFalse(r.accepts("com.propulse.businessos",signer,true,35,"1.0.35",34))
        val bad=row(36)
        bad.getJSONArray("assets").getJSONObject(0).put("digest","bad")
        assertTrue(runCatching { StableRelease.originalRelease(list.put(bad)) }.isFailure)
    }

    @Test fun deploymentMarkerMustBelongToDocument(){
        assertEquals("business-os-123",OfflineRoutes.deployment("""<html lang="en" data-dpl-id="business-os-123">"""))
        assertNull(OfflineRoutes.deployment("""<html><div data-dpl-id="business-os-123">"""))
        assertNull(OfflineRoutes.deployment("""<html data-dpl-id="https://example.org/">"""))
    }

    @Test fun interruptedDownloadResumesAndChecksTheEntireFile(){
        val part=java.io.File.createTempFile("update-test",".part")
        try {
            val release=StableRelease(38,6,StableRelease.copy("abcdef".byteInputStream(),null,6))
            val progress=mutableListOf<Int>()
            val error=runCatching {
                release.receive(part,0,200,null,-1,"abc".byteInputStream()){ progress.add(it) }
            }.exceptionOrNull()
            assertTrue(error is java.io.EOFException)
            assertEquals("abc",part.readText())
            release.receive(part,3,206,"bytes 3-5/6",3,"def".byteInputStream()){ progress.add(it) }
            assertEquals(listOf(50,100),progress)
            release.verifyBytes(part)
            part.writeText("xbcdef")
            assertTrue(runCatching { release.verifyBytes(part) }.isFailure)
        } finally { part.delete() }
    }

    @Test fun malformedRangesCannotAppendAndFullResponsesRestart(){
        val part=java.io.File.createTempFile("update-test",".part")
        try {
            val release=StableRelease(39,6,StableRelease.copy("abcdef".byteInputStream(),null,6),true)
            part.writeText("xyz")
            for(range in listOf(null,"bytes 0-2/6","bytes 3-5/7","bytes 3-4/6")){
                assertTrue(runCatching {
                    release.receive(part,3,206,range,3,"def".byteInputStream()){}
                }.isFailure)
                assertEquals("xyz",part.readText())
            }
            assertTrue(runCatching {
                release.receive(part,3,206,"bytes 3-5/6",-1,"defg".byteInputStream()){}
            }.isFailure)
            assertEquals("xyz",part.readText())
            release.receive(part,3,200,null,6,"abcdef".byteInputStream()){}
            release.verifyBytes(part)
        } finally { part.delete() }
    }
}
