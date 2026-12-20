package com.propulse.businessos.hybrid

import android.webkit.WebResourceResponse

/** Only non-scriptable media may be served inside chat. Documents still go
 * through the private file provider and are opened by their viewer. */
internal object PhoneImages {
    fun range(header:String,size:Int):IntRange? {
        val match=Regex("bytes=([0-9]*)-([0-9]*)").matchEntire(header)?:return null
        val (left,right)=match.destructured
        if(size<1)return null
        if(left.isEmpty()){
            val suffix=right.toIntOrNull()?.takeIf{it>0}?:return null
            return maxOf(0,size-suffix) until size
        }
        val start=left.toIntOrNull()?:return null
        val end=if(right.isEmpty())size-1 else right.toIntOrNull()?:return null
        if(start>=size || end<start)return null
        return start..minOf(size-1,end)
    }
    fun response(type:String,bytes:ByteArray,rangeHeader:String?=null):WebResourceResponse? {
        val mime=type.substringBefore(';').trim().lowercase()
        if(mime !in setOf("image/jpeg","image/png","image/webp","image/gif",
                "audio/mpeg","audio/mp4","audio/ogg","audio/aac","audio/amr","audio/webm",
                "video/mp4","video/3gpp","video/webm") ||
            bytes.isEmpty() || bytes.size>16*1024*1024)return null
        val headers=mapOf("Cache-Control" to "private, no-store",
            "X-Content-Type-Options" to "nosniff","Accept-Ranges" to "bytes",
            "Content-Security-Policy" to "default-src 'none'; sandbox")
        if(rangeHeader!=null){
            val r=range(rangeHeader,bytes.size)?:return WebResourceResponse(mime,null,416,
                "Range Not Satisfiable",headers+("Content-Range" to "bytes */${bytes.size}"),byteArrayOf().inputStream())
            val length=r.last-r.first+1
            return WebResourceResponse(mime,null,206,"Partial Content",headers+mapOf(
                "Content-Range" to "bytes ${r.first}-${r.last}/${bytes.size}","Content-Length" to length.toString()
            ),bytes.inputStream(r.first,length))
        }
        return WebResourceResponse(mime,null,200,"OK",headers+("Content-Length" to bytes.size.toString()),bytes.inputStream())
    }
}
