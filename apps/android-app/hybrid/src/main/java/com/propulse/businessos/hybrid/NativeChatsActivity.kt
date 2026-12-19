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
    override fun onRequestPermissionsResult(requestCode:Int,permissions:Array<String>,grantResults:IntArray) {
        super.onRequestPermissionsResult(requestCode,permissions,grantResults)
        if(requestCode==7301){
            val allowed=grantResults.isNotEmpty() && grantResults.all { it==android.content.pm.PackageManager.PERMISSION_GRANTED }
            Toast.makeText(this,if(allowed)"Tap Call to start" else "Allow microphone and notifications to call",Toast.LENGTH_SHORT).show()
        }
    }
    private fun confirmCall() {
        if(!live || recipient.isBlank() || sessionScope()!=cacheScope){
            Toast.makeText(this,"Connect and refresh this chat first",Toast.LENGTH_SHORT).show()
            return
        }
        val permissions=mutableListOf(android.Manifest.permission.RECORD_AUDIO)
        if(android.os.Build.VERSION.SDK_INT>=33)permissions.add(android.Manifest.permission.POST_NOTIFICATIONS)
        if(permissions.any { checkSelfPermission(it)!=android.content.pm.PackageManager.PERMISSION_GRANTED }){
            requestPermissions(permissions.toTypedArray(),7301)
            return
        }
        val target=recipient
        android.app.AlertDialog.Builder(this).setTitle("WhatsApp voice call")
            .setMessage("Call +$target from Business OS?")
            .setNegativeButton("Cancel",null).setPositiveButton("Call"){_,_->
                if(visible && live && recipient==target && cacheScope==sessionScope()){
                    runCatching {
                        NativeCallService.begin(this,connection,target,false)
                        startActivity(Intent(this,ActiveCallActivity::class.java))
                    }.onFailure { Toast.makeText(this,"Unable to start call",Toast.LENGTH_SHORT).show() }
                }
            }.show()
    }
    private var recipient = ""
    private var generation = 0
    private var sequence = 0
    private var live = false
    private var owner = ""
    private var sending = false
    private var visible = false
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
        top.addView(button("Full app") {
            val path = "/dashboard/whatsapp?tab=chats&connectionId=$connection"
            startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                .putExtra("return_to_inbox",true).putExtra("notification_path",path))
            finish()
        })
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
    private fun open(number: String) {
        recipient=number
        call.visibility=if(number.isEmpty()) View.GONE else View.VISIBLE
        call.isEnabled=false
        generation++
        val ticket=generation
        live=false
        owner=""
        send.text="Send"
        rendered=""
        list.removeAllViews()
        title.text=if(number.isEmpty()) "Chats" else "+$number"
        status.text="Syncing…"
        composer.visibility=if(number.isEmpty()) View.GONE else View.VISIBLE
        text.setText("")
        send.isEnabled=false
        scroll.setBackgroundColor(if(number.isEmpty()) Color.WHITE else Color.rgb(240,245,243))
        cacheScope=sessionScope()
        if(cacheScope.isNotBlank()) InboxPreview.access(applicationContext,cacheScope,null) { result ->
            main.post {
                if(!isDestroyed && !isFinishing && generation==ticket && !live && sessionScope()==cacheScope)
                    result.optJSONObject("preview")?.let { render(it)
                        owner=it.optString("mobileScope")
                        send.text="Queue"
                        send.isEnabled=owner.length==73
                        status.text="Saved · queued replies send when connected" }
            }
        }
        if(visible) load()
    }
    private fun load() {
        main.removeCallbacks(refresh)
        if(!visible || sending) return
        val ticket=generation
        val requestId=++sequence
        val number=recipient
        network.execute {
            val response=runCatching { api.inbox(number) }
            main.post {
                if(isDestroyed || isFinishing || ticket!=generation || requestId!=sequence || !visible || sending) return@post
                response.onSuccess { result ->
                    if (number.isNotBlank() && result.optJSONObject("contact")?.optString("wa_id") != number) {
                        call.isEnabled=false
                        status.text="Conversation unavailable · open Full app"
                        send.isEnabled=false
                        list.removeAllViews()
                        rendered=""
                        live=true
                        return@onSuccess
                    }
                    live=true
                    call.isEnabled=number.isNotBlank()
                    owner=result.optString("mobileScope")
                    send.text="Send"
                    render(result)
                    status.text=if(number.isEmpty()) "Recent chats  ·  Tap to refresh" else "+$number"
                    send.isEnabled=true
                    cacheScope=sessionScope()
                    if(cacheScope.isNotEmpty()) {
                        val rows=result.optJSONArray("rows") ?: JSONArray()
                        val saved=JSONArray()
                        for(i in maxOf(0,rows.length()-25) until rows.length()){
                            val row=rows.optJSONObject(i) ?: continue
                            saved.put(JSONObject().put("name",row.optString("name").take(80))
                                .put("wa_id",row.optString("wa_id")).put("direction",row.optString("direction"))
                                .put("unread",row.optBoolean("unread")).put("last_message",row.optString("last_message").take(140))
                                .put("body",row.optString("body").take(800)).put("type",row.optString("type")))
                        }
                        val snapshot=JSONObject().put("mobileScope",owner).put("rows",saved).put("contact",result.optJSONObject("contact"))
                        InboxPreview.access(applicationContext,cacheScope,snapshot.toString()) {}
                    }
                }.onFailure { error ->
                    call.isEnabled=false
                    if(error is NativeCallApi.Failure && error.status in listOf(401,403)){
                        live=true
                        InboxPreview.clear(applicationContext)
                        list.removeAllViews()
                        title.text="Chats"
                        rendered=""
                        send.isEnabled=false
                        status.text="Open Full app to sign in again"
                        return@post
                    }
                    if(error is java.io.IOException && owner.length==73 && sessionScope()==cacheScope && cacheScope.isNotBlank()){
                        live=false
                        send.text="Queue"
                        send.isEnabled=true
                        status.text="Offline · queued replies send when connected"
                    }else status.text="Could not sync · tap to retry"
                }
                main.postDelayed(refresh, 6000L)
            }
        }
    }
    private fun render(result: JSONObject) {
        val rows=result.optJSONArray("rows") ?: return
        val chat=recipient.isNotBlank()
        if(chat) title.text=result.optJSONObject("contact")?.optString("name").orEmpty().ifBlank { "+$recipient" }
        val signature=rows.toString()
        if(signature==rendered) return
        val bottom=rendered.isEmpty() || !scroll.canScrollVertically(1)
        rendered=signature
        list.removeAllViews()
        if(rows.length()==0) list.addView(label(if(chat) "No messages yet" else "No recent chats",16f))
        for(i in 0 until rows.length()){
            val row=rows.optJSONObject(i) ?: continue
            if(chat){
                val outgoing=row.optString("direction")=="outbound"
                val type=row.optString("type","text")
                val body=if(type=="text") row.optString("body") else "$type · View in Full app"
                val bubble=label(body,16f).apply {
                    background=rounded(if(outgoing) Color.rgb(207,244,226) else Color.WHITE)
                    setPadding(dp(14),dp(10),dp(14),dp(10))
                    maxWidth=(resources.displayMetrics.widthPixels*0.8).toInt()
                    setTextIsSelectable(true)
                }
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
        if(chat && bottom) scroll.post { scroll.fullScroll(View.FOCUS_DOWN) }
    }
    private fun sendReply() {
        val body=text.text.toString().trim()
        if(body.isEmpty() || sending || recipient.isBlank() || sessionScope()!=cacheScope) return
        if(body.length>4096){ status.text="Message is too long"; return }
        val number=recipient
        val scope=owner
        if(scope.length!=73){ status.text="Refresh your workspace before sending"; return }
        sending=true
        generation++
        send.isEnabled=false
        text.isEnabled=false
        if(!live){
            status.text="Saving reply…"
            LocalWork.queueIO.execute {
                val ok=runCatching { LocalWork.add(applicationContext,scope,connection,number,body) }.isSuccess
                main.post {
                    if(isDestroyed || isFinishing)return@post
                    sending=false
                    text.isEnabled=true
                    send.isEnabled=true
                    if(ok)text.setText("")
                    status.text=if(ok)"Queued · review in WhatsApp on Home" else "Could not queue reply"
                    main.postDelayed(refresh,6000L)
                }
            }
            return
        }
        status.text="Sending…"
        network.execute {
            val sent=runCatching { api.reply(number,body,scope) }.getOrDefault(false)
            main.post {
                if(isDestroyed || isFinishing) return@post
                sending=false
                text.isEnabled=true
                send.isEnabled=true
                if(sent){text.setText("");status.text="Sent";load()}
                else status.text="Send not confirmed · check chat before retrying"
            }
        }
    }
    override fun onResume() {
        super.onResume()
        visible=true
        if (cacheScope != sessionScope() && !sending) open(recipient) else load()
    }
    override fun onPause() { visible=false; main.removeCallbacks(refresh);super.onPause() }
    override fun onDestroy() { main.removeCallbacksAndMessages(null);network.shutdown();super.onDestroy() }
}
