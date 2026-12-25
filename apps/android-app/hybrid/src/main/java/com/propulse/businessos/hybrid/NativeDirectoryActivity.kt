package com.propulse.businessos.hybrid

import android.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.content.res.ColorStateList
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.view.WindowInsets
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import org.json.JSONObject

/**
 * Native dashboard and CRM migration slice. Supported screens use the existing
 * encrypted, scoped module reader without loading a web page. Other destinations
 * explicitly return to the existing workspace.
 * This entry point requires per-account sync consent.
 */
class NativeDirectoryActivity : ComponentActivity() {
    companion object {
        internal fun available(context: Context): Boolean =
            ModuleRuntime.enabled(context) && PhoneSync.enabled(context)
    }

    private val accent = Color.rgb(136, 53, 43)
    private val ink = Color.rgb(44, 30, 30)
    private val muted = Color.rgb(111, 91, 85)
    private val handler = Handler(Looper.getMainLooper())
    private lateinit var body: LinearLayout
    private lateinit var scroll: ScrollView
    private lateinit var status: TextView
    private var active = false
    private var epoch = 0L
    private var reading = false
    private var snapshot: Snapshot? = null
    private var route = "/dashboard"
    private val routeHistory = java.util.ArrayDeque<String>()
    private var searchDialog: AlertDialog? = null
    private lateinit var toolbarTitle: TextView

    private data class Snapshot(
        val owner: String, val key: String, val version: String, val route: String,
        val issued: Long, val expires: Long, val props: JSONObject, val pending: JSONObject?,
    )

