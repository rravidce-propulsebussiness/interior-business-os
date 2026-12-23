package com.propulse.businessos.hybrid

import android.content.Context
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.io.OutputStream

/** Keep the picker bound to the identity that requested the download.
 * Only digests and opaque IDs are held while the external picker is open. */
internal data class WorkspaceDownload(val url:String,val session:String,val owner:String,val menu:String) {
    fun current(c:Context)=this==capture(c,url)
    companion object {
        const val CACHE_LIMIT=8*1024*1024
        fun capture(c:Context,url:String)=WorkspaceDownload(url,LocalWork.session(c),ChatFiles.scope(c),
            c.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).getString("menu",null).orEmpty())

        // Reject incomplete chunked responses too. This is a structural check,
        // not a substitute for the server's authorization or the encrypted tag.
        fun pdfComplete(bytes:ByteArray,start:Int=0):Boolean {
            if(start<0 || start>bytes.size-10 || String(bytes,start,5,Charsets.US_ASCII)!="%PDF-")return false
            val tail=maxOf(start,bytes.size-1024)
            return String(bytes,tail,bytes.size-tail,Charsets.ISO_8859_1).trimEnd().endsWith("%%EOF")
        }

        // Large user-initiated files can stream to the picker without retaining
        // a second in-memory copy. Only complete bounded bodies enter the cache.
        fun transfer(input:InputStream,output:OutputStream?,expected:Long,pdf:Boolean,cache:Boolean,
                     current:()->Boolean):ByteArray? {
            require(expected>=-1 && (output!=null || expected<=CACHE_LIMIT))
            var buffer=if(cache && expected<=CACHE_LIMIT)ByteArrayOutputStream() else null
            val chunk=ByteArray(65536)
            var total=0L
            val header=ByteArray(5)
            val tail=ByteArray(1024)
            var used=0
            var nextCheck=0L
            while(true) {
                val count=input.read(chunk)
                if(count<0)break
                if(count==0)continue
                if(total>=nextCheck){
                    check(current())
                    nextCheck=total+256*1024
                }
                if(pdf){
                    if(total<5)chunk.copyInto(header,total.toInt(),0,minOf(count,5-total.toInt()))
                    val incoming=minOf(count,tail.size)
                    val keep=minOf(used,tail.size-incoming)
                    if(keep>0)tail.copyInto(tail,0,used-keep,used)
                    chunk.copyInto(tail,keep,count-incoming,count)
                    used=keep+incoming
                }
                total+=count
                check(expected<0 || total<=expected)
                if(total>CACHE_LIMIT){
                    check(output!=null)
                    buffer=null
                }
                buffer?.write(chunk,0,count)
                output?.write(chunk,0,count)
            }
            check(total>0 && (expected<0 || total==expected) && current())
            if(pdf)check(total>=10 && pdfComplete(header+tail.copyOf(used)))
            return buffer?.toByteArray()
        }
    }
}
