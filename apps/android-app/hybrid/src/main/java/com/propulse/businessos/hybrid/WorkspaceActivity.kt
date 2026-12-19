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

class WorkspaceActivity : ComponentActivity() {
    companion object { val nextPage = AtomicReference<String?>(null) }
    private lateinit var list: LinearLayout
    private lateinit var status: TextView
    private lateinit var heading: TextView
    private lateinit var scroll: ScrollView
    private var data=JSONObject()
    private var section=""
    private var ticket=0
    private var resumed=false
    private val connectivity by lazy { getSystemService(android.net.ConnectivityManager::class.java) }
    private val onConnected=object:android.net.ConnectivityManager.NetworkCallback(){
        override fun onAvailable(network:android.net.Network){
            runOnUiThread { if(resumed)sync() }
        }
    }
    private var session=""
    private var dialog: AlertDialog?=null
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
    private fun full(path:String) {
        if(!Regex("/dashboard(/[a-zA-Z0-9_-]+)*(\\?tab=automations)?").matches(path))return
        nextPage.set(path)
        startActivity(Intent(this,MainActivity::class.java))
    }
    override fun onCreate(state:Bundle?) {
        super.onCreate(state)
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
        heading=label("Business OS",23f,Color.WHITE).apply {
            setBackgroundColor(accent);setPadding(dp(20),dp(20),dp(20),dp(18))
            setOnClickListener { show("") }
        }
        root.addView(heading)
        status=label("Opening saved workspace…",14f,accent).apply {
            setPadding(dp(18),dp(14),dp(18),dp(14));setOnClickListener { sync() }
        }
        root.addView(status)
        root.addView(Button(this).apply {
            text="Search saved records";isAllCaps=false;setTextColor(accent)
            setOnClickListener { search() }
        })
        list=LinearLayout(this).apply { orientation=LinearLayout.VERTICAL;setPadding(dp(14),0,dp(14),dp(16)) }
        scroll=ScrollView(this).apply { addView(list) }
        root.addView(scroll,LinearLayout.LayoutParams(-1,0,1f))
        root.addView(Button(this).apply {
            text="Open full workspace online";isAllCaps=false;setTextColor(accent)
            setOnClickListener { full("/dashboard") }
        })
        setContentView(root)
        onBackPressedDispatcher.addCallback(this,object:OnBackPressedCallback(true){
            override fun handleOnBackPressed() { if(section.isEmpty())moveTaskToBack(true) else show("") }
        })
    }
    override fun onResume(){
        super.onResume()
        resumed=true
        if(connectivity.activeNetwork==null)sync()
        connectivity.registerDefaultNetworkCallback(onConnected)
    }
    override fun onPause(){
        resumed=false
        connectivity.unregisterNetworkCallback(onConnected)
        ticket++
        super.onPause()
    }
    private fun sync(){
        val id=++ticket
        var settled=false
        val before=LocalWork.session(this)
        if(session!=before){reset();session=before}
        status.text="Refreshing…"
        LocalWork.io.execute {
            if(before.isNotEmpty()){
                val cached=runCatching { LocalWork.read(this,"snapshot") }.getOrNull()
                if(cached!=null && cached.optString("session")==before &&
                    System.currentTimeMillis()-cached.optLong("time") in 0L..86400000L) {
                    runOnUiThread { if(!settled && ticket==id && !isDestroyed){ data=cached;show(section);status.text="Saved on phone · refreshing…" } }
                }
            }
        }
        Thread {
            val response=runCatching { NativeCallApi(this,"").workspace().also { it.getJSONArray("menu");it.getString("scope") } }
            runOnUiThread {
                if(ticket!=id || isDestroyed)return@runOnUiThread
                settled=true
                session=LocalWork.session(this)
                response.onSuccess { result ->
                    if(session.isBlank()){reset();return@onSuccess}
                    if(data.optString("scope")!=result.optString("scope"))reset()
                    data=result.put("session",session).put("time",System.currentTimeMillis())
                    show(section)
                    status.text="Updated · tap to refresh"
                    LocalWork.io.execute {
                        runCatching {
                            LocalWork.save(this,"snapshot",result)
                            LocalWork.queueIO.execute { runCatching { if(LocalWork.queue(this).length()>0) LocalWork.schedule(this) } }
                        }.onFailure { runOnUiThread { if(ticket==id)status.text="Online · could not save offline" } }
                    }
                }.onFailure { e ->
                    val denied=e is NativeCallApi.Failure && e.status in listOf(401,403)
                    if(denied || session!=before || System.currentTimeMillis()-data.optLong("time") !in 0L..86400000L)reset()
                    if(denied)LocalWork.io.execute { runCatching { LocalWork.save(this,"snapshot",JSONObject()) } }
                    status.text=if(data.has("menu")) "Saved "+java.text.DateFormat.getDateTimeInstance(3,3).format(java.util.Date(data.optLong("time")))+" · retry"
                        else "Sync unavailable · tap to retry"
                }
            }
        }.start()
    }
    private fun reset(){
        dialog?.dismiss()
        data=JSONObject();section="";heading.text="Business OS";list.removeAllViews()
        card("Sign in or open dashboard","Connect once to save recent records on this phone."){full("/dashboard")}
    }
    private fun show(name:String){
        val menu=data.optJSONArray("menu") ?: return
        val modules=(0 until menu.length()).map { menu.getJSONObject(it) }
        val module=modules.find { it.getString("label")==name }
        if(section!=name)scroll.scrollTo(0,0)
        section=module?.getString("label").orEmpty()
        list.removeAllViews()
        heading.text=if(module==null)data.optString("company") else "‹  $section"
        val records=data.getJSONObject("records")
        if(module==null) {
            for(m in modules){
                val title=m.getString("label")
                val rows=records.optJSONArray(title)
                card(title,rows?.let { it.optJSONObject(0)?.optString("title").orEmpty() }.orEmpty()){show(title)}
            }
            return
        }
        val scope=data.getString("scope")
        val current=section
        card("My offline note","Private to this phone · cleared on sign-out"){note(scope,current)}
        if(section=="WhatsApp")card("Queued replies","Review or remove unsent messages"){pending(scope)}
        card("Open $section online"){full(module.getString("href"))}
        fun rows(label:String){
            val unavailable=data.optJSONArray("unavailable") ?: JSONArray()
            if((0 until unavailable.length()).any { unavailable.optString(it)==label })card("Unable to load $label")
            val items=records.optJSONArray(label) ?: return
            if(items.length()==0)card("No recent records")
            for(i in 0 until items.length()){
                val row=items.getJSONObject(i)
                if(row.has("connection"))card(row.optString("title"),"Open chats"){
                    startActivity(Intent(this,NativeChatsActivity::class.java).putExtra("connection",row.getString("connection")))
                } else card(row.optString("title"),row.optString("detail"))
            }
        }
        rows(section)
        module.optJSONArray("children")?.let { children ->
            for(i in 0 until children.length()){
                val child=children.getJSONObject(i)
                card(child.getString("label"),"Open online"){full(child.getString("href"))}
                rows(child.getString("label"))
            }
        }
    }
    private fun search(){
        val records=data.optJSONObject("records") ?: return toast("Open the workspace online once")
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
                        if(pos!=null){latest.remove(pos);LocalWork.store(this,latest);LocalWork.schedule(this)}
                        runOnUiThread { toast(if(pos==null)"Already processed" else "Removed from queue") }
                    }
                }.show()
            }
        }
    }
}