    private val invalidated: (String?) -> Unit = { module ->
        handler.post {
            val current = NativeDirectoryPolicy.module(route)
            if (active && (module == null || module == current ||
                module == "projects" && current?.startsWith(ProjectWorkspaces.PREFIX) == true ||
                module == "leads" && current?.startsWith(LeadWorkspaces.PREFIX) == true)) {
                    epoch++
                    reading = false
                    clear("Access needs verification. Reconnect and sync from the existing workspace.")
                    refresh()
            }
        }
    }
    private val tick = object : Runnable {
        override fun run() {
            if (!active) return
            val value = snapshot
            if (value != null && !permitted(value)) {
                epoch++
                reading = false
                clear("Dashboard access needs verification.")
            }
            refresh()
            handler.postDelayed(this, 2000L)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (!available(this)) { finish(); return }
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.rgb(248, 244, 241))
            setOnApplyWindowInsetsListener { view, insets ->
                if (android.os.Build.VERSION.SDK_INT >= 30) {
                    val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
                    view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
                } else {
                    @Suppress("DEPRECATION")
                    view.setPadding(insets.systemWindowInsetLeft, insets.systemWindowInsetTop,
                        insets.systemWindowInsetRight, insets.systemWindowInsetBottom)
                }
                insets
            }
        }
        val toolbar = LinearLayout(this).apply {
            gravity = Gravity.CENTER_VERTICAL
            background = GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT,
                intArrayOf(accent, Color.rgb(189, 92, 63)))
            setPadding(dp(16), dp(10), dp(12), dp(10))
            toolbarTitle = label("Business OS", 21f, Color.WHITE, true)
            addView(toolbarTitle, LinearLayout.LayoutParams(0, -2, 1f))
            addView(Button(this@NativeDirectoryActivity).apply {
                text = "Back"
                setOnClickListener { goBack() }
            })
        }
        root.addView(toolbar)
        status = label("Opening saved dashboard…", 13f, muted).apply {
            setPadding(dp(16), dp(10), dp(16), dp(8))
        }
        root.addView(status)
        body = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(14), 0, dp(14), dp(18))
        }
        scroll = ScrollView(this).apply {
            isFillViewport = true
            addView(body)
        }
        root.addView(scroll, LinearLayout.LayoutParams(-1, 0, 1f))
        setContentView(root)
        intent.getStringExtra("nativeRoute")?.let { initial ->
            val expected = NativeDirectoryPolicy.module(initial)
            if (expected == null || ModuleRuntime.module(Uri.parse(initial), true) != expected) {
                finish()
                return
            }
            openNative(initial)
        }
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() { goBack() }
        })
    }

    override fun onResume() {
        super.onResume()
        if (!available(this) || !::body.isInitialized) return
        active = true
        OfflineGrant.invalidated = invalidated
        handler.removeCallbacks(tick)
        tick.run()
    }

    override fun onPause() {
        active = false
        epoch++
        reading = false
        handler.removeCallbacks(tick)
        if (OfflineGrant.invalidated === invalidated) OfflineGrant.invalidated = null
        if (::body.isInitialized) clear("Opening saved dashboard…")
        super.onPause()
    }

    private fun permitted(value: Snapshot): Boolean =
        PhoneSync.enabled(this) && value.route == route && ChatFiles.scope(this) == value.owner && QuotationRuntime.key(this) == value.key &&
            NativeDirectoryPolicy.current(value.issued, value.expires, System.currentTimeMillis(), value.version)

    private fun clear(message: String) {
        snapshot = null
        searchDialog?.dismiss()
        searchDialog = null
        body.removeAllViews()
        status.text = message
    }

    private fun refresh() {
        if (!active || reading) return
        val owner = ChatFiles.scope(this)
        val key = QuotationRuntime.key(this)
        if (owner.isEmpty() || key == null) {
            clear("Sign in and sync the dashboard first.")
            return
        }
        val requested = route
        val module = NativeDirectoryPolicy.module(requested) ?: return
        val page = Uri.parse(requested)
        if (ModuleRuntime.module(page, true) != module) {
            clear("This route does not identify a supported workspace.")
            return
        }
        val previous = snapshot?.takeIf { it.owner == owner && it.key == key && it.route == requested }
        reading = true
        val ticket = ++epoch
        val app = applicationContext
        LocalWork.io.execute {
            val result = runCatching {
                val reply = ModuleRuntime.read(app, page, key,
                    previous?.version.orEmpty()) ?: return@runCatching null
                val version = reply.getString("version")
                val issued = reply.getLong("verified")
                val expires = reply.getLong("expires")
                if (!NativeDirectoryPolicy.current(issued, expires, System.currentTimeMillis(), version)) {
                    return@runCatching null
                }
                val props = if (reply.optBoolean("unchanged")) {
                    previous?.takeIf { it.version == version }?.props ?: return@runCatching null
                } else {
                    if (reply.optString("module") != module) return@runCatching null
                    reply.getJSONObject("props")
                }
                if (ChatFiles.scope(app) != owner || QuotationRuntime.key(app) != key) return@runCatching null
                val leadId = LeadWorkspaces.id(module)
                val pending = if (leadId != null && props.optJSONObject("permissions")?.opt("manage") == true)
                    Edits.read(app).optJSONObject("$owner:leads:$leadId") else null
                if (ChatFiles.scope(app) != owner || QuotationRuntime.key(app) != key) return@runCatching null
                Snapshot(owner, key, version, requested, issued, expires, props, pending)
            }.getOrNull()
            handler.post {
                if (!active || ticket != epoch || isFinishing || isDestroyed) return@post
                reading = false
                if (result == null || !permitted(result)) {
                    clear("Directory unavailable. Check sync or use saved records.")
                    button(box(body), "Open workspace records") {
                        if (active && owner == ChatFiles.scope(this) && key == QuotationRuntime.key(this)) {
                            startActivity(Intent(this, WorkspaceActivity::class.java)
                                .putExtra("path",route.substringBefore('?'))
                                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
                            finish()
                        }
                    }
                    return@post
                }
                val redraw = snapshot?.version != result.version || snapshot?.key != result.key ||
                    snapshot?.pending?.toString() != result.pending?.toString()
                snapshot = result
                status.text = if (SavedWebsite.connected(this)) "Saved workspace · connected" else "Saved workspace · offline"
                if (redraw) when (module) {
                    "dashboard" -> render(result.props)
                    "leads" -> renderLeads(result.props)
                    in NativeRegister.titles.keys -> renderRegister(module)
                    "projects" -> showDirectory()
                    "quotations" -> renderQuotations(result.props)
                    else -> if (module.startsWith(ProjectWorkspaces.PREFIX)) showProject(result.props)
                            else renderLead(result.props, result.pending)
                }
            }
        }
    }

    private fun dp(n: Int) = (n * resources.displayMetrics.density + 0.5f).toInt()
    private fun label(value: String, size: Float, color: Int = ink, bold: Boolean = false) =
        TextView(this).apply {
            text = value
            textSize = size
            setTextColor(color)
            if (bold) setTypeface(null, Typeface.BOLD)
        }

    private fun box(parent: LinearLayout): LinearLayout {
        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = GradientDrawable().apply {
                setColor(Color.WHITE)
                cornerRadius = dp(16).toFloat()
                setStroke(dp(1), Color.rgb(238, 228, 223))
            }
            setPadding(dp(14), dp(14), dp(14), dp(14))
        }
        parent.addView(card, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(10) })
        return card
    }

    private fun heading(parent: LinearLayout, text: String) {
        parent.addView(label(text, 19f, ink, true).apply {
            setPadding(0, 0, 0, dp(8))
        })
    }

    private fun rows(data: JSONObject, name: String): List<JSONObject> {
        val array = data.optJSONArray(name) ?: return emptyList()
        return (0 until array.length()).mapNotNull { array.optJSONObject(it) }
    }

    private fun row(parent: LinearLayout, title: String, detail: String, href: String = ""): LinearLayout {
        val item = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(0, dp(10), 0, dp(10))
            addView(label(title, 16f, ink, true))
            if (detail.isNotBlank()) addView(label(detail, 13f, muted).apply { setPadding(0, dp(3), 0, 0) })
        }
        NativeDirectoryPolicy.destination(href)?.let { target ->
            item.isFocusable = true
            item.setOnClickListener { navigate(target) }
        }
        parent.addView(item)
        return item
    }

    private fun navigate(target: String) {
        val value = snapshot ?: return
        if (!active || !permitted(value) || NativeDirectoryPolicy.destination(target) == null) {
            clear("Dashboard access needs verification.")
            return
        }
        val native = NativeDirectoryPolicy.module(target)
        if (native != null && ModuleRuntime.module(Uri.parse(target), true) == native) {
            if (target == route) {
                scroll.smoothScrollTo(0, 0)
                return
            }
            if (routeHistory.size >= 30) routeHistory.removeFirst()
            routeHistory.addLast(route)
            openNative(target)
            return
        }
        openExisting(target)
    }

    private fun openExisting(target: String) {
        val value = snapshot ?: return
        if (!active || !permitted(value) || NativeDirectoryPolicy.destination(target) == null) return
        // Unsupported workflows stay in the existing independent authority path.
        startActivity(Intent(this, WorkspaceActivity::class.java).putExtra("path",target)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
        finish()
    }

    private fun openNative(target: String) {
        epoch++
        reading = false
        route = target
        toolbarTitle.text = when (NativeDirectoryPolicy.module(route)) {
            "dashboard" -> "Business OS"
            "leads" -> "Leads & CRM"
            "quotations" -> "Quotations"
            "projects" -> if (route == "/dashboard/customers") "Customers" else "Projects"
            else -> NativeRegister.titles[NativeDirectoryPolicy.module(route)] ?: if (NativeProjects.module(route) != null) "Project overview" else "Lead details"
        }
        clear("Opening saved workspace…")
        scroll.scrollTo(0, 0)
        refresh()
    }

    private fun goBack() {
        if (routeHistory.isEmpty()) finish()
        else openNative(routeHistory.removeLast())
    }

    private fun button(parent: LinearLayout, title: String, action: () -> Unit) {
        parent.addView(Button(this).apply {
            text = title
            isAllCaps = false
            setOnClickListener { action() }
        })
    }

    private fun strings(data: JSONObject, vararg keys: String): String =
        keys.mapNotNull { key ->
            data.opt(key)?.takeUnless { it == JSONObject.NULL }?.toString()?.takeIf { it.isNotBlank() }
        }.joinToString(" · ")

    private fun searchLeads() {
        val value = snapshot ?: return
        if (!permitted(value) || !value.props.optBoolean("directoryComplete")) return
        val before = route
        val uri = Uri.parse(before)
        val input = EditText(this).apply {
            hint = "Name, phone, location or lead number"
            setSingleLine()
            filters = arrayOf(android.text.InputFilter.LengthFilter(120))
            setText(uri.getQueryParameter("q").orEmpty())
        }
        searchDialog?.dismiss()
        searchDialog = AlertDialog.Builder(this).setTitle("Search leads")
            .setView(input).setNegativeButton("Cancel", null)
            .setPositiveButton("Search") { _, _ ->
                val query = input.text.toString().trim()
                if (route != before || !active || snapshot?.let(::permitted) != true ||
                    query.any { it.isISOControl() }) return@setPositiveButton
                val builder = Uri.parse("/dashboard/crm/leads").buildUpon()
                for (key in uri.queryParameterNames) if (key !in setOf("q", "page"))
                    builder.appendQueryParameter(key, uri.getQueryParameter(key))
                if (query.isNotBlank()) builder.appendQueryParameter("q", query)
                navigate(builder.build().toString())
            }.show()
    }

    private fun renderRegister(module:String, term:String="", offset:Int=0, selected:Int?=null, lineOffset:Int=0){
        val state=snapshot?:return
        if(!active || !permitted(state) || NativeDirectoryPolicy.module(route)!=module)return
        val page=(if(selected==null) NativeRegister.page(module,state.props,state.owner,term,offset)
            else NativeRegister.lines(module,state.props,state.owner,selected,lineOffset))
        if(page==null){
            Toast.makeText(this,"No saved detail for this record",Toast.LENGTH_SHORT).show()
            if(selected==null)clear("Sync this register and retry.")
            return
        }
        body.removeAllViews()
        val list=box(body)
        heading(list,page.summary)
        if(selected==null){
            val input=EditText(this).apply {
                hint="Find in saved records"
                setSingleLine(true)
                setText(term)
            }
            list.addView(input)
            button(list,"Search"){renderRegister(module,input.text.toString().trim())}
            if(term.isNotEmpty())button(list,"Clear"){renderRegister(module)}
            if(module=="finance")button(list,"Expenses"){navigate("/dashboard/finance?tab=expenses")}
            if(module=="expenses")button(list,"Invoices"){navigate("/dashboard/finance")}
        }else button(list,"Back to list"){renderRegister(module,term,offset)}
        if(page.rows.isEmpty())list.addView(label("No matching entries.",14f,muted))
        for(record in page.rows){
            val item=row(list,record.name,record.detail)
            if(selected==null && (module=="cutlist" || module=="boq")){
                item.isFocusable=true
                item.setOnClickListener {renderRegister(module,term,offset,record.index)}
            }
        }
        fun move(delta:Int){
            if(selected==null)renderRegister(module,term,offset+delta)
            else renderRegister(module,term,offset,selected,lineOffset+delta)
        }
        if((if(selected==null)offset else lineOffset)>0)button(list,"Previous"){move(-25)}
        if(page.more)button(list,"Next"){move(25)}
        button(list,"Records and draft editors"){openExisting(route.substringBefore('?'))}
        scroll.scrollTo(0,0)
    }

    private fun renderQuotations(props: JSONObject) {
        val selection = props.optJSONObject("selection")
            ?: return clear("Sync quotations and retry.")
        val page = selection.optInt("page")
        val total = selection.optInt("total", -1)
        val shared = selection.optString("viewStatus") == "shared"
        val records = rows(props, "records")
        if (page !in 1..200 || total !in 0..5000 ||
            records.size != minOf(25, (total - (page - 1) * 25).coerceAtLeast(0))) {
            return clear("Sync quotations and retry.")
        }
        body.removeAllViews()
        val list = box(body)
        heading(list, if (shared) "Shared quotations ($total)" else "Quotations ($total)")
        val query = selection.optString("query")
        val input = EditText(this).apply {
            setSingleLine(true)
            hint = "Quotation number"
            setText(query)
            filters = arrayOf(android.text.InputFilter.LengthFilter(100))
        }
        list.addView(input)
        fun select(term: String, onlyShared: Boolean, number: Int) {
            val uri = Uri.parse("/dashboard/quotations").buildUpon()
            if (term.isNotBlank()) uri.appendQueryParameter("q", term.trim())
            if (onlyShared) uri.appendQueryParameter("status", "shared")
            if (number > 1) uri.appendQueryParameter("page", number.toString())
            val target = uri.build()
            if (QuotationDirectory.accepts(target)) navigate(target.toString())
            else input.error = "Enter a valid quotation number"
        }
        button(list, "Search") { select(input.text.toString(), shared, 1) }
        button(list, if (shared) "Show all" else "Shared only") { select(query, !shared, 1) }
        if (records.isEmpty()) list.addView(label("No matching saved quotations.", 14f, muted))
        records.forEach { record ->
            val state = when {
                !record.optBoolean("hasIssued") -> "Draft"
                props.optBoolean("sharingAvailable") && record.optBoolean("issuedShared") -> "Shared"
                else -> "Issued"
            }
            row(list, record.optString("quotationNumber"), state)
        }
        if (page > 1) button(list, "Previous") { select(query, shared, page - 1) }
        if (page * 25 < total) button(list, "Next") { select(query, shared, page + 1) }
        button(list, "Edit quotation drafts") { openExisting(route) }
    }

    private fun showDirectory(term: String = "", offset: Int = 0) {
        val value = snapshot ?: return
        if (!active || !permitted(value)) return clear("Reopen the saved workspace.")
        val page = NativeProjects.page(route, value.props, term, offset)
            ?: return clear("Sync this directory before opening it.")
        body.removeAllViews()
        val list = box(body)
        heading(list, page.title)
        val input = EditText(this).apply {
            hint = "Search saved records"
            setSingleLine(true)
            setText(term)
        }
        list.addView(input)
        fun current() = active && snapshot?.version == value.version && permitted(value)
        button(list, "Search") {
            if (current()) showDirectory(input.text.toString())
        }
        if (term.isNotBlank()) button(list, "Clear search") { if (current()) showDirectory() }
        for (item in page.items) row(list, item.title, item.description, item.target)
        if (page.items.isEmpty()) list.addView(label("No matching saved records.", 14f, muted))
        if (offset > 0) button(list, "Previous") { if (current()) showDirectory(term, offset - 25) }
        if (page.more) button(list, "Next") { if (current()) showDirectory(term, offset + 25) }
        scroll.scrollTo(0, 0)
    }

    private fun showProject(props: JSONObject) {
        val fields = NativeProjects.overview(route, props)
            ?: return clear("Project unavailable. Sync and retry.")
        body.removeAllViews()
        val details = box(body)
        heading(details, fields.first().second)
        fields.drop(1).forEach { (name, value) -> row(details, name, value) }
        button(details, "All projects") { navigate("/dashboard/projects") }
        button(details, "Project records and drafts") { openExisting(route) }
    }

    private fun renderLeads(props: JSONObject) {
        body.removeAllViews()
        val summary = box(body)
        heading(summary, "Leads & CRM")
        val complete = props.optBoolean("directoryComplete")
        if (complete) {
            val query = Uri.parse(route).getQueryParameter("q").orEmpty()
            summary.addView(label(props.optInt("count").toString() + " leads", 18f, accent, true))
            button(summary, if (query.isBlank()) "Search leads" else "Search: $query") { searchLeads() }
            if (Uri.parse(route).encodedQuery != null)
                button(summary, "Clear filters") { navigate("/dashboard/crm/leads") }
            rows(props, "tabs").forEach { tab ->
                val target = tab.optString("href")
                if (NativeDirectoryPolicy.module(target) == "leads" && ModuleRuntime.module(Uri.parse(target), true) == "leads")
                    button(summary, tab.optString("label") +
                        if (tab.isNull("count")) "" else " (" + tab.optString("count") + ")") { navigate(target) }
            }
        } else summary.addView(label("Only the previously saved lead list is available. Sync the full directory to search and filter.", 14f, muted))
        val list = box(body)
        heading(list, "Lead records")
        val items = rows(props, "rows")
        if (items.isEmpty()) list.addView(label("No leads in this view.", 14f, muted))
        items.forEach { item ->
            val target = "/dashboard/crm/leads/" + item.optString("id")
            val detail = strings(item, "number", "stageName", "priority", "phone", "location", "category")
            row(list, item.optString("name"), detail,
                if (NativeDirectoryPolicy.module(target)?.startsWith(LeadWorkspaces.PREFIX) == true) target else "")
        }
        if (complete) {
            for ((key, title) in listOf("prevHref" to "Previous page", "nextHref" to "Next page")) {
                val target = props.optString(key)
                if (NativeDirectoryPolicy.module(target) == "leads")
                    button(list, title) { navigate(target) }
            }
            list.addView(label("Page " + props.optInt("page", 1), 13f, muted))
        }
        button(summary, "Edit CRM records") { openExisting(route) }
    }

    private fun renderLead(props: JSONObject, pending: JSONObject?) {
        body.removeAllViews()
        val lead = props.optJSONObject("lead") ?: return clear("Lead details unavailable.")
        val state = props.optJSONObject("state") ?: return clear("Lead details unavailable.")
        val permissions = props.optJSONObject("permissions") ?: return clear("Lead access needs verification.")
        if (permissions.opt("view") != true ||
            NativeDirectoryPolicy.module(route) != LeadWorkspaces.PREFIX + lead.optString("id")) {
            return clear("Lead access needs verification.")
        }
        val info = box(body)
        heading(info, lead.optString("name"))
        info.addView(label(strings(lead, "lead_number", "lifecycle", "priority"), 14f, muted))
        row(info, "Stage", state.optString("stageName"))
        for ((key, title) in listOf("phone" to "Phone", "email" to "Email",
            "location" to "Location", "company_name" to "Company", "project_size" to "Project size",
            "service_type" to "Service", "notes" to "Requirement summary")) {
            val detail = strings(lead, key)
            if (detail.isNotBlank()) row(info, title, detail)
        }
        val followup = strings(lead, "next_follow_up_at")
        if (followup.isNotBlank()) row(info, "Next follow-up", followup)
        if (permissions.opt("viewQuote") == true) {
            val quotes = box(body)
            heading(quotes, "Quotations")
            val items = rows(props, "quotes")
            if (items.isEmpty()) quotes.addView(label("No saved quotations.", 14f, muted))
            items.forEach { row(quotes, it.optString("number"), strings(it, "status", "amount")) }
        }
        val history = box(body)
        heading(history, "Activity history")
        val activities = rows(props, "history")
        if (activities.isEmpty()) history.addView(label("No saved activity on this page.", 14f, muted))
        activities.forEach { item -> row(history, item.optString("title"), strings(item, "body", "at")) }
        val page = props.optInt("historyPage", 1)
        val total = props.optInt("historyTotal", 0)
        fun pageLink(target: Int) = Uri.parse("/dashboard/crm/leads/" + lead.optString("id"))
            .buildUpon().appendQueryParameter("page", target.toString()).build().toString()
        if (page > 1) button(history, "Previous activity page") { navigate(pageLink(page - 1)) }
        if (page * 25 < total && page < 200) button(history, "Next activity page") { navigate(pageLink(page + 1)) }
        history.addView(label("Page $page · $total activities", 13f, muted))
        if (pending != null && permissions.opt("manage") == true) {
            val pendingCard = box(body)
            heading(pendingCard, if (pending.has("error")) "Saved edit needs review" else "Saved on phone · sync pending")
            pending.optJSONObject("body")?.optJSONObject("fields")?.let { fields ->
                for ((key, title) in nativeLeadFields) row(pendingCard, title, strings(fields, key))
            }
            if (pending.has("error")) pendingCard.addView(label(pending.optString("error"), 14f, accent))
            button(pendingCard, "Review pending changes") {
                val current = snapshot ?: return@button
                if (active && permitted(current))
                    startActivity(Intent(this, WorkspaceActivity::class.java).putExtra("path", "/dashboard/crm/leads"))
            }
        } else if (permissions.opt("manage") == true) button(info, "Edit lead") { editLead() }
        button(info, "More CRM actions") { openExisting(route) }
    }

    private val nativeLeadFields = linkedMapOf("name" to "Name", "phone" to "Phone",
        "location" to "Location", "notes" to "Requirement summary")

    private fun editLead() {
        val value = snapshot ?: return
        val lead = value.props.optJSONObject("lead") ?: return
        if (!active || !permitted(value) || value.pending != null ||
            value.props.optJSONObject("permissions")?.opt("manage") != true) return
        val record = lead.optString("id")
        val revision = lead.optInt("version", 0)
        if (revision <= 0 || NativeDirectoryPolicy.module(route) != LeadWorkspaces.PREFIX + record) return
        val fields = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(18), dp(8), dp(18), dp(12))
        }
        val inputs = linkedMapOf<String, EditText>()
        for ((key, title) in nativeLeadFields) {
            fields.addView(label(title, 14f, muted))
            val input = EditText(this).apply {
                if (key == "phone") inputType = android.text.InputType.TYPE_CLASS_PHONE
                else if (key == "notes") minLines = 3
                else setSingleLine()
                filters = arrayOf(android.text.InputFilter.LengthFilter(10000))
                setText(strings(lead, key))
            }
            inputs[key] = input
            fields.addView(input)
        }
        val requestId = java.util.UUID.randomUUID().toString()
        val dialog = AlertDialog.Builder(this).setTitle("Edit lead")
            .setView(ScrollView(this).apply { addView(fields) })
            .setNegativeButton("Cancel", null).setPositiveButton("Save on phone", null).create()
        searchDialog?.dismiss()
        searchDialog = dialog
        dialog.show()
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener {
            if (!active || !permitted(value)) { dialog.dismiss(); return@setOnClickListener }
            val patch = JSONObject()
            inputs.forEach { (key, input) ->
                val text = input.text.toString()
                if (text != strings(lead, key)) patch.put(key, text)
            }
            if (patch.length() == 0) { dialog.dismiss(); return@setOnClickListener }
            if (inputs.getValue("name").text.isBlank()) {
                inputs.getValue("name").error = "Enter a name"
                return@setOnClickListener
            }
            val request = JSONObject().put("id", requestId).put("kind", "leads")
                .put("record", record).put("version", revision).put("patch", patch)
            val save = dialog.getButton(AlertDialog.BUTTON_POSITIVE)
            save.isEnabled = false
            val app = applicationContext
            LocalWork.io.execute {
                val result = runCatching {
                    require(QuotationRuntime.key(app) == value.key && ChatFiles.scope(app) == value.owner)
                    PhoneForms.enqueue(app, value.owner, Uri.parse("/dashboard/crm/leads/$record"), request.toString())
                }.getOrElse { JSONObject() }
                handler.post {
                    if (!active || !dialog.isShowing || !permitted(value)) return@post
                    if (result.optBoolean("queued")) {
                        dialog.dismiss()
                        Toast.makeText(this, "Saved on phone · sync pending", Toast.LENGTH_SHORT).show()
                        refresh()
                    } else {
                        save.isEnabled = true
                        val message = when (result.optString("reason")) {
                            "pending" -> "An earlier edit is still pending. Review it first."
                            "stale" -> "Lead changed. Reopen and sync before editing."
                            else -> "Edit not saved. Check permissions and available storage."
                        }
                        Toast.makeText(this, message, Toast.LENGTH_LONG).show()
                    }
                }
            }
        }
    }

    private fun render(props: JSONObject) {
        val position = scroll.scrollY
        body.removeAllViews()
        val hero = box(body)
        hero.addView(label(props.optString("greeting", "Good to see you") + ", " +
            props.optString("accountLabel"), 25f, accent, true))
        hero.addView(label(props.optString("dateLabel") + " · Your business at a glance", 13f, muted))
        val actions = rows(props, "actions")
        if (actions.isNotEmpty()) {
            heading(hero, "Quick actions")
            actions.forEach { row(hero, it.optString("title"), it.optString("detail"), it.optString("href")) }
        }
        val finance = props.optJSONObject("finance")
        val metrics = rows(props, "metrics")
        if (metrics.isNotEmpty() || finance != null) {
            val overview = box(body)
            heading(overview, "Business overview")
            val tiles = metrics.map { Triple(it.optString("title"), it.optString("value") + " · " +
                it.optString("detail"), it.optString("href")) }.toMutableList()
            finance?.let {
                tiles.add(Triple("Invoiced", it.optString("invoiced"), "/dashboard/finance?tab=invoices"))
                tiles.add(Triple("Recorded Expenses", it.optString("expenses"), "/dashboard/finance?tab=expenses"))
                tiles.add(Triple("Invoices Issued", it.optString("issuedCount"), "/dashboard/billing?kind=sales_invoice"))
                tiles.add(Triple("Bills Recorded", it.optString("recordedCount"), "/dashboard/billing?kind=purchase_bill"))
            }
            tiles.chunked(2).forEach { pair ->
                val line = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
                pair.forEach { (title, detail, href) ->
                    val tile = LinearLayout(this).apply {
                        orientation = LinearLayout.VERTICAL
                        setPadding(dp(6), dp(10), dp(6), dp(10))
                        addView(label(title, 13f, muted))
                        addView(label(detail, 17f, accent, true))
                        NativeDirectoryPolicy.destination(href)?.let { target ->
                            isFocusable = true
                            setOnClickListener { navigate(target) }
                        }
                    }
                    line.addView(tile, LinearLayout.LayoutParams(0, -2, 1f))
                }
                if (pair.size == 1) line.addView(View(this), LinearLayout.LayoutParams(0, 1, 1f))
                overview.addView(line)
            }
        }
        props.optJSONObject("team")?.let { team ->
            if (!team.isNull("active")) row(hero, "Active team members",
                team.optString("active") + if (team.isNull("total")) "" else " of " + team.optString("total"),
                "/dashboard/company/team")
        }
        val attention = box(body)
        heading(attention, "Needs Attention")
        rows(props, "attention").let { items ->
            if (items.isEmpty()) attention.addView(label("Nothing needs your attention right now.", 14f, muted))
            items.forEach { row(attention, it.optString("title"),
                it.optString("detail") + " · " + it.optString("status"), it.optString("href")) }
        }
        val projects = box(body)
        heading(projects, "Project Progress")
        rows(props, "projects").let { items ->
            if (items.isEmpty()) projects.addView(label("No active projects to display.", 14f, muted))
            items.forEach {
                val progress = it.optInt("step", -1)
                val item = row(projects, it.optString("name"), if (progress in 0..100)
                    "$progress% done" else "Not tracked", "/dashboard/projects/" + it.optString("id"))
                if (progress in 0..100) item.addView(ProgressBar(this, null,
                    android.R.attr.progressBarStyleHorizontal).apply {
                    max = 100
                    this.progress = progress
                    progressTintList = ColorStateList.valueOf(accent)
                    contentDescription = "Recorded work completed: $progress%"
                }, LinearLayout.LayoutParams(-1, dp(12)))
            }
        }
        if (finance != null) {
            val graph = rows(finance, "graph")
            if (graph.isNotEmpty()) {
                val card = box(body)
                heading(card, "Invoice value")
                card.addView(label("Issued invoices, last 7 months", 13f, muted))
                val max = graph.maxOfOrNull { it.optDouble("total", 0.0) }?.coerceAtLeast(1.0) ?: 1.0
                graph.forEach { month ->
                    card.addView(label(month.optString("name"), 13f, muted))
                    card.addView(ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply {
                        this.max = 100
                        progress = ((month.optDouble("total", 0.0) / max) * 100).toInt().coerceIn(0, 100)
                        progressTintList = ColorStateList.valueOf(accent)
                    }, LinearLayout.LayoutParams(-1, dp(14)))
                }
            }
            for ((key, title) in listOf("invoices" to "Recent Invoices", "expenses" to "Recent Expenses")) {
                val card = box(body)
                heading(card, title)
                val records = rows(props, key)
                if (records.isEmpty()) card.addView(label(if (key == "invoices")
                    "No invoices recorded yet." else "No expenses recorded yet.", 14f, muted))
                records.forEach { row(card, it.optString("party"),
                    listOf(it.optString("number"), it.optString("date"), it.optString("total"),
                        it.optString("status")).filter(String::isNotBlank).joinToString(" · "),
                    if (key == "invoices") "/dashboard/billing?kind=sales_invoice" else "/dashboard/billing?kind=purchase_bill") }
            }
        }
        val links = rows(props, "navigation")
        if (links.isNotEmpty()) {
            val menu = box(body)
            heading(menu, "Workspace")
            links.forEach { row(menu, it.optString("label"), "", it.optString("href")) }
        }
        scroll.post { if (active && snapshot != null) scroll.scrollTo(0, position) }
    }
}
