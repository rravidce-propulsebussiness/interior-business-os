package com.propulse.businessos.hybrid

import android.webkit.WebResourceResponse

/** Inline phone media is limited to inert raster formats. Documents still use
 * the existing private file provider; HTML and SVG never enter the WebView. */
internal object PhoneImages {
    fun response(type:String,bytes:ByteArray):WebResourceResponse? {
        val mime=type.substringBefore(';').trim().lowercase()
        if(mime !in setOf("image/jpeg","image/png","image/webp","image/gif") ||
            bytes.isEmpty() || bytes.size>16*1024*1024)return null
        return WebResourceResponse(mime,null,200,"OK",mapOf(
            "Cache-Control" to "private, no-store",
            "X-Content-Type-Options" to "nosniff",
            "Content-Security-Policy" to "default-src 'none'; sandbox",
            "Content-Length" to bytes.size.toString()
        ),bytes.inputStream())
    }
}
