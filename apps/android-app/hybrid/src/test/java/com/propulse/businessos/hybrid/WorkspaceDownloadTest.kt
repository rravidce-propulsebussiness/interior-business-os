package com.propulse.businessos.hybrid

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import org.junit.Assert.*
import org.junit.Test

class WorkspaceDownloadTest {
    private val body="%PDF-1.7\nSynthetic document\n%%EOF\r\n".toByteArray()

    @Test fun verifiesWholeOrFragmentedPdfBeforeReturningCacheBytes() {
        for(size in listOf(-1L,body.size.toLong())){
            val out=ByteArrayOutputStream()
            val input=object:ByteArrayInputStream(body) {
                override fun read(b:ByteArray,off:Int,len:Int)=super.read(b,off,minOf(len,2))
            }
            assertArrayEquals(body,WorkspaceDownload.transfer(input,out,size,true,true){true})
            assertArrayEquals(body,out.toByteArray())
        }
        val prefix="application/pdf\n".toByteArray()
        assertTrue(WorkspaceDownload.pdfComplete(prefix+body,prefix.size))
        assertFalse(WorkspaceDownload.pdfComplete(prefix+body))
    }

    @Test fun invalidFilesNeverProduceReplacementCacheBytes() {
        for(bytes in listOf(byteArrayOf(),body.copyOf(20),"html%%EOF".toByteArray(),body+1.toByte())){
            assertThrows(IllegalStateException::class.java){
                WorkspaceDownload.transfer(bytes.inputStream(),null,-1L,true,true){true}
            }
        }
        for(length in listOf(body.size-1L,body.size+1L)){
            assertThrows(IllegalStateException::class.java){
                WorkspaceDownload.transfer(body.inputStream(),null,length,true,true){true}
            }
        }
    }

    @Test fun identityChangeStopsAnActiveWriteAndBlocksCacheAdmission(){
        var checks=0
        val out=ByteArrayOutputStream()
        assertThrows(IllegalStateException::class.java){
            WorkspaceDownload.transfer(ByteArray(512*1024).inputStream(),out,-1L,false,true){ ++checks==1 }
        }
        assertEquals(256*1024,out.size())
        val owner=WorkspaceDownload("https://example.invalid","session","owner","menu")
        assertNotEquals(owner,owner.copy(owner="other"))
        assertNotEquals(owner,owner.copy(menu="new"))
        assertNotEquals(owner,owner.copy(session="new"))
    }

    @Test fun oversizedDownloadsStreamOnlyToExplicitDestinations(){
        val size=WorkspaceDownload.CACHE_LIMIT+1
        val input=ByteArray(size)
        var written=0
        val output=object:java.io.OutputStream(){
            override fun write(b:Int){ written++ }
            override fun write(b:ByteArray,off:Int,len:Int){ written+=len }
        }
        assertNull(WorkspaceDownload.transfer(input.inputStream(),output,-1L,false,true){true})
        assertEquals(size,written)
        assertThrows(IllegalStateException::class.java){
            WorkspaceDownload.transfer(input.inputStream(),null,-1L,false,true){true}
        }
    }
}
