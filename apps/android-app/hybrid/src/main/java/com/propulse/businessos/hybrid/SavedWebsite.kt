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
import java.util.concurrent.FutureTask
import java.util.concurrent.Executors
import java.util.concurrent.ConcurrentHashMap

/** The renderer always uses the real HTTPS address. Store only authenticated
 * dashboard HTML and immutable Next assets, never redirects or mutation responses. */
internal object SavedWebsite {
    private val leadChecks=Executors.newSingleThreadExecutor()
    private val pages=Executors.newSingleThreadExecutor()
    private val assets=Executors.newFixedThreadPool(3)
    private val pending=ConcurrentHashMap.newKeySet<String>()
    private val deployments=ConcurrentHashMap<String,String>()
    fun readyDeployment(c:Context,target:Uri):String? {
        val owner=ChatFiles.scope(c)
        if(!active(c,owner)||!connected(c)||!page(c,target))return null
        return deployments[saved(c,owner,target)]
    }
    private val rendered=ConcurrentHashMap<String,String>()
    private val last=ConcurrentHashMap<String,Long>()
    private val pagePath=Regex("/dashboard(?:/[A-Za-z0-9_-]+)*/?")
    private val staticPath=Regex("/_next/static/[a-zA-Z0-9_./%()@+~-]+[.](?:js|css|woff2?|svg|webp|png|jpg)")
    private val fontUrls=Regex("""url\(["']?([^"')]+\.woff2?)["']?\)""")
    private val keys=listOf("Content-Security-Policy","Referrer-Policy","Permissions-Policy","X-Content-Type-Options","Cross-Origin-Opener-Policy","Cross-Origin-Resource-Policy","X-Frame-Options")
    fun connected(c:Context)=PhoneSync.enabled(c) && internet(c)
    fun internet(c:Context):Boolean {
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
        PhoneSync.requireEnabled(c)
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
            PhoneSync.requireEnabled(c)
            require(if(html)mime=="text/html" else mime.isNotEmpty() && mime!="text/html")
            val bytes=con.inputStream.use { input->
                val out=java.io.ByteArrayOutputStream()
                val buffer=ByteArray(32768)
                while(true){
                    val n=input.read(buffer)
                    if(n<0)break
                    require(out.size()+n<=(if(html)16 else 6)*1024*1024)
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
        val meta=JSONObject(content.headers).put("mime",content.mime)
        if (content.mime == "text/html" && k.startsWith("website:")) {
            meta.put("savedAt", System.currentTimeMillis()).put("session", LocalWork.session(c))
        }
        val info=meta.toString().toByteArray()
        require(info.size<65536)
        LocalWork.saveBytes(c,k,byteArrayOf((info.size shr 8).toByte(),info.size.toByte())+info+content.body)
    }
    private fun read(c:Context,k:String,launchSession:String?=null):WebResourceResponse? {
        val raw=LocalWork.bytes(c,k)?:return null
        require(raw.size>2)
        val size=(raw[0].toInt() and 255)*256+(raw[1].toInt() and 255)
        require(size>0 && size+2<raw.size)
        val info=JSONObject(String(raw,2,size,Charsets.UTF_8))
        if (launchSession != null && !DashboardResume.fresh(launchSession, info.optString("session"),
                info.optLong("savedAt"), System.currentTimeMillis())) return null
        val headers=keys.filter {info.has(it)}.associateWith {info.getString(it)}+mapOf("Cache-Control" to "private, no-store")
        val mime=info.getString("mime")
        return WebResourceResponse(mime,if(mime.startsWith("text/")||mime.contains("javascript"))"UTF-8" else null,200,"OK",headers,ByteArrayInputStream(raw,2+size,raw.size-size-2))
    }
    private val downloads=ConcurrentHashMap<String,FutureTask<Boolean>>()
    private fun cacheAsset(c:Context,u:Uri,agent:String):FutureTask<Boolean>? {
        if(!asset(c,u))return null
        val k="web-static:"+key(u)
        val task=FutureTask<Boolean> {
            if(LocalWork.exists(c,k))return@FutureTask true
            if(!connected(c))return@FutureTask false
            val content=get(c,u,false,agent)
            save(c,k,content)
            if(content.mime=="text/css")fontUrls.findAll(String(content.body,Charsets.UTF_8)).forEach{
                cacheAsset(c,Uri.parse(URL(URL(u.toString()),it.groupValues[1]).toString()),agent)
            }
            true
        }
        downloads.putIfAbsent(k,task)?.let { return it }
        assets.execute {
            try { task.run() } finally { downloads.remove(k,task) }
        }
        return task
    }
    private fun snapshot(c:Context,u:Uri,scope:String,agent:String,discover:Boolean=true,observe:Boolean=true){
        if(!page(c,u)||!active(c,scope)||!connected(c))return
        // The APK renderer already has styles and scripts. Do not refresh a
        // second HTML copy in the background for migrated navigation paths.
        if(ModuleRuntime.enabled(c) && ModuleRuntime.module(u)!=null)return
        val k=saved(c,scope,u)
        if(c.noBackupFilesDir.usableSpace<128L*1024*1024)return
        if(!pending.add("save:$k"))return
        try {
        val now=android.os.SystemClock.elapsedRealtime()
        if(LocalWork.exists(c,k)&&now-(last[k]?:-300000L)<120000L)return
        last.remove(k)
        val session=LocalWork.session(c)
        val result=try { get(c,u,true,agent) } catch(e:NativeCallApi.Failure){
            if(e.status in listOf(301,302,303,307,308,401,403,404,410))LocalWork.forget(c,k)
            throw e
        }
        val html=String(result.body,Charsets.UTF_8)
        require(OfflineRoutes.cacheDocument(html))
        if(!active(c,scope)||LocalWork.session(c)!=session||saved(c,scope,u)!=k)return
        // Publish only after the scripts and styles required for hydration
        // are on disk. Keep the previous working copy on interrupted downloads.
        val required=OfflineRoutes.assets(html).mapNotNull { path ->
            val uri=Uri.parse(c.getString(R.string.business_os_origin)+path)
            val download=cacheAsset(c,uri,agent)
            if(uri.path.orEmpty().endsWith(".js") || uri.path.orEmpty().endsWith(".css"))download else null
        }
        if(required.isEmpty() || required.any { !it.get() })return
        if(!active(c,scope)||LocalWork.session(c)!=session||saved(c,scope,u)!=k)return
        save(c,k,result)
        OfflineRoutes.deployment(html)?.let { deployments[k]=it }
        editorReady(c,scope,u,html)
        val base=c.getString(R.string.business_os_origin)
        for(path in OfflineRoutes.documents(html)+OfflineRoutes.photos(html))
            SavedMedia.prefetch(c,Uri.parse(base+path),agent,scope)
        if(observe)rendered[k]=LocalWork.digest(OfflineRoutes.displayText(html))
        last[k]=now
        if(discover){
            val origin=c.getString(R.string.business_os_origin)
            val records=OfflineRoutes.registerLinks(key(u),html)
            for(path in records)warm(c,Uri.parse(origin+path),scope,agent,false,true)
            for(path in OfflineRoutes.related(key(u),html).filterNot { it in records }){
                warm(c,Uri.parse(origin+OfflineRoutes.resolve(path)),scope,agent,false,false)
            }
        }
        } finally { pending.remove("save:$k") }
    }
    fun expired(c:Context,scope:String,u:Uri)=LocalWork.olderThan(c,saved(c,scope,u),86400000L)
    fun forgetPage(c:Context,scope:String,menu:String,path:String) {
        if(active(c,scope))LocalWork.forget(c,"website:$scope:$menu:$path")
    }
    fun libraryPage(c:Context,scope:String,u:Uri,agent:String,refresh:Boolean,html:Boolean):String? = runCatching {
        val k=saved(c,scope,u)
        if(!active(c,scope)||!page(c,u))return null
        if(refresh || !LocalWork.exists(c,k) || LocalWork.olderThan(c,k,120000L)){
            if(refresh && !html)last.remove(k)
            // A primary-page worker may already be preparing this exact page.
            for(attempt in 1..120){
                if(!pending.contains("save:$k"))break
                if(!active(c,scope)||!connected(c))return null
                Thread.sleep(100)
            }
            snapshot(c,u,scope,agent,false,false)
            if(!last.containsKey(k) || LocalWork.olderThan(c,k,120000L))return null
        }
        if(k!=saved(c,scope,u)||!active(c,scope))return null
        if(html)read(c,k)?.data?.bufferedReader()?.use { it.readText() }
        else if(LocalWork.exists(c,k)) "saved" else null
    }.getOrNull()
    fun coverage(c:Context,scope:String):String {
        val prefs=c.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE)
        val roots=prefs.getStringSet("sync-roots:$scope",emptySet()).orEmpty()
        if(roots.isEmpty())return "Turn on Sync once to prepare this phone."
        val origin=c.getString(R.string.business_os_origin)
        val missing=roots.filterNot { LocalWork.exists(c,saved(c,scope,Uri.parse(origin+it))) }
        val open=pending.count { it.startsWith("warm:website:$scope:") }
        val details=if(open>0)" $open page downloads pending." else ""
        val waiting=if(missing.isEmpty())"" else "\nStill needed · "+missing.take(5).joinToString { it.substringAfterLast('/').replace('_',' ') }
        val menu=prefs.getString("menu",null)
        val progress=prefs.getString("library-count:$scope:$menu","Preparing record views…")
        return "${roots.size-missing.size} of ${roots.size} main pages saved.$details\n$progress Chats and files download separately.$waiting"
    }
    private val editorRoots=listOf("/dashboard","/dashboard/quotations","/dashboard/quotations/new","/dashboard/execution/boq")
    @Synchronized private fun editorReady(c:Context,scope:String,u:Uri,html:String){
        if(key(u) !in editorRoots || !active(c,scope) || !html.contains("data-editor-owner=\"$scope\""))return
        val prefs=c.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE)
        val menu=prefs.getString("menu",null)?:return
        val mark="editors22:$scope:$menu"
        if(prefs.getBoolean(mark,false))return
        val ready=prefs.getStringSet(mark+":pages",emptySet()).orEmpty()+key(u)
        prefs.edit().putStringSet(mark+":pages",ready).apply()
        if(ready.containsAll(editorRoots) && editorRoots.all { path->
                LocalWork.exists(c,saved(c,scope,Uri.parse(c.getString(R.string.business_os_origin)+path)))
            }){
            prefs.edit().putBoolean(mark,true).apply()
            android.os.Handler(android.os.Looper.getMainLooper()).post {
                if(active(c,scope))android.widget.Toast.makeText(c,"BOQ and quotation pages saved for offline use",android.widget.Toast.LENGTH_LONG).show()
            }
        }
    }
    private val primaryPages=Executors.newFixedThreadPool(2)
    private val warmer=Executors.newSingleThreadExecutor()
    private fun warm(c:Context,target:Uri,scope:String,agent:String,force:Boolean=false,discover:Boolean=true){
        if(!page(c,target) || (ModuleRuntime.enabled(c) && ModuleRuntime.module(target)!=null))return
        val k=saved(c,scope,target)
        if(!pending.add("warm:$k"))return
        val executor=if(OfflineRoutes.isPrimary(key(target)))primaryPages else warmer
        executor.execute {
            try {
                if(!active(c,scope)||!connected(c)||k!=saved(c,scope,target))return@execute
                if(force)last.remove(k)
                if(force||!LocalWork.exists(c,k)||LocalWork.olderThan(c,k,1800000L)||
                    (OfflineRoutes.isPrimary(key(target)) && !last.containsKey(k)))
                    snapshot(c,target,scope,agent,discover,false)
            }catch(_:Exception){}finally{pending.remove("warm:$k")}
        }
    }
    /** Refresh the active document first. Cache the remaining menu in the
     * background so a slow module never delays the next user's sync. */
    private fun pull(c:Context,u:Uri,agent:String,force:Boolean,activeJob:()->Boolean,followRefresh:Boolean=true):Boolean {
        val session=LocalWork.session(c)
        if(session.isBlank()||!activeJob()||!connected(c))return false
        val workspace=try { NativeCallApi(c,"").workspace() } catch(e:NativeCallApi.Failure){
            if(e.apiResponse && e.status in listOf(401,403)&&session==LocalWork.session(c)){
                AndroidAlertRegistration.revoke(c,session)
                c.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().clear().apply()
                OfflineGrant.invalidated?.invoke(null)
                LocalWork.io.execute { LocalWork.forget(c,"snapshot") }
            }
            throw e
        }
        val scope=workspace.getString("scope")
        val menu=workspace.getJSONArray("menu")
        val records=workspace.getJSONObject("records")
        val refreshedSession=LocalWork.session(c)
        if(session!=refreshedSession) {
            // The authenticated workspace response may rotate its session cookie.
            // Retire the old job, then make at most one new request under the
            // independently verified new lease; never weaken old-job checks.
            if(followRefresh && scope.length==73 && refreshedSession.isNotBlank() && ChatFiles.scope(c)==scope) {
                val token="refresh:$refreshedSession:"+key(u)
                if(pending.add(token))pages.execute {
                    try {
                        if(refreshedSession==LocalWork.session(c) && ChatFiles.scope(c)==scope)
                            pull(c,u,agent,force,{refreshedSession==LocalWork.session(c) && ChatFiles.scope(c)==scope},false)
                    }catch(_:Exception){}finally{pending.remove(token)}
                }
            }
            return false
        }
        if(scope.length!=73||!activeJob())return false
        ChatFiles.bind(c,scope)
        if(!active(c,scope)||!connected(c))return false
        runCatching { HybridSync.schedule(c) }
        val previous=runCatching { LocalWork.read(c,"website-state:$scope") }.getOrNull()?:JSONObject()
        val state=JSONObject()
        val origin=c.getString(R.string.business_os_origin)
        val paths=linkedMapOf<String,Boolean>()
        var changed=false
        fun add(path:String,refresh:Boolean) {
            val route=OfflineRoutes.resolve(path)
            if(route.startsWith("/dashboard"))paths[route]=paths[route]==true||refresh
            if(route=="/dashboard/execution/cutlist"){
                for(tool in listOf("new","settings","boards","hardware","labels","cutlist"))paths["$route/$tool"]=refresh
            }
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
                add("/dashboard/billing/new?kind=sales_invoice",dirty||force)
                add("/dashboard/billing/new?kind=purchase_bill",dirty||force)
                for(section in listOf("contracts","invoices","payments","payment_schedules")){
                    add("/dashboard/finance/$section",dirty||force)
                }
                for(tab in listOf("invoices","expenses","payments","gst","salaries"))
                    add("/dashboard/finance?tab=$tab",dirty||force)
            }
            if(href=="/dashboard/quotations")add("$href?status=shared",dirty||force)
            if(href=="/dashboard/execution/boq")add("$href/new",dirty||force)
            if(href=="/dashboard/crm/leads"){
                add("$href?view=board",dirty||force)
                add("$href/new",dirty||force)
            }
            for(j in 0 until children.length()){
                val child=children.getJSONObject(j).getString("href")
                add(child,dirty||force)
                if(child=="/dashboard/execution/boq")add("$child/new",dirty||force)
            }
            // Warm a bounded number of recent detail forms in addition to visited pages.
            if(label=="Quotations"){
                val rows=records.optJSONArray(label)?:continue
                for(j in 0 until minOf(30,rows.length())){
                    val edit=rows.getJSONObject(j).optJSONObject("edit")?:continue
                    val id=edit.optString("id")
                    if(edit.optString("kind")=="quotation_revisions" && OfflineRoutes.filter("id",listOf(id))){
                        add("$href/$id/studio",dirty||force)
                        add("$href/$id/studio?step=quote",dirty||force)
                        add("$href/$id/preview",dirty||force)
                    }
                }
            }
            if(label=="Leads" || label=="Projects"){
                val rows=records.optJSONArray(label)?:continue
                val kind=if(label=="Leads")"leads" else "projects"
                for(j in 0 until minOf(30,rows.length())){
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
        val digest=LocalWork.digest(menu.toString())
        val previousMenu=prefs.getString("menu",null)
        val historyKey=EditorLineage.preference(scope)
        val history=EditorLineage.collect(scope,previousMenu,digest,prefs.all.keys,
            prefs.getStringSet(historyKey,emptySet()).orEmpty())
        // Retain the locator in the same preference update as the grant change,
        // then keep its durable owner-bound copy outside logout-cleared prefs.
        prefs.edit().putStringSet(historyKey,history).putString("menu",digest).apply()
        LocalWork.io.execute { runCatching { EditorLineage.capture(c,scope,history) } }
        if(previousMenu!=null && previousMenu!=digest) OfflineGrant.invalidated?.invoke(null)
        val lines=records.optJSONArray("WhatsApp")?:JSONArray()
        ChatAccess.replace(c,scope,lines)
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
        if (paths.containsKey(LeadAlerts.PATH)) leadChecks.execute { runCatching { LeadAlerts.check(c,false) } }
        add("/dashboard",changed||force)
        prefs.edit().putStringSet("sync-roots:$scope",paths.keys.filter { OfflineRoutes.isPrimary(it) }.toSet()).apply()
        for((path,refresh) in paths.entries.sortedBy { OfflineRoutes.priority(it.key) })
            if(path!=key(u))warm(c,Uri.parse(origin+path),scope,agent,refresh)
        val currentKey=saved(c,scope,u)
        val before=rendered[currentKey]
        if(force||changed)last.remove(currentKey)
        if (!ModuleRuntime.enabled(c) || ModuleRuntime.module(u)==null) runCatching { snapshot(c,u,scope,agent) }
        if(before!=null && before!=rendered[currentKey])changed=true
        // Never invalidate a working copy until the replacement assets are present.
        val build=deployments[currentKey]
        val marker="offline-release:$scope:"+LocalWork.digest(menu.toString())
        if(build!=null && active(c,scope) && build!=prefs.getString(marker,null)){
            prefs.edit().putString(marker,build).apply()
            changed=true
            for(path in paths.keys)if(path!=key(u) && OfflineRoutes.isPrimary(path))
                warm(c,Uri.parse(origin+path),scope,agent,true)
        }
        val hosted=if(ModuleRuntime.enabled(c)) paths.keys.filter { ModuleRuntime.module(Uri.parse(origin+it))==null }.toSet() else paths.keys.toSet()
        OfflineLibrary.start(c,scope,LocalWork.digest(menu.toString()),hosted,agent,force||changed)
        if(!activeJob()||!active(c,scope))return false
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
                else pull(c,u,agent,refresh,{session==LocalWork.session(c)})
            }catch(_:Exception){}finally{pending.remove(token)}
        }
    }
    private fun unavailable():WebResourceResponse = WebResourceResponse(
        "application/json", "UTF-8", 503, "Offline copy unavailable",
        mapOf("Cache-Control" to "private, no-store"),
        JSONObject().put("offline",true)
            .put("message","This conversation has not finished saving on this phone. Connect once to download it.")
            .toString().byteInputStream())

