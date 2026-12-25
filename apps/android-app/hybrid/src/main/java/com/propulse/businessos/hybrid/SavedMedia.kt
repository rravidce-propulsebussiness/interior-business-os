package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import android.webkit.CookieManager
import android.webkit.WebResourceResponse
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

/** Keep only same-origin project pictures and validated PDF copies.
 * The file key includes the live user, company and menu permission generation.
 * A sign-out locks these files; current grants and record membership are
 * required to reopen retained bytes after the owner signs in again. */
internal object SavedMedia {
    private const val MAX = WorkspaceDownload.CACHE_LIMIT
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
    fun remember(c:Context,u:Uri,k:String,mime:String,bytes:ByteArray,
                 source:WorkspaceDownload=WorkspaceDownload.capture(c,u.toString()),
                 store:(String,ByteArray)->Unit={key,value->LocalWork.saveBytes(c,key,value);LocalWork.trimMedia(c)}){
        fun current()=source.url==u.toString() && source.current(c) && PhoneSync.enabled(c,source.owner) && k==key(c,u)
        if(!current() || bytes.size !in 1..MAX)return
        if(mime=="application/pdf"){
            if(!WorkspaceDownload.pdfComplete(bytes))return
        }else if(mime !in images)return
        val packed=(mime+"\n").toByteArray()+bytes
        LocalWork.io.execute {
            if(current())runCatching {
                store(k,packed)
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
        if(mime=="application/pdf" && !WorkspaceDownload.pdfComplete(raw,offset+1))return null
        val options=if(mime=="application/pdf")headers+("Content-Disposition" to "attachment") else headers
        return WebResourceResponse(mime,null,200,"OK",options,raw.inputStream(offset+1,raw.size-offset-1))
    }
    fun photo(c:Context,u:Uri,agent:String){
        if(!u.encodedPath.orEmpty().contains("/site/media/"))return
        prefetch(c,u,agent,ChatFiles.scope(c))
    }
    fun prefetch(c:Context,u:Uri,agent:String,scope:String){
        val k=key(c,u)?:return
        if(scope!=ChatFiles.scope(c) || !PhoneSync.enabled(c,scope))return
        if(LocalWork.exists(c,k) && !LocalWork.olderThan(c,k,1800000L))return
        if(!pending.add(k))return
        workers.execute {
            try{
                val source=WorkspaceDownload.capture(c,u.toString())
                val saved=download(c,u,k,agent,scope)?:return@execute
                remember(c,u,k,saved.first,saved.second,source)
            }catch(_:Exception){}finally{pending.remove(k)}
        }
    }

    // Consent is checked on the worker before opening a connection, again
    // before dispatch, and throughout the transfer. A queued task cannot send
    // cookies or retire a saved copy after Sync or the session has changed.
    internal fun download(c:Context,u:Uri,k:String,agent:String,scope:String,
                          online:()->Boolean={SavedWebsite.connected(c)},
                          open:(URL)->HttpURLConnection={it.openConnection() as HttpURLConnection}):Pair<String,ByteArray>? {
        fun permitted()=PhoneSync.enabled(c,scope) && scope==ChatFiles.scope(c) && k==key(c,u)
        if(!permitted() || !online())return null
        val cookie=CookieManager.getInstance().getCookie(u.toString())?:return null
        fun current()=permitted() && CookieManager.getInstance().getCookie(u.toString())==cookie
        val http=open(URL(u.toString()))
        try {
            if(!current())return null
            http.instanceFollowRedirects=false
            http.connectTimeout=8000
            http.readTimeout=15000
            http.useCaches=false
            http.setRequestProperty("User-Agent",agent)
            http.setRequestProperty("Accept-Encoding","identity")
            http.setRequestProperty("Cookie",cookie)
            if(!current())return null
            val status=http.responseCode
            if(!current())return null
            if(status!=200){
                if(status in listOf(401,403,404,410))LocalWork.forget(c,k)
                return null
            }
            val mime=http.contentType.orEmpty().substringBefore(';').trim()
            if(http.contentLengthLong>MAX)return null
            if(u.encodedPath.orEmpty().endsWith("/pdf")){
                if(mime!="application/pdf")return null
            }else if(mime !in images)return null
            val bytes=http.inputStream.use { input ->
                WorkspaceDownload.transfer(input,null,http.contentLengthLong,mime=="application/pdf",true,::current)
            }?:return null
            return mime to bytes
        }finally{http.disconnect()}
    }
}
