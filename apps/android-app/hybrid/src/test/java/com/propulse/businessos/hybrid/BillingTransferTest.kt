package com.propulse.businessos.hybrid

import org.junit.Assert.*
import org.junit.Test

class BillingTransferTest {
    @Test fun interruptedDownloadRecoversOnlyMatchingBytes() {
        val bytes=ByteArray(6000) { (it%251).toByte() }
        val hash=LocalWork.digest(bytes)
        var saved:ByteArray?=null
        fun read(body:ByteArray,status:Int,range:String?,tag:String=hash,active:Boolean=true)=
            BillingTransfer.read(body.inputStream(),status,range,tag,bytes.size,-1L,saved,{active}){ saved=it }
        assertTrue(runCatching { read(bytes.copyOf(1500),200,null) }.exceptionOrNull() is java.io.IOException)
        assertEquals(hash,BillingTransfer.prior(saved))
        val rest=bytes.copyOfRange(1500,bytes.size)
        val range="bytes 1500-5999/6000"
        assertTrue(runCatching { read(rest,206,"bytes 1499-5999/6000") }.isFailure)
        assertTrue(runCatching { read(rest,206,range,"f".repeat(64)) }.isFailure)
        assertTrue(runCatching { read(rest,206,range,active=false) }.isFailure)
        assertTrue(runCatching { read(ByteArray(rest.size),206,range) }.isFailure)
        assertArrayEquals(bytes,read(rest,206,range))
        assertArrayEquals(bytes,read(bytes,200,null))
        assertTrue(runCatching { read(bytes+byteArrayOf(1),200,null) }.isFailure)
    }
}