    private fun inbox(c:Context,scope:String,u:Uri,preview:Boolean=false,before:String?=null):WebResourceResponse?{
        val line=u.getQueryParameter("connectionId")?:return null
        if (!ChatAccess.allowed(c,scope,line)) return unavailable()
        val section=u.getQueryParameter("section")
        if(!line.matches(Regex("[0-9a-fA-F-]{36}")) || section !in listOf("thread","inbox","contacts"))return null
        val to=if(section=="thread")u.getQueryParameter("waId")?:return null else ""
        if(to.isNotEmpty() && !to.matches(Regex("[1-9][0-9]{7,14}")))return null
        val out=JSONObject().put("offline",true)
        val rows=JSONArray()
        if(to.isEmpty()){
            val index=ChatHistory.read(c,scope,line,"").optJSONArray("rows")?:return unavailable()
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
            val window=if(preview || ModuleRuntime.enabled(c)) {
                ChatHistory.window(c,scope,line,to,before)
            } else {
                val index=ChatHistory.read(c,scope,line,"").optJSONArray("rows")?:return unavailable()
                val contact=(0 until index.length()).map{index.getJSONObject(it)}.find{it.optString("wa_id")==to}?:return unavailable()
                ChatHistory.read(c,scope,line,to).put("contact",contact)
            }
            out.put("contact",window.getJSONObject("contact")).put("before",window.opt("before"))
            val history=window.optJSONArray("rows")?:return unavailable()
            for(i in 0 until history.length()){
                val item=JSONObject(history.getJSONObject(i).toString()).put("provider_id","").put("error_code","")
                item.put("body",item.optString("webBody",item.optString("body")))
                // Let the website render its existing document card. This identifier
                // addresses a message in the phone cache, never a Meta media URL.
                val kind=item.optString("type")
                if(kind=="document" && item.has("attachment")){
                    item.put("body","[[WA_MEDIA:phone-"+item.getString("id")+":document]]\n"+item.getString("attachment"))
                } else if(kind in setOf("image","sticker","audio","video") && item.optString("body").startsWith("[[WA_MEDIA:")) {
                    val caption=item.optString("body").substringAfter("]]","")
                    item.put("body","[[WA_MEDIA:phone-"+item.getString("id")+":"+kind+"]]"+caption)
                }
                rows.put(item)
            }
            if(before==null){
                val queue=LocalWork.queueIO.submit(java.util.concurrent.Callable{LocalWork.queue(c)}).get()
                val pending=PhoneOutbox.rows(queue,scope,line,to,ReplyPump.inFlight)
                for(i in 0 until pending.length())rows.put(pending.getJSONObject(i))
            }
        }
        if(!ChatAccess.allowed(c,scope,line))return unavailable()
        return WebResourceResponse("application/json","UTF-8",200,"OK",mapOf("Cache-Control" to "private, no-store"),out.put("rows",rows).toString().byteInputStream())
    }

