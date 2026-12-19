package com.propulse.businessos.hybrid

import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.view.WindowInsets
import android.webkit.CookieManager
import android.widget.*
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executors

/** Independent Android inbox for fast reading and text replies. The full workspace
 * remains available for templates, media, connection selection and automations. */
class NativeChatsActivity : androidx.activity.ComponentActivity() {
    private val main = Handler(Looper.getMainLooper())
    private val network = Executors.newFixedThreadPool(2)
    private lateinit var connection: String
    private lateinit var api: NativeCallApi
    private lateinit var title: TextView
    private lateinit var status: TextView
    private lateinit var list: LinearLayout
    private lateinit var scroll: ScrollView
    private lateinit var composer: LinearLayout
    private lateinit var text: EditText
    private lateinit var send: Button
    private lateinit var call: Button
    private fun confirmCall() {
        if(!live || recipient.isBlank() || sessionScope()!=cacheScope){
            Toast.makeText(this,"Connect and refresh this chat first",Toast.LENGTH_SHORT).show()
            return
        }
        if (!visible) return
        if (NativeCallService.snapshot.phase != "idle") {
            startActivity(Intent(this, ActiveCallActivity::class.java))
            return
        }
        val name=current.optJSONObject("contact")?.optString("name").orEmpty()
        runCatching { ActiveCallActivity.startOutgoing(this, connection, recipient, name) }
            .onFailure { toast(it.message ?: "Could not open the call") }
    }
    private var recipient = ""
    @Volatile private var generation = 0
    @Volatile private var sequence = 0
    private var live = false
    private var owner = ""
    private var sending = false
    @Volatile private var visible = false
    private var rendered = ""
    private var cacheScope = ""
    private val green = Color.rgb(0,103,91)
    private val ink = Color.rgb(24,40,40)
    private val refresh = Runnable { load() }
    private fun dp(n: Int) = (n * resources.displayMetrics.density).toInt()
    private fun rounded(color: Int) = GradientDrawable().apply { setColor(color); cornerRadius = dp(18).toFloat() }
    private fun label(value: String, size: Float, bold: Boolean = false) = TextView(this).apply {
        this.text = value
        textSize = size
        setTextColor(ink)
        if (bold) setTypeface(null, Typeface.BOLD)
    }
    private fun button(value: String, click: () -> Unit) = Button(this).apply {
        this.text = value
        isAllCaps = false
        setTextColor(Color.WHITE)
        background = rounded(green)
        setOnClickListener { click() }
    }
    private fun weight() = LinearLayout.LayoutParams(0, -2, 1f)
    private fun sessionScope(): String {
        val cookie = CookieManager.getInstance().getCookie(getString(R.string.business_os_origin) + "/api/whatsapp/inbox")
        if (cookie.isNullOrBlank()) return ""
        val hash = java.security.MessageDigest.getInstance("SHA-256").digest(cookie.toByteArray())
        return "chat:" + android.util.Base64.encodeToString(hash, android.util.Base64.NO_WRAP) + ":$connection:$recipient"
    }
    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        connection = intent.getStringExtra("connection").orEmpty()
        if (!connection.matches(Regex("[a-fA-F0-9-]{36}"))) return finish()
        api = NativeCallApi(applicationContext, connection)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.WHITE)
            setOnApplyWindowInsetsListener { v, insets ->
                if (android.os.Build.VERSION.SDK_INT >= 30) {
                    val b = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.ime() or WindowInsets.Type.displayCutout())
                    v.setPadding(b.left,b.top,b.right,b.bottom)
                } else {
                    @Suppress("DEPRECATION")
                    v.setPadding(insets.systemWindowInsetLeft,insets.systemWindowInsetTop,insets.systemWindowInsetRight,insets.systemWindowInsetBottom)
                }
                insets
            }
        }
        val top = LinearLayout(this).apply {
            gravity = Gravity.CENTER_VERTICAL
            setPadding(dp(6),dp(8),dp(8),dp(8))
            setBackgroundColor(green)
        }
        title = label("Chats",20f,true).apply { setTextColor(Color.WHITE); maxLines=2 }
        top.addView(button("‹") { back() }.apply { textSize=26f; contentDescription="Back" },dp(48),dp(48))
        top.addView(title,weight())
        call=button("Call"){ confirmCall() }
        top.addView(call,dp(60),dp(48))
        top.addView(button("⋮") {
            android.app.AlertDialog.Builder(this).setItems(arrayOf("Refresh","Call notifications","Business tools")){_,option->
                if(option==0)load() else if (option == 1) {
                    val settings = if (android.os.Build.VERSION.SDK_INT >= 34 && !IncomingCallActivity.fullScreenAllowed(this))
                        Intent(android.provider.Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT,
                            android.net.Uri.parse("package:$packageName"))
                    else Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                        .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, packageName)
                    runCatching { startActivity(settings) }.onFailure { toast("Open call notifications in Android settings") }
                } else {
                    val path="/dashboard/whatsapp?tab=chats&connectionId=$connection"
                    startActivity(Intent(this,MainActivity::class.java).putExtra("return_to_inbox",true).putExtra("notification_path",path))
                }
            }.show()
        }.apply {textSize=22f;contentDescription="More"},dp(44),dp(48))
        root.addView(top)
        status = label("Opening chats…",13f).apply {
            setTextColor(green)
            setPadding(dp(18),dp(8),dp(18),dp(8))
            setOnClickListener { load() }
        }
        root.addView(status)
        list = LinearLayout(this).apply { orientation=LinearLayout.VERTICAL; setPadding(dp(12),dp(8),dp(12),dp(8)) }
        scroll = ScrollView(this).apply { addView(list) }
        root.addView(scroll,LinearLayout.LayoutParams(-1,0,1f))
        composer = LinearLayout(this).apply { gravity=Gravity.CENTER_VERTICAL; setPadding(dp(10),dp(8),dp(10),dp(8)) }
        text = EditText(this).apply {
            hint="Message"; maxLines=4; setTextColor(ink); setHintTextColor(Color.DKGRAY)
            background=rounded(Color.rgb(240,244,243)); setPadding(dp(16),dp(12),dp(16),dp(12))
        }
        send = button("Send") { sendReply() }
        composer.addView(text,weight())
        composer.addView(send)
        root.addView(composer)
        setContentView(root)
        onBackPressedDispatcher.addCallback(this, object : androidx.activity.OnBackPressedCallback(true) {
            override fun handleOnBackPressed() { back() }
        })
        open(intent.getStringExtra("recipient")?.takeIf { it.matches(Regex("[1-9][0-9]{7,14}")) }.orEmpty())
    }
    private fun back() { if (recipient.isEmpty()) finish() else if (!sending) open("") }
    private var current=JSONObject()
    private var pending=JSONArray()
    private var limit=100
    private var loadingOlder=false
    private fun open(number: String) {
        recipient=number
        call.visibility=if(number.isEmpty()) View.GONE else View.VISIBLE
        call.isEnabled=false
        generation++
        val ticket=generation
        live=false
        loadingOlder=false
        limit=100
        owner=ChatFiles.scope(this)
        rendered=""
        current=JSONObject()
        pending=JSONArray()
        list.removeAllViews()
        title.text=if(number.isEmpty()) "Chats" else "+$number"
        status.text=if(number.isEmpty())"Messages" else "+$number"
        composer.visibility=if(number.isEmpty()) View.GONE else View.VISIBLE
        text.setText("")
        send.isEnabled=false
        scroll.setBackgroundColor(if(number.isEmpty()) Color.WHITE else Color.rgb(240,245,243))
        cacheScope=sessionScope()
        val scope=owner
        if(scope.isNotEmpty())LocalWork.io.execute {
            val copy=runCatching {
                val thread=ChatHistory.read(applicationContext,scope,connection,number)
                if(number.isNotBlank() && !thread.has("rows")){
                    val inbox=ChatHistory.read(applicationContext,scope,connection,"").getJSONArray("rows")
                    val contact=(0 until inbox.length()).map { inbox.getJSONObject(it) }.find { it.optString("wa_id")==number }
                    if(contact!=null)thread.put("contact",contact).put("rows",JSONArray())
                }
                thread
            }.getOrNull()
            main.post {
                if(generation!=ticket||live||isDestroyed||isFinishing||scope!=ChatFiles.scope(this))return@post
                if(copy?.has("rows")==true){
                    current=copy
                    send.isEnabled=number.isNotBlank()
                    render(current)
                    refreshPending()
                }
            }
        }
        if(visible)load()
    }
    private fun refreshPending(){
        if(recipient.isBlank()||owner.isBlank())return
        val ticket=generation
        val scope=owner
        val to=recipient
        LocalWork.queueIO.execute {
            val matches=JSONArray()
            runCatching {
                val all=LocalWork.queue(applicationContext)
                for(i in 0 until all.length()){
                    val item=all.getJSONObject(i)
                    if(item.optString("scope")==scope && item.optString("line")==connection && item.optString("to")==to)matches.put(item)
                }
            }
            main.post {
                if(isDestroyed||isFinishing||ticket!=generation||owner!=scope||scope!=ChatFiles.scope(this))return@post
                pending=matches
                render(current)
            }
        }
    }
    private fun load(older:Boolean=false) {
        main.removeCallbacks(refresh)
        if(!visible || sending || loadingOlder)return
        loadingOlder=older
        val ticket=generation
        val requestId=++sequence
        val number=recipient
        val cursor=if(older)current.optString("older") else ""
        val page=if(older)current.optInt("page",1)+1 else 1
        val identity=owner
        network.execute {
            val response=runCatching {
                val result=api.inbox(number,cursor,page)
                val scope=result.getString("mobileScope")
                if(scope.length!=73 || (identity.isNotEmpty() && scope!=identity))throw NativeCallApi.Failure(403,"Account changed")
                if(number.isNotBlank()&&result.optJSONObject("contact")?.optString("wa_id")!=number)
                    throw NativeCallApi.Failure(404,"Conversation unavailable")
                if(number.isEmpty())result.put("page",page)
                if(ticket!=generation || requestId!=sequence || !visible)throw java.io.IOException()
                ChatFiles.bind(applicationContext,scope)
                val snapshot=runCatching {ChatHistory.merge(applicationContext,scope,connection,number,result,older)}
                Pair(snapshot.getOrDefault(result),snapshot.isSuccess)
            }
            main.post {
                if(isDestroyed||isFinishing||ticket!=generation||requestId!=sequence)return@post
                loadingOlder=false
                if(!visible||sending)return@post
                response.onSuccess { (result,saved) ->
                    live=true
                    owner=result.getString("mobileScope")
                    cacheScope=sessionScope()
                    current=result
                    if(older)limit+=100
                    call.isEnabled=number.isNotBlank()
                    send.isEnabled=number.isNotBlank()
                    status.text=if(!saved)"Phone storage unavailable" else if(number.isEmpty())"Messages" else "+$number"
                    render(current)
                    refreshPending()
                    if(number.isBlank() && !older)ChatSync.start(applicationContext,owner,connection)
                }.onFailure { e ->
                    live=false
                    if(e is NativeCallApi.Failure && e.status in listOf(401,403,404)){
                        val scope=owner
                        LocalWork.io.execute {ChatHistory.forget(applicationContext,scope,connection,number)}
                        current=JSONObject()
                        generation++
                        owner=""
                        list.removeAllViews()
                        send.isEnabled=false
                        call.isEnabled=false
                        status.text=if(e.status==404)"Conversation unavailable" else "Sign in again"
                        return@post
                    }
                    if(!current.has("rows"))status.text="Waiting for first sync"
                    else if(older)status.text="More history will load when connected"
                    refreshPending()
                }
                main.postDelayed(refresh,if(live)7000L else 12000L)
            }
        }
    }
    private fun fileBubble(view:TextView,row:JSONObject){
        val scope=owner
        val id=row.getString("id")
        val ticket=generation
        val name=row.getString("attachment")
        val key=ChatFiles.key(scope,connection,id)
        fun active()=ticket==generation && !isDestroyed && !isFinishing && owner==scope && ChatFiles.scope(this)==scope
        fun update(){
            LocalWork.io.execute {
                val state=runCatching{ChatFiles.label(applicationContext,key)}.getOrDefault("Download")
                main.post {if(active())view.text="$name\n$state"}
            }
        }
        fun getFile(open:Boolean){
            if(!active())return
            if(open)view.text="$name\nOpening…"
            ChatFiles.fetch(applicationContext,scope,connection,id,name,open){result->
                if(active()){
                    update()
                    if(open){
                        val target=result.getOrNull()
                        if(target==null)toast("File unavailable. Try again when connected.")
                        else runCatching {startActivity(target)}.onFailure {toast("No viewer is installed for this file")}
                    }
                }
            }
        }
        view.setTextIsSelectable(false)
        view.setOnClickListener {getFile(true)}
        view.setOnLongClickListener {
            if(active())android.app.AlertDialog.Builder(this).setTitle(name).setMessage("Remove the phone copy? You can download it again from this chat.")
                .setPositiveButton("Remove from phone"){_,_->
                    ChatFiles.worker.execute {
                        val ok=runCatching {ChatFiles.remove(applicationContext,key)}.isSuccess
                        main.post {if(active()){update();toast(if(ok)"Phone copy removed" else "Keep this file until a cloud copy is confirmed")}}
                    }
                }.setNegativeButton("Cancel",null).show()
            true
        }
        update()
        if(row.optString("type")=="document" && live)getFile(false)
    }
    private fun toast(value:String)=Toast.makeText(this,value,Toast.LENGTH_SHORT).show()
    private fun render(result: JSONObject) {
        val rows=result.optJSONArray("rows") ?: return
        val chat=recipient.isNotBlank()
        if(chat) title.text=result.optJSONObject("contact")?.optString("name").orEmpty().ifBlank { "+$recipient" }
        val signature=rows.toString()+pending.toString()+limit+live+ReplyPump.inFlight
        if(signature==rendered) return
        val bottom=rendered.isEmpty() || !scroll.canScrollVertically(1)
        rendered=signature
        list.removeAllViews()
        if(rows.length()==0) list.addView(label(if(chat) "No messages yet" else "No recent chats",16f))
        if(chat&&(rows.length()>limit||result.optString("older").isNotBlank())){
            list.addView(button("Earlier messages"){
                if(rows.length()>limit){limit+=100;render(current)}else load(true)
            })
        }
        val start=if(chat)maxOf(0,rows.length()-limit) else 0
        for(i in start until rows.length()){
            val row=rows.optJSONObject(i) ?: continue
            if(chat){
                val outgoing=row.optString("direction")=="outbound"
                val type=row.optString("type","text")
                if (type == "call" && row.optJSONObject("call") != null) {
                    list.addView(callCard(row), LinearLayout.LayoutParams(-2,-2).apply {
                        gravity=if(outgoing) Gravity.END else Gravity.START
                        bottomMargin=dp(7)
                    })
                    continue
                }
                val body=row.optString("body").ifBlank {type.replace('_',' ')}
                val bubble=label(body,16f).apply {
                    background=rounded(if(outgoing) Color.rgb(207,244,226) else Color.WHITE)
                    setPadding(dp(14),dp(10),dp(14),dp(10))
                    maxWidth=(resources.displayMetrics.widthPixels*0.8).toInt()
                    setTextIsSelectable(true)
                }
                if(row.has("attachment"))fileBubble(bubble,row)
                list.addView(bubble,LinearLayout.LayoutParams(-2,-2).apply {
                    gravity=if(outgoing) Gravity.END else Gravity.START
                    bottomMargin=dp(7)
                })
            }else{
                val number=row.optString("wa_id")
                if(!number.matches(Regex("[1-9][0-9]{7,14}"))) continue
                val name=row.optString("name").ifBlank { "+$number" }
                val entry=LinearLayout(this).apply {
                    orientation=LinearLayout.VERTICAL
                    setPadding(dp(8),dp(14),dp(8),dp(14))
                    addView(label(name,18f,true))
                    addView(label(row.optString("last_message").take(120),14f).apply {
                        maxLines=1; ellipsize=android.text.TextUtils.TruncateAt.END
                        setTextColor(if(row.optBoolean("unread")) green else Color.DKGRAY)
                    })
                    setOnClickListener { open(number) }
                }
                list.addView(entry)
                list.addView(View(this).apply { setBackgroundColor(Color.rgb(233,237,236)) },-1,dp(1))
            }
        }
        if(!chat && result.optBoolean("more"))list.addView(button("More conversations"){load(true)})
        if(chat)for(i in 0 until pending.length()){
            val row=pending.getJSONObject(i)
            val state=when{
                row.optString("id")==ReplyPump.inFlight -> "Sending…"
                row.optBoolean("check")->"Check delivery before retrying"
                else -> "Waiting to send"
            }
            val bubble=label(row.getString("body")+"\n"+state,15f).apply {
                background=rounded(Color.rgb(221,240,231))
                setPadding(dp(14),dp(10),dp(14),dp(10))
                maxWidth=(resources.displayMetrics.widthPixels*0.8).toInt()
                setTextIsSelectable(true)
            }
            list.addView(bubble,LinearLayout.LayoutParams(-2,-2).apply {gravity=Gravity.END;bottomMargin=dp(7)})
        }
        if(chat && bottom && start==maxOf(0,rows.length()-100))scroll.post { scroll.fullScroll(View.FOCUS_DOWN) }
    }

    private fun callCard(row: JSONObject): View {
        val call = requireNotNull(row.optJSONObject("call"))
        val direction = row.optString("direction")
        val state = call.optString("status", row.optString("status"))
        val heading = NativeCallUiPolicy.historyLabel(direction, state)
        val duration = NativeCallUiPolicy.duration(call.optLong("duration_seconds"))
        val time = call.optString("started_at", row.optString("occurred_at"))
        val date = runCatching {
            java.time.format.DateTimeFormatter.ofPattern("d MMM, h:mm a")
                .withZone(java.time.ZoneId.systemDefault()).format(java.time.Instant.parse(time))
        }.getOrDefault(NativeCallUiPolicy.clean(time, 40))
        val missed = direction == "inbound" && state in setOf("missed", "unanswered", "no_answer", "declined", "rejected")
        val color = if (missed) Color.rgb(185, 47, 70) else green
        return LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
            background = rounded(if (direction == "outbound") Color.rgb(207,244,226) else Color.WHITE)
            setPadding(dp(16),dp(15),dp(18),dp(15))
            addView(ImageView(this@NativeChatsActivity).apply {
                setImageDrawable(CallControlIcon("phone", color)); importantForAccessibility=View.IMPORTANT_FOR_ACCESSIBILITY_NO
            },LinearLayout.LayoutParams(dp(28),dp(28)).apply {rightMargin=dp(14)})
            addView(LinearLayout(this@NativeChatsActivity).apply {
                orientation=LinearLayout.VERTICAL
                addView(label(heading,16f,true).apply {setTextColor(color)})
                addView(label(if(call.optLong("duration_seconds")>0) "$date · $duration" else date,13f))
            })
            contentDescription="$heading, $date, $duration"
            setOnClickListener {
                val name=NativeCallUiPolicy.caller(current.optJSONObject("contact")?.optString("name").orEmpty(),recipient)
                val dialog=android.app.AlertDialog.Builder(this@NativeChatsActivity).setTitle(name)
                    .setMessage("$heading\n$date\nDuration $duration").setNegativeButton("Close",null)
                if(live && recipient.isNotBlank() && sessionScope()==cacheScope)
                    dialog.setPositiveButton(if(direction=="inbound")"Call back" else "Call again"){_,_->confirmCall()}
                dialog.show()
            }
        }
    }
    private fun sendReply() {
        val body=text.text.toString().trim()
        if(body.isEmpty()||sending||recipient.isBlank())return
        if(owner.isBlank() || owner!=ChatFiles.scope(this)){toast("Check your account before sending");return}
        if(body.length>4096){toast("Message is too long");return}
        val number=recipient
        val scope=owner
        val ticket=generation
        sending=true
        send.isEnabled=false
        text.isEnabled=false
        LocalWork.queueIO.execute {
            val ok=runCatching {LocalWork.add(applicationContext,scope,connection,number,body)}.isSuccess
            main.post {
                if(isDestroyed||isFinishing||ticket!=generation)return@post
                sending=false
                text.isEnabled=true
                send.isEnabled=true
                if(ok){
                    text.setText("")
                    refreshPending()
                    scroll.post {scroll.fullScroll(View.FOCUS_DOWN)}
                }else toast("Could not save message. Check phone storage or pending replies.")
                main.removeCallbacks(refresh)
                main.postDelayed(refresh,3000L)
            }
        }
    }
    override fun onResume() {
        super.onResume()
        visible=true
        ReplyPump.notifyChat={main.post{if(visible&&!isDestroyed)load()}}
        if(owner.isNotEmpty() && owner!=ChatFiles.scope(this) && !sending)open(recipient) else {refreshPending();load()}
    }
    override fun onPause() {
        visible=false
        loadingOlder=false
        ReplyPump.notifyChat=null
        main.removeCallbacks(refresh)
        super.onPause()
    }
    override fun onDestroy(){main.removeCallbacksAndMessages(null);network.shutdown();super.onDestroy()}
}
