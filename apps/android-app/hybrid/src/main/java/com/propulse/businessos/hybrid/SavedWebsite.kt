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
    private val rendered=ConcurrentHashMap<String,String>()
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
        u.queryParameterNames.all { OfflineRoutes.filter(it,u.getQueryParameters(it)) }
    private fun key(u:Uri)=u.encodedPath.orEmpty()+u.encodedQuery?.let{"?$it"}.orEmpty()
    private fun saved(c:Context,scope:String,u:Uri):String {
        val menu=c.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).getString("menu","")
        return "website:$scope:$menu:"+key(u)
    }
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
                con.setRequestProperty("X-Business-Snapshot","android")
            }
            val status=con.responseCode
            if(status!=200)throw NativeCallApi.Failure(status,"Page unavailable")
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
    private fun snapshot(c:Context,u:Uri,scope:String,agent:String,discover:Boolean=true,observe:Boolean=true){
        if(!page(c,u)||!active(c,scope)||!connected(c))return
        val k=saved(c,scope,u)
        if(!pending.add("save:$k"))return
        try {
        val now=android.os.SystemClock.elapsedRealtime()
        if(LocalWork.exists(c,k)&&now-(last[k]?:-300000L)<120000L)return
        val session=LocalWork.session(c)
        val result=try { get(c,u,true,agent) } catch(e:NativeCallApi.Failure){
            if(e.status in listOf(301,302,303,307,308,401,403,404,410))LocalWork.forget(c,k)
            throw e
        }
        val html=String(result.body,Charsets.UTF_8)
        require(html.contains("/_next/static/") && html.contains("</html>") && !html.contains("NEXT_REDIRECT") && !html.contains("NEXT_HTTP_ERROR_FALLBACK"))
        if(!active(c,scope)||LocalWork.session(c)!=session||saved(c,scope,u)!=k)return
        assetTags.findAll(html).forEach { cacheAsset(c,Uri.parse(c.getString(R.string.business_os_origin)+it.groupValues[1].replace("&amp;","&")),agent) }
        save(c,k,result)
        if(observe)rendered[k]=LocalWork.digest(OfflineRoutes.displayText(html))
        last[k]=now
        if(discover){
            val origin=c.getString(R.string.business_os_origin)
            for(path in OfflineRoutes.related(key(u),html)){
                warm(c,Uri.parse(origin+OfflineRoutes.resolve(path)),scope,agent,false,false)
            }
        }
        } finally { pending.remove("save:$k") }
    }
    private val warmer=Executors.newSingleThreadExecutor()
    private fun warm(c:Context,target:Uri,scope:String,agent:String,force:Boolean=false,discover:Boolean=true){
        if(!page(c,target))return
        val k=saved(c,scope,target)
        if(!pending.add("warm:$k"))return
        warmer.execute {
            try {
                if(!active(c,scope)||!connected(c)||k!=saved(c,scope,target))return@execute
                if(force)last.remove(k)
                if(force||!LocalWork.exists(c,k)||LocalWork.olderThan(c,k,1800000L))
                    snapshot(c,target,scope,agent,discover,false)
            }catch(_:Exception){}finally{pending.remove("warm:$k")}
        }
    }
    /** Refresh the active document first. Cache the remaining menu in the
     * background so a slow module never delays the next user's sync. */
    private fun pull(c:Context,u:Uri,agent:String,force:Boolean,activeJob:()->Boolean):Boolean {
        val session=LocalWork.session(c)
        if(session.isBlank()||!activeJob()||!connected(c))return false
        val workspace=try { NativeCallApi(c,"").workspace() } catch(e:NativeCallApi.Failure){
            if(e.status in listOf(401,403)&&session==LocalWork.session(c)){
                c.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().clear().apply()
                LocalWork.io.execute { LocalWork.forget(c,"snapshot") }
            }
            throw e
        }
        val scope=workspace.getString("scope")
        val menu=workspace.getJSONArray("menu")
        val records=workspace.getJSONObject("records")
        if(scope.length!=73||session!=LocalWork.session(c)||!activeJob())return false
        ChatFiles.bind(c,scope)
        if(!active(c,scope))return false
        runCatching { HybridSync.schedule(c) }
        val previous=runCatching { LocalWork.read(c,"website-state:$scope") }.getOrNull()?:JSONObject()
        val state=JSONObject()
        val origin=c.getString(R.string.business_os_origin)
        val paths=linkedMapOf<String,Boolean>()
        var changed=false
        fun add(path:String,refresh:Boolean) {
            val route=OfflineRoutes.resolve(path)
            if(route.startsWith("/dashboard"))paths[route]=paths[route]==true||refresh
        }
        val unavailable=workspace.optJSONArray("unavailable")?:JSONArray()
        val missing=(0 until unavailable.length()).map { unavailable.optString(it) }.toSet()
        for(i in 0 until menu.length()){
            val module=menu.getJSONObject(i)
            val label=module.getString("label")
            val children=module.optJSONArray("children")?:JSONArray()
            val labels=listOf(label)+(0 until children.length()).map {children.getJSONObject(it).getString("label")}
            val data=labels.joinToString { records.optJSONArray(it)?.toString().orEmpty() }
            val fingerprint=LocalWork.digest(data+module.toString())
            val dirty=previous.has(label)&&previous.optString(label)!=fingerprint && labels.none { it in missing }
            if(dirty)changed=true
            state.put(label,if(labels.any {it in missing})previous.optString(label) else fingerprint)
            val href=module.getString("href")
            add(href,dirty||force)
            if(href=="/dashboard/finance"){
                for(tab in listOf("invoices","expenses","payments","gst","salaries"))
                    add("/dashboard/finance?tab=$tab",dirty||force)
            }
            if(href=="/dashboard/quotations")add("$href?status=shared",dirty||force)
            if(href=="/dashboard/crm/leads")add("$href?view=board",dirty||force)
            for(j in 0 until children.length())add(children.getJSONObject(j).getString("href"),dirty||force)
            // Warm a bounded number of recent detail forms in addition to visited pages.
            if(label=="Leads" || label=="Projects"){
                val rows=records.optJSONArray(label)?:continue
                val kind=if(label=="Leads")"leads" else "projects"
                for(j in 0 until minOf(3,rows.length())){
                    val edit=rows.getJSONObject(j).optJSONObject("edit")?:continue
                    val id=edit.optString("id")
                    if(edit.optString("kind")==kind&&id.matches(Regex("[0-9a-fA-F-]{36}")))
                        add("$href/$id",dirty||force)
                }
            }
        }
        if(!activeJob()||!active(c,scope))return false
        // A changed menu retires pages created under previous module permissions.
        val prefs=c.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE)
        prefs.edit().putString("menu",LocalWork.digest(menu.toString())).apply()
        val lines=records.optJSONArray("WhatsApp")?:JSONArray()
        for(i in 0 until lines.length())ChatSync.start(c,scope,lines.getJSONObject(i).optString("connection"))
        ReplyPump.kick(c)
        last[session]=android.os.SystemClock.elapsedRealtime()
        val copy=workspace.put("session",session).put("time",System.currentTimeMillis())
        LocalWork.io.execute {
            if(session==LocalWork.session(c)&&active(c,scope))runCatching {
                LocalWork.save(c,"snapshot",copy)
                LocalWork.save(c,"website-state:$scope",state)
            }
        }
        val currentKey=saved(c,scope,u)
        val before=rendered[currentKey]
        if(force||changed)last.remove(currentKey)
        runCatching { snapshot(c,u,scope,agent) }
        if(before!=null && before!=rendered[currentKey])changed=true
        if(!activeJob()||!active(c,scope))return false
        add("/dashboard",changed||force)
        for((path,refresh) in paths)if(path!=key(u))warm(c,Uri.parse(origin+path),scope,agent,refresh)
        return changed
    }
    fun update(c:Context,u:Uri,agent:String,activeJob:()->Boolean,done:(Boolean)->Unit){
        pages.execute { done(runCatching { pull(c,u,agent,false,activeJob) }.getOrDefault(false)) }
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
                if(!refresh&&owner.isNotEmpty()&&now-(last[session]?:-300000L)<90000L)
                    snapshot(c,u,owner,agent)
                else pull(c,u,agent,refresh){session==LocalWork.session(c)}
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
                else if(!r.isForMainFrame){
                    if(u.path.orEmpty().endsWith("/preview"))visit(c,u,agent)
                    else SavedMedia.photo(c,u,agent)
                }
                return null
            }
            if(asset(c,u))return read(c,"web-static:"+key(u))
            val scope=ChatFiles.scope(c)
            if(scope.isEmpty())return null
            val response=when{
                OfflineRoutes.cacheMedia(u.encodedPath.orEmpty(),u.encodedQuery)->SavedMedia.offline(c,u)
                (r.isForMainFrame || u.path.orEmpty().endsWith("/preview")) && page(c,u)->{
                    val target=Uri.parse(c.getString(R.string.business_os_origin)+OfflineRoutes.resolve(key(u)))
                    if(page(c,target))read(c,saved(c,scope,target)) else null
                }
                u.path=="/api/whatsapp/inbox"->inbox(c,scope,u)
                else->null
            }
            response?.takeIf {active(c,scope)}
        }.getOrNull()
    }
}