    // The WebView and the offline store encode user and company in opposite order.
    // Never use a page-supplied workspace as the authority for a disk lookup.
    fun threadPreview(c:Context, owner:String, key:String, phone:String, before:String?=null):JSONObject? = runCatching {
        if (!active(c,owner) || !phone.matches(Regex("[1-9][0-9]{7,14}"))) return null
        val line = key.takeLast(36)
        val expected = JSONArray().put(owner.substringAfter(':')).put(owner.substringBefore(':')).toString() + line
        if (expected != key || !NativeCallUiPolicy.validConnection(line)) return null
        val url = Uri.parse(c.getString(R.string.business_os_origin)+"/api/whatsapp/inbox")
            .buildUpon().appendQueryParameter("connectionId",line)
            .appendQueryParameter("section","thread").appendQueryParameter("waId",phone).build()
        if(before!=null && !NativeCallUiPolicy.validConnection(before)) return null
        val response = inbox(c,owner,url,true,before) ?: return null
        val data = response.data.bufferedReader().use { it.readText() }
        if (response.statusCode != 200 || data.length > 250000 || !active(c,owner)) return null
        JSONObject(data)
    }.getOrNull()

    fun cachedInbox(c:Context,u:Uri):WebResourceResponse? = runCatching {
        if(!same(c,u) || u.path!="/api/whatsapp/inbox")return null
        val scope=ChatFiles.scope(c)
        if(!active(c,scope))return null
        inbox(c,scope,u)?.takeIf{active(c,scope)}
    }.getOrNull()

