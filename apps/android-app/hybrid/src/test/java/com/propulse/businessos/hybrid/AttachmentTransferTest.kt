package com.propulse.businessos.hybrid

import java.io.ByteArrayInputStream
import java.io.EOFException
import org.junit.Assert.*
import org.junit.Test

class AttachmentTransferTest {
    private val original="Synthetic drawing".toByteArray()
    private val hash=LocalWork.digest(original)
    private var checkpoint:ByteArray?=null
    private var discarded=false
    private fun receive(data:ByteArray=original, status:Int=200,length:Long=data.size.toLong(),
                        header:String?=null,checksum:String?=hash,saved:ByteArray?=null,allowed:()->Boolean={true})=
        AttachmentTransfer.receive(data.inputStream(),status,length,header,checksum,saved,allowed,
            { checkpoint=it },{discarded=true})

    @Test fun interruptedPrefixCanResumeOnlyAgainstTheSameObject() {
        assertThrows(EOFException::class.java) {
            receive(original.copyOf(4),length=original.size.toLong())
        }
        val prefix=requireNotNull(checkpoint)
        assertEquals(hash,AttachmentTransfer.validator(prefix))
        assertEquals(68,prefix.size)
        val range="bytes 4-${original.lastIndex}/${original.size}"
        val tail=original.copyOfRange(4,original.size)
        assertArrayEquals(original,receive(tail,206,header=range,saved=prefix))
        assertThrows(IllegalArgumentException::class.java) {
            receive(tail,206,header=range,checksum="a".repeat(64),saved=prefix)
        }
        assertThrows(IllegalArgumentException::class.java) {
            receive(tail,206,header="bytes 3-4/5",saved=prefix)
        }
        val updated="replacement".toByteArray()
        assertArrayEquals(updated,receive(updated,checksum=LocalWork.digest(updated),saved=prefix))
        prefix[64]=0
        assertThrows(IllegalStateException::class.java) { receive(tail,206,header=range,saved=prefix) }
        assertTrue(discarded)
    }

    @Test fun checkpointSurvivesAbruptStopWithoutAnIoException() {
        val data=ByteArray(2*1024*1024) { (it%251).toByte() }
        val digest=LocalWork.digest(data)
        val input=object:ByteArrayInputStream(data) {
            override fun read(buffer:ByteArray,offset:Int,length:Int):Int {
                if(pos>=1024*1024)error("process stopped")
                return super.read(buffer,offset,length)
            }
        }
        assertThrows(IllegalStateException::class.java) {
            AttachmentTransfer.receive(input,200,data.size.toLong(),null,digest,null,{true},{checkpoint=it},{fail()})
        }
        val saved=requireNotNull(checkpoint)
        val offset=saved.size-64
        assertEquals(1024*1024,offset)
        assertArrayEquals(data,receive(data.copyOfRange(offset,data.size),206,
            header="bytes $offset-${data.lastIndex}/${data.size}",checksum=digest,saved=saved))
    }

    @Test fun malformedAndRevokedDownloadsCannotBeInstalled() {
        for(value in listOf(null,"","123","x".repeat(64))) {
            assertThrows(IllegalArgumentException::class.java) { receive(checksum=value) }
        }
        assertThrows(IllegalArgumentException::class.java) { receive(length=AttachmentTransfer.LIMIT+1L) }
        assertThrows(IllegalArgumentException::class.java) { receive(length=1L) }
        assertThrows(IllegalArgumentException::class.java) { receive(header="bytes 0-1/2") }
        var calls=0
        assertThrows(IllegalArgumentException::class.java) { receive(allowed={++calls==1}) }
        assertNull(checkpoint)
    }
}
