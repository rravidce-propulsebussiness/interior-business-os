package com.propulse.businessos.hybrid

import java.io.IOException
import java.io.InputStream

internal object BillingTransfer {
    private val digest=Regex("[a-f0-9]{64}")
    fun prior(bytes:ByteArray?):String? {
        if(bytes==null || bytes.size !in 65..(64+WorkspaceDownload.CACHE_LIMIT))return null
        return String(bytes,0,64,Charsets.US_ASCII).takeIf { digest.matches(it) }
    }
    fun read(input:InputStream,status:Int,range:String?,hash:String,total:Int,length:Long,
             prefix:ByteArray?,current:()->Boolean,save:(ByteArray)->Unit):ByteArray {
        require(digest.matches(hash) && total in 1..WorkspaceDownload.CACHE_LIMIT)
        val start=when(status) {
            200 -> { require(range==null); 0 }
            206 -> {
                require(prior(prefix)==hash)
                val offset=requireNotNull(prefix).size-64
                require(offset in 1 until total && range=="bytes $offset-${total-1}/$total")
                offset
            }
            else -> error("Unexpected download status")
        }
        require(length==-1L || length==(total-start).toLong())
        val body=ByteArray(total)
        if(start>0)requireNotNull(prefix).copyInto(body,0,64)
        var position=start
        var saved=start
        fun checkpoint() {
            if(position>saved && position<total && current()) {
                val packed=ByteArray(64+position)
                hash.toByteArray(Charsets.US_ASCII).copyInto(packed)
                body.copyInto(packed,64,0,position)
                if(!current())return
                save(packed)
                saved=position
            }
        }
        try {
            while(position<total) {
                check(current())
                val n=input.read(body,position,minOf(65536,total-position))
                if(n<0)throw IOException("Truncated document")
                position+=n
                if(position-saved>=2*1024*1024)checkpoint()
            }
            require(input.read()==-1)
        }catch(e:IOException){
            checkpoint()
            throw e
        }
        require(current() && LocalWork.digest(body)==hash)
        require(current())
        return body
    }
}