    private fun pageResponse(c:Context,scope:String,u:Uri):WebResourceResponse? {
        if(!page(c,u))return null
        val target=Uri.parse(c.getString(R.string.business_os_origin)+OfflineRoutes.resolve(key(u)))
        if(!page(c,target) || (ModuleRuntime.enabled(c) && ModuleRuntime.module(target)!=null))return null
        val shell=OfflineRoutes.editorShell(target.path.orEmpty(),
            target.queryParameterNames.associateWith {target.getQueryParameter(it).orEmpty()})
        if(shell!=null){
            val root=Uri.parse(c.getString(R.string.business_os_origin)+shell)
            read(c,saved(c,scope,root))?.let{return it}
        }
        read(c,saved(c,scope,target))?.let{return it}
        // Selection lives in the URL and is applied by the same web component.
        // Reuse the saved workspace shell rather than requiring one HTML copy
        // per conversation, tab or notification.
        if(target.path?.trimEnd('/')=="/dashboard/whatsapp" && target.queryParameterNames.all {
                it in setOf("tab","connectionId","contactId","waId")
            }) {
            val root=Uri.parse(c.getString(R.string.business_os_origin)+"/dashboard/whatsapp")
            return read(c,saved(c,scope,root))
        }
        return null
    }
    // Older leads are outside the workspace summary. Reconstruct only the
    // fields authorized by the exact saved editor, never by caller metadata.
    fun leadEdit(c:Context,scope:String,id:String):JSONObject?=runCatching {
        if(!active(c,scope)||!NativeCallUiPolicy.validConnection(id))return null
        val uri=Uri.parse(c.getString(R.string.business_os_origin)+LeadAlerts.PATH+"/"+id)
        val k=saved(c,scope,uri)
        val html=read(c,k)?.data?.bufferedReader()?.use { it.readText() }?:return null
        val encoded=Regex("""data-phone-lead="([^"]{1,100000})"""").find(html)?.groupValues?.get(1)?:return null
        val edit=JSONObject(Uri.decode(encoded))
        if(edit.getString("id")!=id || !active(c,scope)||k!=saved(c,scope,uri))return null
        edit.put("kind","leads").put("section","Leads")
    }.getOrNull()
    fun hasPage(c:Context,u:Uri):Boolean = runCatching {
        val scope=ChatFiles.scope(c)
        if(!active(c,scope))return false
        val response=pageResponse(c,scope,u)?:return false
        response.data.close()
        active(c,scope)
    }.getOrDefault(false)
    // Fresh, account-bound section roots only. Keep reloads, deep links,
    // detail pages and every API request live.
    fun launch(c:Context, u:Uri, menuNavigation:Boolean=false):WebResourceResponse? = runCatching {
        if (!connected(c) || !page(c,u) || u.encodedQuery != null || u.fragment != null ||
            (if(menuNavigation) !DashboardResume.fastSection(u.encodedPath)
             else u.encodedPath != DashboardResume.section(c))) return null
        val scope = ChatFiles.scope(c)
        val session = LocalWork.session(c)
        if (!active(c,scope) || session.isEmpty()) return null
        val k = saved(c,scope,u)
        val response = read(c,k,session) ?: return null
        if (active(c,scope) && saved(c,scope,u)==k && session==LocalWork.session(c)) response
        else { response.data.close(); null }
    }.getOrNull()

    fun intercept(c:Context,r:WebResourceRequest,agent:String,forceSaved:Boolean=false):WebResourceResponse? {
        val paused=PhoneSync.paused(c)
        if(!paused && ChatFiles.scope(c).isEmpty())return null
        val response=localResponse(c,r,agent,forceSaved)
        if(response!=null || !paused || r.url.scheme !in setOf("http","https"))return response
        if(r.isForMainFrame)return WebResourceResponse("text/html","UTF-8",503,"Sync paused",
            mapOf("Cache-Control" to "no-store"),"".byteInputStream())
        return unavailable()
    }
    private fun localResponse(c:Context,r:WebResourceRequest,agent:String,forceSaved:Boolean=false):WebResourceResponse?{
        val u=r.url
        if(r.method!="GET"||!same(c,u))return null
        return runCatching {
            if(u.path=="/api/whatsapp/media" && u.getQueryParameter("mediaId").orEmpty().startsWith("phone-")) {
                val scope=ChatFiles.scope(c)
                if(!active(c,scope))return null
                val line=u.getQueryParameter("connectionId").orEmpty()
                val id=u.getQueryParameter("mediaId").orEmpty().removePrefix("phone-")
                return ChatFiles.image(c,scope,line,id,r.requestHeaders.entries.firstOrNull{it.key.equals("Range",true)}?.value)?:WebResourceResponse("text/plain","UTF-8",404,"Not saved",
                    mapOf("Cache-Control" to "private, no-store","X-Content-Type-Options" to "nosniff"),ByteArrayInputStream(ByteArray(0)))
            }
            // Hashed static assets are immutable. Serving the saved bytes first
            // also makes a recovered document work when Wi-Fi is connected but
            // its internet access has just failed.
            if(asset(c,u)) {
                read(c,"web-static:"+key(u))?.let { return it }
                if(connected(c))cacheAsset(c,u,agent)
                return null
            }
            if(connected(c) && !forceSaved){
                if(!r.isForMainFrame){
                    if(u.path.orEmpty().endsWith("/preview"))visit(c,u,agent)
                    else SavedMedia.photo(c,u,agent)
                }
                return null
            }
            val scope=ChatFiles.scope(c)
            if(scope.isEmpty())return null
            val response=when{
                OfflineRoutes.cacheMedia(u.encodedPath.orEmpty(),u.encodedQuery)->SavedMedia.offline(c,u)
                (r.isForMainFrame || u.path.orEmpty().endsWith("/preview")) && page(c,u)->{
                    pageResponse(c,scope,u)
                }
                u.path=="/api/whatsapp/inbox"->inbox(c,scope,u)
                else->null
            }
            response?.takeIf {active(c,scope)}
        }.getOrNull()
    }
}
