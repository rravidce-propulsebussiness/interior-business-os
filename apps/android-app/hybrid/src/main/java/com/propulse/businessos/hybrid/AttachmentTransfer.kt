package com.propulse.businessos.hybrid

import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.io.IOException
import java.io.InputStream

/** The encrypted partial format remains the original ASCII checksum and prefix.
 * A restarted process can resume even if the previous stream never threw. */
internal object AttachmentTransfer {
    private const val MIB=1024*1024
    const val LIMIT=16*MIB
    private val digest=Regex("[0-9a-f]{64}")

    private class Buffer(capacity:Int):ByteArrayOutputStream(capacity) {
        fun snapshot(hash:String):ByteArray {
            val result=ByteArray(count+64)
            hash.toByteArray(Charsets.US_ASCII).copyInto(result)
            buf.copyInto(result,64,0,count)
            return result
        }
        fun completed():ByteArray=if(count==buf.size)buf else toByteArray()
    }

    fun validator(saved:ByteArray?):String? {
        if(saved==null || saved.size !in 65 until LIMIT+64)return null
        return String(saved,0,64,Charsets.US_ASCII).takeIf { digest.matches(it) }
    }

    fun receive(input:InputStream,status:Int,length:Long,range:String?,hash:String?,saved:ByteArray?,
                current:()->Boolean,save:(ByteArray)->Unit,discard:()->Unit):ByteArray {
        require(hash!=null && digest.matches(hash)) { "Missing attachment checksum" }
        val append=status==206
        val start=if(append)requireNotNull(saved).size-64 else 0
        if(append) {
            require(validator(saved)==hash && length in 1L..(LIMIT.toLong()-start))
            val total=start+length
            require(range=="bytes $start-${total-1}/$total")
        } else require(status==200 && range==null && (length==-1L || length in 1L..LIMIT.toLong()))
        require(current())
        val total=if(length<0) LIMIT else (start+length).toInt()
        val out=Buffer(if(length<0)32768 else total)
        if(append)out.write(requireNotNull(saved),64,start)
        var checkpoint=start
        fun persist() {
            if(out.size()<=checkpoint || out.size()>=total || !current())return
            val partial=out.snapshot(hash)
            if(!current())return
            save(partial)
            checkpoint=out.size()
        }
        val thresholds=intArrayOf(MIB,4*MIB,8*MIB,12*MIB)
        var next=thresholds.indexOfFirst { it>start }
        var checked=start
        try {
            val buffer=ByteArray(32768)
            while(true) {
                val count=input.read(buffer)
                if(count<0)break
                require(count>0 && count<=total-out.size())
                out.write(buffer,0,count)
                if(out.size()-checked>=256*1024) {
                    require(current())
                    checked=out.size()
                }
                if(next in thresholds.indices && out.size()>=thresholds[next]) {
                    persist()
                    next++
                }
            }
            if(length>=0 && out.size()!=total)throw EOFException()
        } catch(error:IOException) {
            if(out.size()>checkpoint)persist()
            throw error
        }
        val bytes=out.completed()
        require(bytes.isNotEmpty() && current())
        if(LocalWork.digest(bytes)!=hash) {
            if(current())discard()
            error("Attachment verification failed")
        }
        require(current())
        return bytes
    }
}
