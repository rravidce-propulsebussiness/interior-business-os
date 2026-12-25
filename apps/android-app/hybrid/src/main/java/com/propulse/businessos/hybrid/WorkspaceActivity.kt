package com.propulse.businessos.hybrid

import android.app.AlertDialog
import androidx.core.widget.doAfterTextChanged
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.view.WindowInsets
import android.widget.*
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.atomic.AtomicReference
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel

class WorkspaceActivity : ComponentActivity() {
    companion object { val nextPage = AtomicReference<String?>(null) }
    private val updateScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val login by lazy { NativeLogin(this, updateScope) }
    private val updates by lazy { StableUpdates(this, updateScope) }
    private lateinit var list: LinearLayout
    private lateinit var status: TextView
    private lateinit var heading: TextView
    private lateinit var scroll: ScrollView
    private var data=JSONObject()
    private var section=""
    private var startPath:String?=null
    private var ticket=0
    private var resumed=false
    private val connectivity by lazy { getSystemService(android.net.ConnectivityManager::class.java) }
    private val onConnected=object:android.net.ConnectivityManager.NetworkCallback(){
        override fun onAvailable(network:android.net.Network){
            runOnUiThread { if(resumed && data.has("menu"))sync() }
        }
    }
    private var session=""
    private var dialog: AlertDialog?=null
    private var stockOriginal:OperationStockLegacyEdits.Inspection?=null
    private var inspectionOriginal:OperationInspectionLegacyEdits.Inspection?=null
    private var snagOriginal:OperationSnagLegacyEdits.Snag?=null
    private var structureInspection:OperationStructureLegacyEdits.Inspection?=null
    private var planInspection:OperationPlanLegacyEdits.Inspection?=null
    private var handoverInspection:OperationHandoverLegacyEdits.Inspection?=null
    private val accent=Color.rgb(136,53,43)
    private val ink=Color.rgb(44,30,30)
    private fun dp(n:Int)=(n*resources.displayMetrics.density).toInt()
    private fun label(value:String,size:Float,color:Int=ink)=TextView(this).apply {
        text=value;textSize=size;setTextColor(color)
        if(size>=17f)setTypeface(null,Typeface.BOLD)
    }
    private fun card(name:String,detail:String="",action:(()->Unit)?=null) {
        val box=LinearLayout(this).apply {
            orientation=LinearLayout.VERTICAL
            background=GradientDrawable().apply { setColor(Color.WHITE);cornerRadius=dp(15).toFloat() }
            setPadding(dp(18),dp(15),dp(18),dp(15))
            addView(label(name,17f,if(action==null)ink else accent))
            if(detail.isNotBlank())addView(label(detail,14f).apply { setPadding(0,dp(5),0,0);setTextIsSelectable(action==null) })
            if(action!=null)setOnClickListener { action() }
        }
        list.addView(box,LinearLayout.LayoutParams(-1,-2).apply { bottomMargin=dp(9) })
    }
    private fun destination(path:String) {
        if (!authorized()) return
        val screen = NativeDashboardPolicy.module(path)
        if (screen != null && NativeDashboardActivity.available(this) && QuotationRuntime.key(this) != null &&
            ModuleRuntime.module(android.net.Uri.parse(path), true) == screen) {
            startActivity(Intent(this, NativeDashboardActivity::class.java).putExtra("nativePath", path))
            return
        }
        val module=NativeDirectoryPolicy.module(path)
        if (module!=null && ModuleRuntime.module(android.net.Uri.parse(path),true)==module &&
            NativeDirectoryActivity.available(this) && QuotationRuntime.key(this)!=null) {
            startActivity(Intent(this,NativeDirectoryActivity::class.java).putExtra("nativeRoute",path))
        } else {
            startPath=path
            show("")
        }
    }
    private fun authorized():Boolean {
        val owner=data.optString("scope")
        return owner.isNotEmpty() && owner==ChatFiles.scope(this) &&
            session==LocalWork.session(this) && PhoneSync.enabled(this,owner) &&
            System.currentTimeMillis()-data.optLong("time") in 0L until 86400000L
    }
    private fun syncChoice(owner:String) {
        if(owner.isBlank() || owner!=ChatFiles.scope(this))return
        val enabled=PhoneSync.enabled(this,owner)
        dialog=AlertDialog.Builder(this).setTitle(if(enabled)"Pause sync?" else "Enable sync?")
            .setMessage("Sync authorized business records and pending changes for this account on this phone.")
            .setPositiveButton(if(enabled)"Pause" else "Enable"){_,_->
                if (PhoneSync.set(this,owner,!enabled)) {
                    if(enabled){ticket++;reset()} else sync()
                }
            }.setNegativeButton("Cancel",null).show()
    }
    private fun signOut() {
        if(mine().isNotEmpty()){toast("Review pending changes before signing out.");return}
        dialog=AlertDialog.Builder(this).setTitle("Sign out on this phone?")
            .setMessage("The workspace will close. Sync all pending work first.")
            .setNegativeButton("Cancel",null)
            .setPositiveButton("Sign out"){_,_->
                ticket++
                val owner=ChatFiles.scope(this)
                if(owner.isNotBlank())PhoneSync.set(this,owner,false)
                OfflineGrant.invalidated?.invoke(null)
                ChatFiles.sweepPreviews(this,true)
                val jar=android.webkit.CookieManager.getInstance()
                jar.removeAllCookies {
                    jar.flush()
                    if(!isDestroyed)reset()
                }
                reset()
            }.show()
    }
    override fun onNewIntent(intent:Intent){
        super.onNewIntent(intent)
        startPath=intent.getStringExtra("path")
        if(authorized())show("")
    }
    override fun onCreate(state:Bundle?) {
        super.onCreate(state)
        startPath=intent.getStringExtra("path")
        val root=LinearLayout(this).apply {
            orientation=LinearLayout.VERTICAL
            setBackgroundColor(Color.rgb(248,244,241))
            setOnApplyWindowInsetsListener { view,w ->
                if(android.os.Build.VERSION.SDK_INT>=30){
                    val b=w.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
                    view.setPadding(b.left,b.top,b.right,b.bottom)
                }else{
                    @Suppress("DEPRECATION")
                    view.setPadding(w.systemWindowInsetLeft,w.systemWindowInsetTop,w.systemWindowInsetRight,w.systemWindowInsetBottom)
                };w
            }
        }
        val top=LinearLayout(this).apply {
            gravity=android.view.Gravity.CENTER_VERTICAL
            background=GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT,intArrayOf(accent,Color.rgb(175,77,51)))
            setPadding(dp(18),dp(12),dp(10),dp(12))
        }
        heading=label("Business OS",20f,Color.WHITE).apply {
            maxLines=2
            ellipsize=android.text.TextUtils.TruncateAt.END
            setOnClickListener { show("") }
        }
        top.addView(heading,LinearLayout.LayoutParams(0,-2,1f))
        top.addView(label("⋮",26f,Color.WHITE).apply {
            contentDescription="More"
            gravity=android.view.Gravity.CENTER
            setOnClickListener { tools() }
        },dp(44),dp(48))
        root.addView(top)
        val toolbar=LinearLayout(this).apply {
            gravity=android.view.Gravity.CENTER_VERTICAL
            setPadding(dp(14),dp(12),dp(14),dp(12))
        }
        toolbar.addView(label("Search business records",15f,Color.DKGRAY).apply {
            background=GradientDrawable().apply {setColor(Color.WHITE);cornerRadius=dp(13).toFloat()}
            setPadding(dp(15),dp(14),dp(8),dp(14));setOnClickListener {search()}
        },LinearLayout.LayoutParams(0,-2,1f))
        status=label("Syncing…",12f,accent).apply {
            setPadding(dp(10),dp(12),dp(4),dp(12));setOnClickListener { sync() }
        }
        toolbar.addView(status)
        root.addView(toolbar)
        list=LinearLayout(this).apply { orientation=LinearLayout.VERTICAL;setPadding(dp(14),0,dp(14),dp(16)) }
        scroll=ScrollView(this).apply { addView(list) }
        root.addView(scroll,LinearLayout.LayoutParams(-1,0,1f))
        tabs=LinearLayout(this).apply {setBackgroundColor(Color.WHITE)}
        root.addView(tabs)
        setContentView(root)
        onBackPressedDispatcher.addCallback(this,object:OnBackPressedCallback(true){
            override fun handleOnBackPressed() { if(section.isEmpty())finish() else show("") }
        })
    }
    override fun onResume(){
        super.onResume()
        resumed=true
        Edits.listener={refresh->pendingEdits(refresh)}
        pendingEdits(false)
        sync()
        connectivity.registerDefaultNetworkCallback(onConnected)
        if (updates.supported) updates.check(false)
    }
    override fun onDestroy() {
        login.close()
        updateScope.cancel()
        super.onDestroy()
    }
    override fun onPause(){
        resumed=false
        if(stockOriginal!=null){stockOriginal=null;dialog?.dismiss()}
        if(inspectionOriginal!=null){inspectionOriginal=null;dialog?.dismiss()}
        if(snagOriginal!=null){snagOriginal=null;dialog?.dismiss()}
        if(structureInspection!=null){structureInspection=null;dialog?.dismiss()}
        if(planInspection!=null){planInspection=null;dialog?.dismiss()}
        if(handoverInspection!=null){handoverInspection=null;dialog?.dismiss()}
        Edits.listener=null
        connectivity.unregisterNetworkCallback(onConnected)
        ticket++
        super.onPause()
    }
    private lateinit var tabs:LinearLayout
    private fun tools(){
        val menu=data.optJSONArray("menu")
        val active=(0 until (menu?.length() ?: 0)).map {menu!!.getJSONObject(it)}.find{it.getString("label")==section}
        val actions=linkedMapOf<String,()->Unit>()
        if (authorized()) actions["Dashboard"] = { destination("/dashboard") }
        actions["Sync now"]={sync()}
        if (updates.supported) actions[updates.label] = { updates.check(true) }
        if(section.isNotBlank()){
            val current=section
            val scope=data.getString("scope")
            actions["Private note"]={note(scope,current)}
            if(current=="WhatsApp")actions["Pending messages"]={pending(scope)}
        }
        active?.optJSONArray("children")?.let {children->
            for(i in 0 until children.length()){
                val child=children.getJSONObject(i)
                actions[child.getString("label")]={destination(child.getString("href"))}
            }
        }
        val owner=ChatFiles.scope(this)
        if(owner.isNotBlank())actions["Sync settings"]={syncChoice(owner)}
        if(session.isNotEmpty())actions["Sign out"]={signOut()}
        dialog=AlertDialog.Builder(this).setItems(actions.keys.toTypedArray()){_,i->actions.values.elementAt(i).invoke()}.show()
    }
    private fun navigate(name:String){
        if(name=="WhatsApp"){
            val lines=data.optJSONObject("records")?.optJSONArray("WhatsApp")
            val saved=getSharedPreferences("workspace_resume",MODE_PRIVATE).getString("connection",null)
            val line=lines?.let { rows->(0 until rows.length()).map{rows.getJSONObject(it).getString("connection")}.firstOrNull{it==saved||rows.length()==1} }
            if(line!=null){
                startActivity(Intent(this,NativeChatsActivity::class.java).putExtra("connection",line))
                return
            }
        }
        show(name)
    }
    private fun navigation(modules:List<JSONObject>){
        tabs.removeAllViews()
        for((target,title) in listOf("" to "Home","WhatsApp" to "Chats","Leads" to "Leads","Projects" to "Projects","Finance" to "Finance")){
            if(target.isNotBlank()&&modules.none{it.optString("label")==target})continue
            tabs.addView(label(title,13f,if(target==section)accent else Color.DKGRAY).apply {
                gravity=android.view.Gravity.CENTER
                if(target==section)setTypeface(null,Typeface.BOLD)
                setOnClickListener {navigate(target)}
            },LinearLayout.LayoutParams(0,dp(56),1f))
        }
    }
    private fun sync(){
        val id=++ticket
        val before=LocalWork.session(this)
        if(session!=before){if(data.has("menu"))reset();session=before}
        if(before.isBlank()){reset();return}
        val scope=ChatFiles.scope(this)
        if(scope.isBlank()){
            status.text="Verifying…"
            Edits.network.execute {
                val identified=runCatching { NativeCallApi(applicationContext,"").identify() }
                runOnUiThread {
                    if(ticket!=id || !resumed || isDestroyed)return@runOnUiThread
                    val owner=ChatFiles.scope(this)
                    if(identified.getOrNull()==owner && owner.isNotBlank()){
                        session=LocalWork.session(this)
                        if(PhoneSync.enabled(this,owner))sync() else { reset();syncChoice(owner) }
                    } else { reset(); status.text="Retry" }
                }
            }
            return
        }
        if (!PhoneSync.enabled(this,scope)){reset();return}
        if(data.has("menu") && !authorized()) reset()
        status.text="Syncing…"
        LocalWork.io.execute {
            if(before.isNotEmpty()){
                val cached=runCatching { LocalWork.read(this,"snapshot") }.getOrNull()
                if(cached!=null && cached.has("menu") && System.currentTimeMillis()-cached.optLong("time") in 0L until 86400000L && cached.optString("session")==before && cached.optString("scope")==ChatFiles.scope(this) && ChatFiles.scope(this).isNotEmpty()) {
                    runOnUiThread { if(ticket==id && !isDestroyed && LocalWork.session(this)==before && cached.optString("scope")==ChatFiles.scope(this)){ data=cached;show(section);status.text="Syncing…" } }
                }
            }
            // Enqueue the phone snapshot first, even if the network fails immediately.
            refreshWorkspace(id,before)
        }
    }
    private fun refreshWorkspace(id:Int,before:String){
        Thread {
            val response=runCatching { NativeCallApi(this,"").workspace().also { it.getJSONArray("menu");it.getString("scope") } }
            runOnUiThread {
                if(ticket!=id || isDestroyed)return@runOnUiThread
                session=LocalWork.session(this)
                response.onSuccess { result ->
                    if(session.isBlank()||session!=before){reset();return@onSuccess}
                    if(data.optString("scope")!=result.optString("scope"))reset()
                    ChatFiles.bind(applicationContext,result.getString("scope"))
                    val lines=result.getJSONObject("records").optJSONArray("WhatsApp")
                    if(lines!=null)for(i in 0 until lines.length()){
                        ChatSync.start(applicationContext,result.getString("scope"),lines.getJSONObject(i).optString("connection"))
                    }
                    val unavailable=result.optJSONArray("unavailable")?:JSONArray()
                    // Transient errors must never renew a stale editor's data or access.
                    if(!PhoneSync.enabled(this,result.getString("scope"))){reset();return@onSuccess}
                    data=result.put("session",session).put("time",System.currentTimeMillis())
                    val owner=result.getString("scope")
                    val prefs=getSharedPreferences("mobile_identity",MODE_PRIVATE)
                    val menu=LocalWork.digest(result.getJSONArray("menu").toString())
                    val previous=prefs.getString("menu",null)
                    val historyKey=EditorLineage.preference(owner)
                    val history=EditorLineage.collect(owner,previous,menu,prefs.all.keys,
                        prefs.getStringSet(historyKey,emptySet()).orEmpty())
                    prefs.edit().putStringSet(historyKey,history).putString("menu",menu).apply()
                    if(previous!=null && previous!=menu) {
                        dialog?.dismiss()
                        OfflineGrant.invalidated?.invoke(null)
                    }
                    LocalWork.io.execute { runCatching { EditorLineage.capture(applicationContext,owner,history) } }
                    show(section)
                    if(mine().any { !it.has("error") }) {
                        Edits.schedule(this)
                        Edits.network.execute { runCatching { Edits.drain(applicationContext){true} } }
                    }
                    status.text=if(unavailable.length()>0)"Retry sync" else "Synced"
                    LocalWork.io.execute {
                        runCatching {
                            if(before==LocalWork.session(this) && ChatFiles.scope(this)==owner && PhoneSync.enabled(this,owner)){
                                LocalWork.save(this,"snapshot",result)
                                NativeRefresh.schedule(applicationContext, owner, menu)
                            }
                            LocalWork.queueIO.execute { runCatching { if(LocalWork.queue(this).length()>0) LocalWork.schedule(this) } }
                        }.onFailure { runOnUiThread { if(ticket==id)status.text="Storage full" } }
                    }
                }.onFailure { e ->
                    val denied=e is NativeCallApi.Failure && e.status in listOf(401,403)
                    if(denied || session!=before || before.isEmpty())reset()
                    if(denied)LocalWork.io.execute { runCatching { LocalWork.save(this,"snapshot",JSONObject()) } }
                    status.text=if(data.has("menu")) "Sync paused" else "Retry"
                    if(!data.has("menu") && list.childCount==0) reset()
                }
            }
        }.start()
    }
    private fun reset(){
        dialog?.dismiss()
        data=JSONObject();section="";heading.text="Business OS";list.removeAllViews();tabs.removeAllViews()
        status.text="Retry"
        val owner=ChatFiles.scope(this)
        if(owner.isNotBlank() && !PhoneSync.enabled(this,owner)){
            card("Enable sync","Load your authorized records on this phone"){syncChoice(owner)}
        }
        card("Sign in","Work email or Google"){login.show { if(resumed)sync() }}

    }
    private fun reviewDrafts(name:String) {
        if(!authorized() || name !in DraftReview.supported)return
        val entries=mutableListOf<DraftReview.Entry>()
        fun include(item:JSONObject,pending:Boolean) {
            if(item.optString("kind")!="draft" || item.optString("section")!=name)return
            val fields=item.optJSONObject("fields")?:return
            entries.add(DraftReview.Entry(item.optString("id"),
                fields.keys().asSequence().associateWith { fields.optString(it) },pending))
        }
        val drafts=data.optJSONArray("drafts")?:JSONArray()
        for(i in 0 until drafts.length())drafts.optJSONObject(i)?.let { include(it,false) }
        mine().forEach { it.optJSONObject("body")?.let { body->include(body,true) } }
        val owner=data.optString("scope")
        for(sheet in DraftReview.sheets(name,entries)){
            card(sheet.title+" · "+sheet.rows.size+" drafts",sheet.footer+" · Review") {
                if(!authorized() || owner!=ChatFiles.scope(this))return@card
                val preview=LinearLayout(this).apply {
                    orientation=LinearLayout.VERTICAL
                    setPadding(dp(20),dp(12),dp(20),dp(16))
                    sheet.rows.forEach { (key,value)->
                        addView(label(key,16f,ink))
                        addView(label(value,14f,Color.DKGRAY).apply {setPadding(0,0,0,dp(14))})
                    }
                    addView(label(sheet.footer,16f,accent))
                }
                dialog=AlertDialog.Builder(this).setTitle(sheet.title)
                    .setView(ScrollView(this).apply { addView(preview) })
                    .setNegativeButton("Close",null)
                    .setPositiveButton("Print / PDF"){_,_->
                        if(authorized() && owner==ChatFiles.scope(this))
                            DraftPrint(this).show(name+" · "+sheet.title,sheet.rows+("Summary" to sheet.footer),owner)
                    }.show()
            }
        }
    }
    private fun show(name:String){
        val menu=data.optJSONArray("menu") ?: return
        if(!authorized()){reset();return}
        val modules=(0 until menu.length()).map { menu.getJSONObject(it) }
        val selected=startPath?.let { path ->
            val links=modules.flatMap { item->
                val label=item.getString("label")
                val children=item.optJSONArray("children")?:JSONArray()
                listOf(label to item.getString("href"))+(0 until children.length()).map {
                    label to children.getJSONObject(it).getString("href")
                }
            }
            OfflineRoutes.sectionFor(path,links)
        }
        startPath=null
        val module=modules.find { it.getString("label")== (selected?:name) }
        if(section!=name)scroll.scrollTo(0,0)
        section=module?.getString("label").orEmpty()
        list.removeAllViews()
        navigation(modules)
        heading.text=if(module==null)data.optString("company") else "‹  $section"
        val records=data.getJSONObject("records")
        if(module==null) {
            val changes=mine()
            if(changes.isNotEmpty()){
                card("Changes on this phone", "Tap a change to review · sign-out clears pending edits")
                changes.forEach { pendingCard(it) }
            }
            for(m in modules){
                val title=m.getString("label")
                val rows=records.optJSONArray(title)
                val detail=when(title){
                    "Dashboard"->"Business overview"
                    "WhatsApp"->"Chats and calls"
                    "BOQ & Estimating"->"Construction and interiors"
                    else->rows?.let{it.optJSONObject(0)?.optString("title").orEmpty()}.orEmpty()
                }
                card(title,detail){navigate(title)}
                val screen = m.optString("href")
                val key = NativeDashboardPolicy.module(screen)
                if (key != null && NativeDashboardActivity.available(this) &&
                    ModuleRuntime.module(android.net.Uri.parse(screen), true) == key) {
                    card("Open $title", "On this phone") { destination(screen) }
                }
                if (NativeDirectoryActivity.available(this)) {
                    val target = m.optString("href")
                    val native = NativeDirectoryPolicy.module(target)
                    if (native != null && ModuleRuntime.module(android.net.Uri.parse(target), true) == native) {
                        card("Open $title directory", "Search synced records") {
                            startActivity(Intent(this, NativeDirectoryActivity::class.java)
                                .putExtra("nativeRoute", target))
                        }
                    }
                }
            }
            return
        }
        val scope=data.getString("scope")
        val current=section
        val children=module.optJSONArray("children")?:JSONArray()
        val sections=listOf(current)+(0 until children.length()).map{children.getJSONObject(it).getString("label")}
        mine().filter { it.getJSONObject("body").optString("section") in sections }.forEach { pendingCard(it) }
        val drafts=data.optJSONArray("drafts")
        if(!data.optBoolean("draftsAvailable"))card("Cloud drafts unavailable","Tap refresh to try again")
        fun draftCards(label:String){
            val names=fieldsFor(label)
            if(names.isEmpty())return
            if(label!="WhatsApp")card("New $label draft","Private · syncs to your account"){newDraft(label)}
            reviewDrafts(label)
            if(drafts!=null)for(i in 0 until drafts.length()){
                val draft=drafts.getJSONObject(i)
                if(draft.optString("section")==label && pendingFor(draft)==null)
                    card(draft.getJSONObject("fields").optString(names.first()),"Cloud draft · edit"){editor(draft)}
            }
        }
        draftCards(current)
        fun rows(label:String){
            val unavailable=data.optJSONArray("unavailable") ?: JSONArray()
            if((0 until unavailable.length()).any { unavailable.optString(it)==label })card("Unable to load $label")
            val items=records.optJSONArray(label) ?: return
            if(items.length()==0)card("No recent records")
            for(i in 0 until items.length()){
                val row=items.getJSONObject(i)
                if(row.has("connection"))card(row.optString("title"),"Open chats"){
                    getSharedPreferences("workspace_resume",MODE_PRIVATE).edit().putString("connection",row.getString("connection")).apply()
                    startActivity(Intent(this,NativeChatsActivity::class.java).putExtra("connection",row.getString("connection")))
                } else if(row.has("edit")){
                    val edit=row.getJSONObject("edit")
                    val hint=when {
                        pendingFor(edit)!=null -> "Review pending edit"
                        edit.optString("kind")=="websites" -> "Edit site details · draft only"
                        edit.optString("kind")=="invoices" -> "Edit draft invoice"
                        edit.optString("kind")=="quotation_revisions" -> "Edit quote dates and notes"
                        edit.optString("kind")=="interior_cutlist_projects" && edit.getJSONObject("fields").has("customer_name") -> "Edit cutlist"
                        edit.optString("kind").endsWith("_projects") || edit.optString("kind")=="construction_boq_documents" -> "Rename"
                        else -> "Edit"
                    }
                    card(row.optString("title"),row.optString("detail")+" · "+hint){editor(edit)}
                } else card(row.optString("title"),row.optString("detail"))
            }
        }
        rows(section)
        module.optJSONArray("children")?.let { children ->
            for(i in 0 until children.length()){
                val child=children.getJSONObject(i)
                if(records.has(child.getString("label")))list.addView(label(child.getString("label"),18f,accent).apply{setPadding(dp(4),dp(12),0,dp(12))})
                draftCards(child.getString("label"))
                rows(child.getString("label"))
            }
        }
        if(current=="WhatsApp")card("Pending messages"){pending(scope)}
    }
    private var edits=JSONObject()
    private fun pendingEdits(refresh:Boolean){
        LocalWork.io.execute {
            val result=runCatching { Edits.read(this) }
            runOnUiThread {
                if(!resumed || isDestroyed)return@runOnUiThread
                result.onSuccess { edits=it;show(section) }.onFailure { toast("Unable to read pending edits") }
                if(refresh)sync()
            }
        }
    }
    private fun mine():List<JSONObject> {
        val scope=data.optString("scope")
        return edits.keys().asSequence().map { edits.getJSONObject(it) }
            .filter { it.getJSONObject("body").getString("scope")==scope }.toList()
    }
    private fun pendingFor(edit:JSONObject)=edits.optJSONObject(data.optString("scope")+":"+Edits.key(edit))
    private fun fieldsFor(sectionName:String):List<String>{
        val names=data.optJSONObject("draftTemplates")?.optJSONArray(sectionName) ?: return emptyList()
        return (0 until names.length()).map { names.getString(it) }
    }
    private fun newDraft(name:String){
        val fields=JSONObject()
        fieldsFor(name).forEach { fields.put(it,"") }
        editor(JSONObject().put("id",java.util.UUID.randomUUID().toString()).put("section",name)
            .put("kind","draft").put("fields",fields).put("version",0))
    }
    private fun cloudVersion(body:JSONObject):JSONObject? {
        val drafts=data.optJSONArray("drafts")
        val rows=data.optJSONObject("records")?.optJSONArray(body.getString("section"))
        val draft=body.getString("kind")=="draft"
        val items=(if(draft)drafts else rows) ?: return null
        for(i in 0 until items.length()){
            val row=items.getJSONObject(i)
            val edit=if(draft)row else (row.optJSONObject("edit")?:continue)
            if(Edits.key(edit)==Edits.key(body))return edit
        }
        return null
    }
    private fun editor(original:JSONObject){
        if(!authorized())return reset()
        val scope=data.getString("scope")
        val pending=pendingFor(original)
        val edit=pending?.getJSONObject("body")?:original
        if(OperationStockCommands.legacyEdit(edit.optString("kind"))){inspectLegacyStock(edit);return}
        if(OperationInspectionCommands.legacyEdit(edit.optString("kind"))){inspectLegacyInspection(edit);return}
        if(OperationSnagCommands.legacyEdit(edit.optString("kind"))){inspectLegacySnag(edit);return}
        if(OperationStructureCommands.legacyEdit(edit.optString("kind"))){inspectLegacyStructure(edit);return}
        if(OperationPlanCommands.legacyEdit(edit.optString("kind"))){inspectLegacyPlan(edit);return}
        if(OperationHandoverCommands.legacyEdit(edit.optString("kind"))){inspectLegacyHandover(edit);return}
        val module=edit.getString("section")
        val draft=edit.getString("kind")=="draft"
        val fields=edit.getJSONObject("fields")
        val keys=if(draft)fieldsFor(module) else fields.keys().asSequence().toList()
        if(keys.isEmpty())return toast("Refresh to load this form")
        val latest=cloudVersion(edit)
        val conflict=pending!=null && latest!=null && latest.getInt("version")!=edit.getInt("version")
        val form=LinearLayout(this).apply { orientation=LinearLayout.VERTICAL;setPadding(dp(20),dp(12),dp(20),dp(8)) }
        form.addView(label(when {
            draft -> "Private cloud draft · no transaction or message will be sent"
            edit.optString("kind")=="websites" -> "Syncs site details to Website Studio. Publish online when ready."
            edit.optString("kind")=="invoices" -> "Tap a line to edit. Totals and taxes recalculate on sync. This does not issue an invoice."
            edit.optString("kind")=="quotation_revisions" -> "Changes sync to your quotation draft. The payment plan and terms stay unchanged."
            edit.optString("kind")=="interior_cutlist_projects" && fields.has("customer_name") -> "Edit project details and the first 30 panels. Review machining before cutting."
            else -> "Changes save on this phone and sync automatically"
        },14f,accent))
        if(conflict)form.addView(label("The cloud copy changed. Compare each field before replacing it.",15f,accent))
        val inputs=linkedMapOf<String,EditText>()
        val grouped=Regex("^(line|panel)_([0-9]+)_(.+)$")
        val groups=keys.groupBy { key ->
            val match=grouped.matchEntire(key)
            if(match==null)"" else match.groupValues[1]+"_"+match.groupValues[2]
        }
        val expanded=mutableSetOf<String>()
        fun display(key:String)=key.replace('_',' ').replaceFirstChar { it.uppercase() }
        fun renderFields(parent:LinearLayout,groupKeys:List<String>){
            for(key in groupKeys){
                val shortKey=grouped.matchEntire(key)?.groupValues?.get(3)?:key
                parent.addView(label(display(shortKey),14f).apply { setPadding(0,dp(14),0,0) })
                if(conflict)parent.addView(label("Cloud · "+latest!!.getJSONObject("fields").optString(key),13f,accent))
                val input=EditText(this).apply {
                    setTextColor(ink)
                    if(shortKey.lowercase() in setOf("unit_rate","quantity","discount","validity_days","rate","amount","unit price")){
                        inputType=android.text.InputType.TYPE_CLASS_NUMBER or android.text.InputType.TYPE_NUMBER_FLAG_DECIMAL
                    }
                    if(shortKey in setOf("issue_date","due_date","valid_until")){
                        hint="YYYY-MM-DD"
                        setOnClickListener {
                            val seed=runCatching { java.time.LocalDate.parse(text.toString()) }.getOrElse { java.time.LocalDate.now() }
                            android.app.DatePickerDialog(this@WorkspaceActivity,{ _,year,month,day ->
                                setText(java.time.LocalDate.of(year,month+1,day).toString())
                            },seed.year,seed.monthValue-1,seed.dayOfMonth).show()
                        }
                    }
                    setText(fields.optString(key))
                    minLines=if(shortKey.lowercase().endsWith("notes") || shortKey in setOf("details","message","description","content","terms"))3 else 1
                }
                inputs[key]=input
                parent.addView(input)
            }
        }
        for((group,groupKeys) in groups){
            if(group.isEmpty()){renderFields(form,groupKeys);continue}
            val line=group.startsWith("line_")
            val caption=if(line)fields.optString(group+"_description") else listOf(fields.optString(group+"_item"),fields.optString(group+"_panel")).joinToString(" · ")
            val toggle=Button(this).apply {
                isAllCaps=false
                text=display(group)+" · "+caption.take(72)
                setTextColor(accent)
            }
            val panel=LinearLayout(this).apply { orientation=LinearLayout.VERTICAL;visibility=android.view.View.GONE }
            toggle.setOnClickListener {
                if(expanded.add(group))renderFields(panel,groupKeys)
                panel.visibility=if(panel.visibility==android.view.View.GONE)android.view.View.VISIBLE else android.view.View.GONE
            }
            form.addView(toggle);form.addView(panel)
            if(line && fields.has(group+"_quantity")){
                val amount=label("",14f,accent)
                fun calculate(){
                    fun value(suffix:String):java.math.BigDecimal? {
                        val k=group+"_"+suffix
                        val raw=inputs[k]?.text?.toString()?:fields.optString(k)
                        return raw.takeIf { it.matches(Regex("[0-9]{1,18}([.][0-9]{1,6})?")) }?.toBigDecimalOrNull()
                    }
                    val qty=value("quantity")
                    val price=value("unit_rate")
                    val discount=value("discount")
                    amount.text=if(qty==null||price==null||discount==null)"Check quantity, rate and discount"
                        else "Line estimate · "+(qty*price-discount).stripTrailingZeros().toPlainString()+" before tax adjustment"
                }
                calculate()
                form.addView(amount)
                toggle.setOnClickListener {
                    if(expanded.add(group)){
                        renderFields(panel,groupKeys)
                        groupKeys.forEach { key->inputs[key]?.doAfterTextChanged { calculate() } }
                    }
                    panel.visibility=if(panel.visibility==android.view.View.GONE)android.view.View.VISIBLE else android.view.View.GONE
                }
            }
        }
        val quantity=inputs["Quantity"]
        val rate=inputs["Rate"]?:inputs["Unit price"]
        if(quantity!=null && rate!=null){
            val estimate=label("",16f,accent)
            fun displayEstimate(){
                val amount=NativeEstimate.value(quantity.text.toString(),rate.text.toString())
                estimate.text=if(amount==null)"Enter valid quantity and rate" else "Estimated amount · ₹$amount before taxes"
            }
            quantity.doAfterTextChanged { displayEstimate() }
            rate.doAfterTextChanged { displayEstimate() }
            displayEstimate()
            form.addView(estimate)
        }
        form.addView(Button(this).apply {
            text="Print draft / Save PDF"
            setOnClickListener {
                if(authorized() && scope==ChatFiles.scope(this@WorkspaceActivity)) {
                    val printable=keys.map { key->display(key) to (inputs[key]?.text?.toString()?:fields.optString(key)) }
                    DraftPrint(this@WorkspaceActivity).show(module,printable,scope)
                }
            }
        })
        val builder=AlertDialog.Builder(this).setTitle(if(draft)"$module draft" else "Edit $module")
            .setView(ScrollView(this).apply { addView(form) }).setNegativeButton("Cancel",null)
            .setPositiveButton(if(conflict)"Replace cloud copy" else "Save & sync",null)
        if(pending!=null)builder.setNeutralButton("Discard",null)
        val d=builder.show()
        dialog=d
        fun commit(remove:Boolean){
            if(!authorized() || scope!=data.optString("scope") || session!=LocalWork.session(this))return toast("Please refresh your session")
            val updated=JSONObject(edit.toString())
            if(!remove){
                val values=JSONObject(fields.toString())
                inputs.forEach { (key,input)->values.put(key,input.text.toString()) }
                if(edit.optString("kind")=="interior_cutlist_projects"){
                    for(k in keys.filter { it.startsWith("panel_") && it.endsWith("_quantity") }){
                        val count=values.optString(k)
                        if(!count.matches(Regex("[1-9][0-9]{0,4}")) || count.toInt()>10000)
                            return toast(display(k)+" must be a whole number from 1 to 10,000")
                    }
                }
                if(draft && values.optString(keys.first()).isBlank())return toast("Enter "+keys.first())
                if(keys.any { values.getString(it).length>4000 })return toast("Maximum 4000 characters per field")
                updated.put("fields",values)
                if(conflict){
                    if(groups.keys.any { it.isNotEmpty() })return toast("Line items changed. Review the cloud document before reapplying edits.")
                    updated.put("version",latest!!.getInt("version"))
                }
            }
            d.getButton(-1).isEnabled=false
            LocalWork.io.execute {
                val result=runCatching { Edits.change(applicationContext,scope,updated,remove) }
                runOnUiThread {
                    if(result.isSuccess){d.dismiss();toast(if(remove)"Pending edit removed" else "Saved on phone · sync pending")}
                    else { d.getButton(-1).isEnabled=true;toast("Storage unavailable · edit not saved") }
                }
            }
        }
        d.getButton(-1).setOnClickListener { commit(false) }
        if(pending!=null)d.getButton(-3).setOnClickListener {
            AlertDialog.Builder(this).setMessage("Discard the local change? This cannot undo an upload already in progress.")
                .setNegativeButton("Keep",null).setPositiveButton("Discard"){_,_->commit(true)}.show()
        }
    }
    private fun inspectLegacyStock(edit:JSONObject){
        val owner=data.optString("scope");val key=owner+":"+Edits.key(edit)
        LocalWork.io.execute {
            val result=runCatching {OperationStockLegacyEdits.inspect(applicationContext,owner,key)}
            runOnUiThread {
                if(!resumed || isDestroyed || ChatFiles.scope(this)!=owner)return@runOnUiThread
                val proof=result.getOrNull()?:return@runOnUiThread toast("Original stock movement retained. Its current inventory scope must be verified before inspection.")
                if(LocalWork.session(this)!=proof.session || System.currentTimeMillis()>=proof.expires || getSharedPreferences("mobile_identity",MODE_PRIVATE).getString("menu",null)!=proof.menu)return@runOnUiThread
                stockOriginal=proof
                val original=proof.original
                dialog=AlertDialog.Builder(this).setTitle("Earlier stock movement · read-only")
                    .setMessage("Stored legacy evidence · outcome unconfirmed. This copy cannot be submitted, removed or converted to a new receipt.\n\n"+
                        "Scope: "+(proof.project?:"Company")+"\nKind: "+original.kind+"\nSaved identity: "+original.id+"\nOriginal token: "+original.token+
                        "\nStored status: "+original.raw.optString("error","No legacy acknowledgement stored")+"\n\nOriginal payload:\n"+original.payload)
                    .setNegativeButton("Close",null).show().also {view->view.setOnDismissListener {if(stockOriginal===proof)stockOriginal=null}}
                guardLegacyStock(proof)
            }
        }
    }
    private fun inspectLegacyInspection(edit:JSONObject){
        val owner=data.optString("scope");val key=owner+":"+Edits.key(edit)
        LocalWork.io.execute {
            val result=runCatching {OperationInspectionLegacyEdits.inspect(applicationContext,owner,key)}
            runOnUiThread {
                if(!resumed || isDestroyed || ChatFiles.scope(this)!=owner)return@runOnUiThread
                val proof=result.getOrNull()?:return@runOnUiThread toast("Original inspection retained. Its current project access must be verified before inspection.")
                if(LocalWork.session(this)!=proof.session || System.currentTimeMillis()>=proof.expires || getSharedPreferences("mobile_identity",MODE_PRIVATE).getString("menu",null)!=proof.menu)return@runOnUiThread
                inspectionOriginal=proof
                val original=proof.original
                dialog=AlertDialog.Builder(this).setTitle("Earlier inspection · read-only")
                    .setMessage("Stored legacy evidence · outcome unconfirmed. This copy cannot be submitted, removed or converted to a new receipt.\n\n"+
                        "Project: "+proof.project+"\nKind: "+original.kind+"\nSaved identity: "+original.id+"\nOriginal token: "+original.token+
                        "\nStored status: "+original.raw.optString("error","No legacy acknowledgement stored")+"\n\nOriginal payload:\n"+original.payload)
                    .setNegativeButton("Close",null).show().also {view->view.setOnDismissListener {if(inspectionOriginal===proof)inspectionOriginal=null}}
                guardLegacyInspection(proof)
            }
        }
    }
    private fun inspectLegacySnag(edit:JSONObject){
        val owner=data.optString("scope");val key=owner+":"+Edits.key(edit)
        LocalWork.io.execute {
            val result=runCatching {OperationSnagLegacyEdits.inspect(applicationContext,owner,key)}
            runOnUiThread {
                if(!resumed || isDestroyed || ChatFiles.scope(this)!=owner)return@runOnUiThread
                val proof=result.getOrNull()?:return@runOnUiThread toast("Original snag retained. Its current project access must be verified before inspection.")
                if(LocalWork.session(this)!=proof.session || System.currentTimeMillis()>=proof.expires || getSharedPreferences("mobile_identity",MODE_PRIVATE).getString("menu",null)!=proof.menu)return@runOnUiThread
                snagOriginal=proof
                val original=proof.original
                dialog=AlertDialog.Builder(this).setTitle("Earlier snag · read-only")
                    .setMessage("Stored legacy evidence · outcome unconfirmed. This copy cannot be submitted, removed or converted to a new receipt.\n\n"+
                        "Project: "+proof.project+"\nKind: "+original.kind+"\nSaved identity: "+original.id+"\nOriginal token: "+original.token+
                        "\nStored status: "+original.raw.optString("error","No legacy acknowledgement stored")+"\n\nOriginal payload:\n"+original.payload)
                    .setNegativeButton("Close",null).show().also {view->view.setOnDismissListener {if(snagOriginal===proof)snagOriginal=null}}
                guardLegacySnag(proof)
            }
        }
    }
    private fun inspectLegacyStructure(edit:JSONObject){
        val owner=data.optString("scope");val key=owner+":"+Edits.key(edit)
        LocalWork.io.execute {
            val result=runCatching {OperationStructureLegacyEdits.inspect(applicationContext,owner,key)}
            runOnUiThread {
                if(!resumed || isDestroyed || ChatFiles.scope(this)!=owner)return@runOnUiThread
                val proof=result.getOrNull()?:return@runOnUiThread toast("Original structure retained. Its current project access must be verified before inspection.")
                if(LocalWork.session(this)!=proof.session || System.currentTimeMillis()>=proof.expires || getSharedPreferences("mobile_identity",MODE_PRIVATE).getString("menu",null)!=proof.menu)return@runOnUiThread
                structureInspection=proof
                val original=proof.original
                dialog=AlertDialog.Builder(this).setTitle("Earlier structure · read-only")
                    .setMessage("Stored legacy evidence · outcome unconfirmed. This copy cannot be submitted, removed or converted to a new receipt.\n\n"+
                        "Project: "+proof.project+"\nKind: "+original.kind+"\nSaved identity: "+original.id+"\nOriginal token: "+original.token+
                        "\nStored status: "+original.raw.optString("error","No legacy acknowledgement stored")+"\n\nOriginal payload:\n"+original.payload)
                    .setNegativeButton("Close",null).show().also {view->view.setOnDismissListener {if(structureInspection===proof)structureInspection=null}}
                guardLegacyStructure(proof)
            }
        }
    }
    private fun inspectLegacyPlan(edit:JSONObject){
        val owner=data.optString("scope");val key=owner+":"+Edits.key(edit)
        LocalWork.io.execute {
            val result=runCatching {OperationPlanLegacyEdits.inspect(applicationContext,owner,key)}
            runOnUiThread {
                if(!resumed || isDestroyed || ChatFiles.scope(this)!=owner)return@runOnUiThread
                val proof=result.getOrNull()?:return@runOnUiThread toast("Original plan retained. Its current project access must be verified before inspection.")
                if(LocalWork.session(this)!=proof.session || System.currentTimeMillis()>=proof.expires || getSharedPreferences("mobile_identity",MODE_PRIVATE).getString("menu",null)!=proof.menu)return@runOnUiThread
                planInspection=proof
                val original=proof.original
                dialog=AlertDialog.Builder(this).setTitle("Earlier plan · read-only")
                    .setMessage("Stored legacy evidence · outcome unconfirmed. This copy cannot be submitted, removed or converted to a new receipt.\n\n"+
                        "Project: "+proof.project+"\nKind: "+original.kind+"\nSaved identity: "+original.id+"\nOriginal token: "+original.token+
                        "\nStored status: "+original.raw.optString("error","No legacy acknowledgement stored")+"\n\nOriginal payload:\n"+original.payload)
                    .setNegativeButton("Close",null).show().also {view->view.setOnDismissListener {if(planInspection===proof)planInspection=null}}
                guardLegacyPlan(proof)
            }
        }
    }
    private fun inspectLegacyHandover(edit:JSONObject){
        val owner=data.optString("scope");val key=owner+":"+Edits.key(edit)
        LocalWork.io.execute {
            val result=runCatching {OperationHandoverLegacyEdits.inspect(applicationContext,owner,key)}
            runOnUiThread {
                if(!resumed || isDestroyed || ChatFiles.scope(this)!=owner)return@runOnUiThread
                val proof=result.getOrNull()?:return@runOnUiThread toast("Original handover retained. Its current project access must be verified before inspection.")
                if(LocalWork.session(this)!=proof.session || System.currentTimeMillis()>=proof.expires || getSharedPreferences("mobile_identity",MODE_PRIVATE).getString("menu",null)!=proof.menu)return@runOnUiThread
                handoverInspection=proof
                val original=proof.original
                dialog=AlertDialog.Builder(this).setTitle("Earlier handover · read-only")
                    .setMessage("Stored legacy evidence · outcome unconfirmed. This copy cannot be submitted, removed or converted to a new receipt.\n\n"+
                        "Project: "+proof.project+"\nKind: "+original.kind+"\nSaved identity: "+original.id+"\nOriginal token: "+original.token+
                        "\nStored status: "+original.raw.optString("error","No legacy acknowledgement stored")+"\n\nOriginal payload:\n"+original.payload)
                    .setNegativeButton("Close",null).show().also {view->view.setOnDismissListener {if(handoverInspection===proof)handoverInspection=null}}
                guardLegacyHandover(proof)
            }
        }
    }
    private fun guardLegacyStock(proof:OperationStockLegacyEdits.Inspection){
        list.postDelayed({
            if(resumed && stockOriginal===proof)LocalWork.io.execute {
                val allowed=OperationStockLegacyEdits.current(applicationContext,proof)
                runOnUiThread {
                    if(stockOriginal===proof) {
                        if(!resumed || !allowed){stockOriginal=null;dialog?.dismiss()}
                        else guardLegacyStock(proof)
                    }
                }
            }
        },1000)
    }
    private fun guardLegacyInspection(proof:OperationInspectionLegacyEdits.Inspection){
        list.postDelayed({
            if(resumed && inspectionOriginal===proof)LocalWork.io.execute {
                val allowed=OperationInspectionLegacyEdits.current(applicationContext,proof)
                runOnUiThread {
                    if(inspectionOriginal===proof) {
                        if(!resumed || !allowed){inspectionOriginal=null;dialog?.dismiss()}
                        else guardLegacyInspection(proof)
                    }
                }
            }
        },1000)
    }
    private fun guardLegacySnag(proof:OperationSnagLegacyEdits.Snag){
        list.postDelayed({
            if(resumed && snagOriginal===proof)LocalWork.io.execute {
                val allowed=OperationSnagLegacyEdits.current(applicationContext,proof)
                runOnUiThread {
                    if(snagOriginal===proof) {
                        if(!resumed || !allowed){snagOriginal=null;dialog?.dismiss()}
                        else guardLegacySnag(proof)
                    }
                }
            }
        },1000)
    }
    private fun guardLegacyStructure(proof:OperationStructureLegacyEdits.Inspection){
        list.postDelayed({
            if(resumed && structureInspection===proof)LocalWork.io.execute {
                val allowed=OperationStructureLegacyEdits.current(applicationContext,proof)
                runOnUiThread {
                    if(structureInspection===proof) {
                        if(!resumed || !allowed){structureInspection=null;dialog?.dismiss()}
                        else guardLegacyStructure(proof)
                    }
                }
            }
        },1000)
    }
    private fun guardLegacyPlan(proof:OperationPlanLegacyEdits.Inspection){
        list.postDelayed({
            if(resumed && planInspection===proof)LocalWork.io.execute {
                val allowed=OperationPlanLegacyEdits.current(applicationContext,proof)
                runOnUiThread {
                    if(planInspection===proof) {
                        if(!resumed || !allowed){planInspection=null;dialog?.dismiss()}
                        else guardLegacyPlan(proof)
                    }
                }
            }
        },1000)
    }
    private fun guardLegacyHandover(proof:OperationHandoverLegacyEdits.Inspection){
        list.postDelayed({
            if(resumed && handoverInspection===proof)LocalWork.io.execute {
                val allowed=OperationHandoverLegacyEdits.current(applicationContext,proof)
                runOnUiThread {
                    if(handoverInspection===proof) {
                        if(!resumed || !allowed){handoverInspection=null;dialog?.dismiss()}
                        else guardLegacyHandover(proof)
                    }
                }
            }
        },1000)
    }
    private fun pendingCard(item:JSONObject){
        val edit=item.getJSONObject("body")
        if(OperationStockCommands.legacyEdit(edit.optString("kind"))) {
            card("Earlier stock movement · held","Open the original after current inventory scope access is verified"){inspectLegacyStock(edit)}
            return
        }
        if(OperationInspectionCommands.legacyEdit(edit.optString("kind"))) {
            card("Earlier inspection save · held","Open the original after current entity and project access is verified"){inspectLegacyInspection(edit)}
            return
        }
        if(OperationSnagCommands.legacyEdit(edit.optString("kind"))) {
            card("Earlier snag save · held","Open the original after current entity and project access is verified"){inspectLegacySnag(edit)}
            return
        }
        if(OperationStructureCommands.legacyEdit(edit.optString("kind"))) {
            card("Earlier structure save · held","Open the original after current entity and project access is verified"){inspectLegacyStructure(edit)}
            return
        }
        if(OperationPlanCommands.legacyEdit(edit.optString("kind"))) {
            card("Earlier plan save · held","Open the original after current project access is verified"){inspectLegacyPlan(edit)}
            return
        }
        if(OperationHandoverCommands.legacyEdit(edit.optString("kind"))) {
            card("Earlier handover save · held","Open the original after current project access is verified"){inspectLegacyHandover(edit)}
            return
        }
        val fields=edit.getJSONObject("fields")
        val kind=edit.optString("kind")
        if(kind.startsWith("cmd_")){
            val payload=JSONObject(fields.getString("payload"))
            val label=kind.removePrefix("cmd_").replace('_',' ').replaceFirstChar { it.uppercase() }
            val summary=payload.keys().asSequence().filter { it!="idempotency_key" }
                .joinToString("\n") { key->key.replace('_',' ')+": "+payload.optString(key) }
            val status=item.optString("error","Sync pending")
            card("$label · $status",summary.take(130)){
                val view=AlertDialog.Builder(this).setTitle(label)
                    .setMessage(status+"\n\n"+summary).setNegativeButton("Close",null)
                if(item.has("error"))view.setPositiveButton("Remove local copy"){_,_->
                    val scope=edit.optString("scope")
                    if(scope.length==73 && scope==ChatFiles.scope(this))LocalWork.io.execute {
                        runCatching { Edits.change(applicationContext,scope,edit,true) }
                    }
                }
                dialog=view.show()
            }
            return
        }
        val summary=fields.keys().asSequence().map { fields.optString(it) }.filter { it.isNotBlank() }.joinToString(" · ").take(130)
        card(edit.getString("section")+" · "+item.optString("error","Sync pending"),summary){editor(edit)}
    }
    private fun search(){
        val records=data.optJSONObject("records") ?: return toast("Sign in to load your records")
        val input=EditText(this).apply { hint="Name, phone, invoice or project";setSingleLine() }
        val matches=ListView(this)
        val box=LinearLayout(this).apply {
            orientation=LinearLayout.VERTICAL
            addView(input);addView(matches,-1,dp(310))
        }
        val entries=mutableListOf<Pair<String,String>>()
        for(module in records.keys()){
            if(module=="Dashboard" || module=="Reports")continue
            val rows=records.getJSONArray(module)
            for(i in 0 until rows.length()){
                val row=rows.getJSONObject(i)
                val line=listOf(module,row.optString("title"),row.optString("detail")).filter { it.isNotBlank() }.joinToString(" · ")
                entries.add(line to module)
            }
        }
        val adapter=ArrayAdapter(this,android.R.layout.simple_list_item_1,entries.map { it.first })
        matches.adapter=adapter
        input.doAfterTextChanged { adapter.filter.filter(it.toString().trim()) }
        matches.setOnItemClickListener { _,_,pos,_ ->
            val module=entries.find { it.first==adapter.getItem(pos) }?.second ?: return@setOnItemClickListener
            dialog?.dismiss()
            show(if(module=="Interior BOQ" || module=="Construction BOQ")"BOQ & Estimating" else module)
        }
        dialog=AlertDialog.Builder(this).setView(box).setNegativeButton("Close",null).show()
    }
    private fun note(scope:String,name:String){
        val key="note:$scope:$name"
        LocalWork.io.execute {
            val saved=runCatching { LocalWork.read(this,key).optString("text") }
            runOnUiThread {
                if(isDestroyed || scope!=data.optString("scope") || name!=section)return@runOnUiThread
                if(saved.isFailure){toast("Could not read note");return@runOnUiThread}
                val input=EditText(this).apply { minLines=5;hint="Write a note…";setText(saved.getOrNull()) }
                dialog=AlertDialog.Builder(this).setTitle(name).setView(input).setNegativeButton("Cancel",null)
                    .setPositiveButton("Save on phone",null).show().also { d ->
                        d.getButton(-1).setOnClickListener {
                            val value=input.text.toString()
                            LocalWork.io.execute {
                                val ok=runCatching { LocalWork.save(this,key,JSONObject().put("text",value)) }.isSuccess
                                runOnUiThread { if(ok)d.dismiss();toast(if(ok)"Saved on phone" else "Save failed") }
                            }
                        }
                    }
            }
        }
    }
    private fun toast(msg:String)=Toast.makeText(this,msg,Toast.LENGTH_SHORT).show()
    private fun pending(scope:String){
        LocalWork.queueIO.execute {
            val rows=runCatching { LocalWork.queue(this) }.getOrElse { runOnUiThread { toast("Cannot read queue") };return@execute }
            val mine=(0 until rows.length()).map { rows.getJSONObject(it) }.filter { it.getString("scope")==scope }
            runOnUiThread {
                if(isDestroyed || scope!=data.optString("scope"))return@runOnUiThread
                if(mine.isEmpty()){toast("No queued replies");return@runOnUiThread}
                val labels=mine.map {
                    (if(it.optBoolean("check"))"Check chat before retrying" else "Waiting")+" · +"+it.getString("to")+"\n"+it.getString("body")
                }.toTypedArray()
                dialog=AlertDialog.Builder(this).setTitle("Tap to remove a reply").setItems(labels){_,index->
                    val selected=mine[index].getString("id")
                    LocalWork.queueIO.execute {
                        val latest=LocalWork.queue(this)
                        val pos=(0 until latest.length()).find { latest.getJSONObject(it).getString("id")==selected }
                        if(pos!=null && selected!=ReplyPump.inFlight){latest.remove(pos);LocalWork.store(this,latest);LocalWork.schedule(this)}
                        runOnUiThread { toast(if(pos==null||selected==ReplyPump.inFlight)"Already processing" else "Removed from queue") }
                    }
                }.show()
            }
        }
    }
}
