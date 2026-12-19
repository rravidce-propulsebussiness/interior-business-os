package com.propulse.businessos.hybrid

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.webkit.CookieManager
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors
import java.util.concurrent.ConcurrentHashMap

/** The renderer always uses the real HTTPS address. Store only authenticated
 * dashboard HTML and immutable Next assets, never redirects or mutation responses. */
internal object SavedWebsite {
    private val pages=Executors.newSingleThreadExecutor()
    private val assets=Executors.newFixedThreadPool(3)
    private val pending=ConcurrentHashMap.newKeySet<String>()
    private val last=ConcurrentHashMap<String,Long>()
    private val pagePath=Regex("/dashboard(?:/[A-Za-z0-9_-]+)*/?")
    private val staticPath=Regex("/_next/static/[a-zA-Z0-9_./%()@+~-]+[.](?:js|css|woff2?|svg|webp|png|jpg)")
    private val assetTags=Regex("""(?:src|href)="(/_next/static/[^"]+)"""")
    private val fontUrls=Regex("""url\(["']?([^"')]+\.woff2?)["']?\)""")
    private val keys=listOf("Content-Security-Policy","Referrer-Policy","Permissions-Policy","X-Content-Type-Options","Cross-Origin-Opener-Policy","Cross-Origin-Resource-Policy","X-Frame-Options")
    fun connected(c:Context):Boolean {
        val cm=c.getSystemService(ConnectivityManager::class.java)
        return cm.getNetworkCapabilities(cm.activeNetwork)?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)==true
    }
    private fun same(c:Context,u:Uri)=u.scheme=="https" && u.encodedAuthority==Uri.parse(c.getString(R.string.business_os_origin)).encodedAuthority
    private fun asset(c:Context,u:Uri)=same(c,u)&&staticPath.matches(u.encodedPath.orEmpty())&&!u.path.orEmpty().contains("..") && !u.path.orEmpty().contains('\\')
    private fun page(c:Context,u:Uri)=same(c,u)&&pagePath.matches(u.encodedPath.orEmpty())&&u.toString().length<=500&&
        u.queryParameterNames.all { it in listOf("tab","kind","page","view","status","section") && u.getQueryParameter(it).orEmpty().matches(Regex("[a-zA-Z0-9_-]{1,60}")) }
    private fun key(u:Uri)=u.encodedPath.orEmpty()+u.encodedQuery?.let{"?$it"}.orEmpty()
    private fun saved(scope:String,u:Uri)="website:$scope:"+key(u)
    private fun active(c:Context,scope:String)=scope.length==73&&ChatFiles.scope(c)==scope
    private data class Content(val body:ByteArray,val mime:String,val headers:Map<String,String>)
    private fun get(c:Context,u:Uri,html:Boolean,agent:String):Content {
        require(if(html)page(c,u) else asset(c,u))
        val con=URL(c.getString(R.string.business_os_origin)+key(u)).openConnection() as HttpURLConnection
        try{
            con.connectTimeout=8000;con.readTimeout=15000
            con.instanceFollowRedirects=false
            con.useCaches=false
            con.setRequestProperty("User-Agent",agent)
            if(html){
                con.setRequestProperty("Cookie",CookieManager.getInstance().getCookie(u.toString())?:error("Session unavailable"))
                con.setRequestProperty("Accept","text/html")
            }
            require(con.responseCode==200)
            val mime=con.contentType?.substringBefore(';')?.trim().orEmpty()
            require(if(html)mime=="text/html" else mime.isNotEmpty() && mime!="text/html")
            val bytes=con.inputStream.use { input->
                val out=java.io.ByteArrayOutputStream()
                val buffer=ByteArray(32768)
                while(true){
                    val n=input.read(buffer)
                    if(n<0)break
                    require(out.size()+n<=6*1024*1024)
                    out.write(buffer,0,n)
                }
                out.toByteArray()
            }
            require(bytes.isNotEmpty())
            val headers=keys.mapNotNull { name->con.getHeaderField(name)?.let { name to it } }.toMap()
            return Content(bytes,mime,headers)
        }finally{con.disconnect()}
    }
    private fun save(c:Context,k:String,content:Content){
        val info=JSONObject(content.headers).put("mime",content.mime).toString().toByteArray()
        require(info.size<65536)
        LocalWork.saveBytes(c,k,byteArrayOf((info.size shr 8).toByte(),info.size.toByte())+info+content.body)
    }
    private fun read(c:Context,k:String):WebResourceResponse? {
        val raw=LocalWork.bytes(c,k)?:return null
        val size=(raw[0].toInt() and 255)*256+(raw[1].toInt() and 255)
        val info=JSONObject(String(raw,2,size,Charsets.UTF_8))
        val headers=keys.filter {info.has(it)}.associateWith {info.getString(it)}+mapOf("Cache-Control" to "private, no-store")
        val mime=info.getString("mime")
        return WebResourceResponse(mime,if(mime.startsWith("text/")||mime.contains("javascript"))"UTF-8" else null,200,"OK",headers,ByteArrayInputStream(raw,2+size,raw.size-size-2))
    }
    fun cacheAsset(c:Context,u:Uri,agent:String){
        if(!asset(c,u))return
        val k="web-static:"+key(u)
        if(!pending.add(k))return
        assets.execute {
            try{
                if(LocalWork.exists(c,k)||!connected(c))return@execute
                val content=get(c,u,false,agent)
                save(c,k,content)
                if(content.mime=="text/css")fontUrls.findAll(String(content.body,Charsets.UTF_8)).forEach{
                    cacheAsset(c,Uri.parse(URL(URL(u.toString()),it.groupValues[1]).toString()),agent)
                }
            }catch(_:Exception){}finally{pending.remove(k)}
        }
    }
    private fun snapshot(c:Context,u:Uri,scope:String,agent:String){
        if(!page(c,u)||!active(c,scope)||!connected(c))return
        val k=saved(scope,u)
        val now=android.os.SystemClock.elapsedRealtime()
        if(LocalWork.exists(c,k)&&now-(last[k]?:-300000L)<120000L)return
        val result=get(c,u,true,agent)
        val html=String(result.body,Charsets.UTF_8)
        require(html.contains("/_next/static/") && html.contains("</html>") && !html.contains("NEXT_REDIRECT") && !html.contains("NEXT_HTTP_ERROR_FALLBACK"))
        if(!active(c,scope))return
        assetTags.findAll(html).forEach { cacheAsset(c,Uri.parse(c.getString(R.string.business_os_origin)+it.groupValues[1].replace("&amp;","&")),agent) }
        save(c,k,result)
        last[k]=now
    }
    fun visit(c:Context,u:Uri,agent:String,refresh:Boolean=false){
        if(!page(c,u)||!connected(c))return
        val session=LocalWork.session(c)
        if(session.isEmpty())return
        val token=session+key(u)
        if(!pending.add(token))return
        pages.execute {
            try{
                if(session!=LocalWork.session(c))return@execute
                val now=android.os.SystemClock.elapsedRealtime()
                val owner=ChatFiles.scope(c)
                if(!refresh&&owner.isNotEmpty()&&now-(last[session]?:-300000L)<90000L){
                    snapshot(c,u,owner,agent)
                    return@execute
                }
                val workspace=NativeCallApi(c,"").workspace()
                val scope=workspace.getString("scope")
                val menu=workspace.getJSONArray("menu")
                if(scope.length!=73||session!=LocalWork.session(c))return@execute
                ChatFiles.bind(c,scope)
                if(!active(c,scope))return@execute
                LocalWork.io.execute {
                    if(active(c,scope))runCatching {LocalWork.save(c,"snapshot",workspace.put("session",session).put("time",System.currentTimeMillis()))}
                }
                val lines=workspace.getJSONObject("records").optJSONArray("WhatsApp")?:JSONArray()
                for(i in 0 until lines.length())ChatSync.start(c,scope,lines.getJSONObject(i).optString("connection"))
                ReplyPump.kick(c)
                last[session]=now
                val origin=c.getString(R.string.business_os_origin)
                val paths=linkedSetOf("/dashboard",key(u))
                for(i in 0 until menu.length()){
                    val module=menu.getJSONObject(i)
                    paths.add(module.getString("href"))
                }
                if("/dashboard/finance" in paths){
                    paths.add("/dashboard/finance?tab=invoices")
                    paths.add("/dashboard/finance?tab=expenses")
                }
                for(i in 0 until menu.length()){
                    val children=menu.getJSONObject(i).optJSONArray("children")?:continue
                    for(j in 0 until children.length())paths.add(children.getJSONObject(j).getString("href"))
                }
                for(path in paths){
                    if(!active(c,scope)||!connected(c))break
                    val target=Uri.parse(origin+path)
                    if(refresh)last.remove(saved(scope,target))
                    if(refresh||path==key(u)||path=="/dashboard"||!LocalWork.exists(c,saved(scope,target)))
                        runCatching {snapshot(c,target,scope,agent)}
                }
            }catch(e:NativeCallApi.Failure){
                if(e.status in listOf(401,403)&&session==LocalWork.session(c))
                    c.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().clear().apply()
            }catch(_:Exception){}finally{pending.remove(token)}
        }
    }
    private fun inbox(c:Context,scope:String,u:Uri):WebResourceResponse?{
        val line=u.getQueryParameter("connectionId")?:return null
        val section=u.getQueryParameter("section")
        if(section !in listOf("thread","inbox","contacts"))return null
        val to=if(section=="thread")u.getQueryParameter("waId")?:return null else ""
        val index=ChatHistory.read(c,scope,line,"").getJSONArray("rows")
        val out=JSONObject()
        val rows=JSONArray()
        if(to.isEmpty()){
            val query=u.getQueryParameter("search").orEmpty()
            var unread=0
            for(i in 0 until index.length()){
                val item=index.getJSONObject(i)
                if(item.optString("wa_id").contains(query)||item.optString("name").contains(query,true)){
                    rows.put(item)
                    if(item.optBoolean("unread"))unread++
                }
            }
            out.put("total",rows.length()).put("unread",unread)
        }else{
            val contact=(0 until index.length()).map{index.getJSONObject(it)}.find{it.optString("wa_id")==to}?:return null
            out.put("contact",contact)
            val history=ChatHistory.read(c,scope,line,to).optJSONArray("rows")?:JSONArray()
            for(i in 0 until history.length()){
                val item=history.getJSONObject(i).put("provider_id","").put("error_code","")
                // Let the website render its existing document card. This identifier
                // addresses a message in the phone cache, never a Meta media URL.
                if(item.optString("type")=="document" && item.has("attachment")){
                    item.put("body","[[WA_MEDIA:phone-"+item.getString("id")+":document]]\n"+item.getString("attachment"))
                }
                rows.put(item)
            }
            val queue=LocalWork.queueIO.submit(java.util.concurrent.Callable{LocalWork.queue(c)}).get()
            for(i in 0 until queue.length()){
                val item=queue.getJSONObject(i)
                if(item.optString("scope")==scope&&item.optString("line")==line&&item.optString("to")==to)
                    rows.put(JSONObject().put("id",item.getString("id")).put("type","text").put("direction","outbound").put("body",item.getString("body")).put("status",if(item.optBoolean("check"))"failed" else "sending").put("provider_id","").put("error_code","").put("occurred_at",java.time.Instant.ofEpochMilli(item.getLong("created")).toString()))
            }
        }
        return WebResourceResponse("application/json","UTF-8",200,"OK",mapOf("Cache-Control" to "private, no-store"),out.put("rows",rows).toString().byteInputStream())
    }
    fun intercept(c:Context,r:WebResourceRequest,agent:String):WebResourceResponse?{
        val u=r.url
        if(r.method!="GET"||!same(c,u))return null
        return runCatching {
            if(connected(c)){
                if(asset(c,u))cacheAsset(c,u,agent)
                return null
            }
            if(asset(c,u))return read(c,"web-static:"+key(u))
            val scope=ChatFiles.scope(c)
            if(scope.isEmpty())return null
            val response=when{
                r.isForMainFrame && page(c,u)->read(c,saved(scope,u))
                u.path=="/api/whatsapp/inbox"->inbox(c,scope,u)
                else->null
            }
            response?.takeIf {active(c,scope)}
        }.getOrNull()
    }
}
