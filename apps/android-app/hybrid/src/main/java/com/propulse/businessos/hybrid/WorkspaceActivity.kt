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
        Edits.listener={refresh->pendingEdits(refresh)}
        pendingEdits(false)
        if(connectivity.activeNetwork==null)sync()
        connectivity.registerDefaultNetworkCallback(onConnected)
    }
    override fun onPause(){
        resumed=false
        Edits.listener=null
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
                    if(mine().any { !it.has("error") }) {
                        Edits.schedule(this)
                        Edits.network.execute { runCatching { Edits.drain(applicationContext){true} } }
                    }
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
            val changes=mine()
            if(changes.isNotEmpty()){
                card("Changes on this phone", "Tap a change to review · sign-out clears pending edits")
                changes.forEach { pendingCard(it) }
            }
            for(m in modules){
                val title=m.getString("label")
                val rows=records.optJSONArray(title)
                card(title,rows?.let { it.optJSONObject(0)?.optString("title").orEmpty() }.orEmpty()){show(title)}
            }
            return
        }
        val scope=data.getString("scope")
        val current=section
        val names=fieldsFor(current)
        if(names.isNotEmpty()){
            card("New $current draft","Save offline and sync privately to the cloud"){newDraft(current)}
            mine().filter { it.getJSONObject("body").optString("section") in listOf(current,"Construction BOQ","Interior BOQ") &&
                (it.getJSONObject("body").optString("section")==current || current=="BOQ & Estimating") }.forEach { pendingCard(it) }
            val drafts=data.optJSONArray("drafts")
            if(!data.optBoolean("draftsAvailable"))card("Cloud drafts unavailable","Tap refresh to try again")
            if(drafts!=null)for(i in 0 until drafts.length()){
                val draft=drafts.getJSONObject(i)
                if(draft.optString("section")==current && pendingFor(draft)==null)
                    card(draft.getJSONObject("fields").optString(names.first()),"Cloud draft · edit"){editor(draft)}
            }
        }
        card("My offline note","Private to this phone · cleared on sign-out"){note(scope,current)}
        if(section=="WhatsApp")card("Queued replies","Review or remove unsent messages"){pending(scope)}
        val fullPage=module.getString("href")
        fun rows(label:String){
            val unavailable=data.optJSONArray("unavailable") ?: JSONArray()
            if((0 until unavailable.length()).any { unavailable.optString(it)==label })card("Unable to load $label")
            val items=records.optJSONArray(label) ?: return
            if(items.length()==0)card("No recent records")
            for(i in 0 until items.length()){
                val row=items.getJSONObject(i)
                if(row.has("connection"))card(row.optString("title"),"Open chats"){
                    startActivity(Intent(this,NativeChatsActivity::class.java).putExtra("connection",row.getString("connection")))
                } else if(row.has("edit")){
                    val edit=row.getJSONObject("edit")
                    val hint=when {
                        pendingFor(edit)!=null -> "Review pending edit"
                        edit.optString("kind")=="websites" -> "Edit site details · draft only"
                        edit.optString("kind")=="invoices" -> "Edit draft invoice"
                        edit.optString("kind")=="quotation_revisions" -> "Edit quote dates and notes"
                        edit.optString("kind")=="interior_cutlist_projects" && edit.getJSONObject("fields").has("customer_name") -> "Edit cutlist"
                        edit.optString("kind").endsWith("_projects") || edit.optString("kind")=="construction_boq_documents" -> "Rename offline"
                        else -> "Edit offline"
                    }
                    card(row.optString("title"),row.optString("detail")+" · "+hint){editor(edit)}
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
        card("Open $section online"){full(fullPage)}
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
        val scope=data.getString("scope")
        val pending=pendingFor(original)
        val edit=pending?.getJSONObject("body")?:original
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
            else -> "Changes sync to the business record when online"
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
                    if(shortKey in setOf("unit_rate","quantity","discount","validity_days")){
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
        val builder=AlertDialog.Builder(this).setTitle(if(draft)"$module draft" else "Edit $module")
            .setView(ScrollView(this).apply { addView(form) }).setNegativeButton("Cancel",null)
            .setPositiveButton(if(conflict)"Replace cloud copy" else "Save & sync",null)
        if(pending!=null)builder.setNeutralButton("Discard",null)
        val d=builder.show()
        dialog=d
        fun commit(remove:Boolean){
            if(scope!=data.optString("scope") || session!=LocalWork.session(this))return toast("Please refresh your session")
            val updated=JSONObject(edit.toString())
            if(!remove){
                val values=JSONObject(fields.toString())
                inputs.forEach { (key,input)->values.put(key,input.text.toString()) }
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
    private fun pendingCard(item:JSONObject){
        val edit=item.getJSONObject("body")
        val fields=edit.getJSONObject("fields")
        val summary=fields.keys().asSequence().map { fields.optString(it) }.filter { it.isNotBlank() }.joinToString(" · ").take(130)
        card(edit.getString("section")+" · "+item.optString("error","Sync pending"),summary){editor(edit)}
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
