package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import android.webkit.CookieManager
import android.webkit.WebResourceResponse
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

/** Keep only same-origin project pictures and validated PDF copies.
 * The file key includes the live user, company and menu permission generation.
 * A sign-out locks these files; current grants and record membership are
 * required to reopen retained bytes after the owner signs in again. */
internal object SavedMedia {
    private const val MAX = 8 * 1024 * 1024
    private val workers = Executors.newSingleThreadExecutor()
    private val pending = ConcurrentHashMap.newKeySet<String>()
    private val images = setOf("image/jpeg", "image/png", "image/webp")
    private val headers = mapOf("Cache-Control" to "private, no-store", "X-Content-Type-Options" to "nosniff")

    fun key(c:Context,u:Uri):String? {
        if (u.scheme!="https" || u.encodedAuthority!=Uri.parse(c.getString(R.string.business_os_origin)).encodedAuthority)
            return null
        val path=u.encodedPath?:return null
        if (!OfflineRoutes.cacheMedia(path,u.encodedQuery))return null
        val scope=ChatFiles.scope(c)
        if(scope.length!=73)return null
        val menu=c.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).getString("menu","")
        val version=u.getQueryParameter("version")?.let { ":v$it" }.orEmpty()
        return "media:$scope:$menu:$path$version"
    }
    fun remember(c:Context,u:Uri,k:String,mime:String,bytes:ByteArray){
        if(k!=key(c,u) || bytes.size !in 1..MAX)return
        if(mime=="application/pdf"){
            if(!bytes.take(5).toByteArray().contentEquals("%PDF-".toByteArray()))return
        }else if(mime !in images)return
        val packed=(mime+"\n").toByteArray()+bytes
        LocalWork.io.execute {
            if(k==key(c,u))runCatching {
                LocalWork.saveBytes(c,k,packed)
                LocalWork.trimMedia(c)
            }
        }
    }
    fun offline(c:Context,u:Uri):WebResourceResponse?{
        val k=key(c,u)?:return null
        if(!SavedMediaAccess.allowed(c,u))return null
        val raw=LocalWork.bytes(c,k)?:return null
        val offset=raw.indexOf(10.toByte())
        if(offset !in 1..48 || k!=key(c,u) || !SavedMediaAccess.allowed(c,u))return null
        val mime=String(raw,0,offset,Charsets.UTF_8)
        if(mime !in images && mime!="application/pdf")return null
        val options=if(mime=="application/pdf")headers+("Content-Disposition" to "attachment") else headers
        return WebResourceResponse(mime,null,200,"OK",options,raw.inputStream(offset+1,raw.size-offset-1))
    }
    fun photo(c:Context,u:Uri,agent:String){
        if(!u.encodedPath.orEmpty().contains("/site/media/"))return
        prefetch(c,u,agent,ChatFiles.scope(c))
    }
    fun prefetch(c:Context,u:Uri,agent:String,scope:String){
        val k=key(c,u)?:return
        if(scope!=ChatFiles.scope(c))return
        if(LocalWork.exists(c,k) && !LocalWork.olderThan(c,k,1800000L))return
        if(!pending.add(k))return
        workers.execute {
            var request:HttpURLConnection?=null
            try{
                if(k!=key(c,u)||!SavedWebsite.connected(c))return@execute
                val cookie=CookieManager.getInstance().getCookie(u.toString())?:return@execute
                val http=URL(u.toString()).openConnection() as HttpURLConnection
                request=http
                http.instanceFollowRedirects=false
                http.connectTimeout=8000
                http.readTimeout=15000
                http.useCaches=false
                http.setRequestProperty("User-Agent",agent)
                http.setRequestProperty("Cookie",cookie)
                if(http.responseCode!=200){
                    if(http.responseCode in listOf(401,403,404,410))LocalWork.forget(c,k)
                    return@execute
                }
                val mime=http.contentType.orEmpty().substringBefore(';').trim()
                if(http.contentLengthLong>MAX)return@execute
                if(u.encodedPath.orEmpty().endsWith("/pdf")){
                    if(mime!="application/pdf")return@execute
                }else if(mime !in images)return@execute
                val out=ByteArrayOutputStream()
                http.inputStream.use { input->
                    val chunk=ByteArray(16384)
                    while(true){
                        val size=input.read(chunk)
                        if(size<0)break
                        if(out.size()+size>MAX)return@execute
                        out.write(chunk,0,size)
                    }
                }
                remember(c,u,k,mime,out.toByteArray())
            }catch(_:Exception){}finally{ request?.disconnect();pending.remove(k) }
        }
    }
}
