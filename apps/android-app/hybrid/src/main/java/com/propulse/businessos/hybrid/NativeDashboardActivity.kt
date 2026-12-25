package com.propulse.businessos.hybrid

import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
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
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.ComponentActivity
import org.json.JSONObject

/**
 * First native-rendered migration slice. The dashboard uses the existing
 * encrypted, scoped module reader; it never loads a page or requests a new
 * session. Other destinations explicitly return to the existing workspace.
 * This entry point is available only in debuggable local-first packages.
 */
class NativeDashboardActivity : ComponentActivity() {
    companion object {
        internal fun available(context: Context): Boolean =
            (context.applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE) != 0 &&
                ModuleRuntime.enabled(context)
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

    private data class Snapshot(
        val owner: String, val key: String, val version: String,
        val issued: Long, val expires: Long, val props: JSONObject,
    )

    private val invalidated: (String?) -> Unit = { module ->
        if (module == null || module == "dashboard") {
            handler.post {
                if (active) {
                    epoch++
                    reading = false
                    clear("Access needs verification. Reconnect and sync from the existing workspace.")
                    refresh()
                }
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
            addView(label("Business OS", 21f, Color.WHITE, true),
                LinearLayout.LayoutParams(0, -2, 1f))
            addView(Button(this@NativeDashboardActivity).apply {
                text = "Back"
                setOnClickListener { finish() }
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
        ChatFiles.scope(this) == value.owner && QuotationRuntime.key(this) == value.key &&
            NativeDashboardPolicy.current(value.issued, value.expires, System.currentTimeMillis(), value.version)

    private fun clear(message: String) {
        snapshot = null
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
        val previous = snapshot?.takeIf { it.owner == owner && it.key == key }
        reading = true
        val ticket = ++epoch
        val app = applicationContext
        LocalWork.io.execute {
            val result = runCatching {
                val reply = ModuleRuntime.read(app, Uri.parse("/dashboard"), key,
                    previous?.version.orEmpty()) ?: return@runCatching null
                val version = reply.getString("version")
                val issued = reply.getLong("verified")
                val expires = reply.getLong("expires")
                if (!NativeDashboardPolicy.current(issued, expires, System.currentTimeMillis(), version)) {
                    return@runCatching null
                }
                val props = if (reply.optBoolean("unchanged")) {
                    previous?.takeIf { it.version == version }?.props ?: return@runCatching null
                } else {
                    if (reply.optString("module") != "dashboard") return@runCatching null
                    reply.getJSONObject("props")
                }
                if (ChatFiles.scope(app) != owner || QuotationRuntime.key(app) != key) return@runCatching null
                Snapshot(owner, key, version, issued, expires, props)
            }.getOrNull()
            handler.post {
                if (!active || ticket != epoch || isFinishing || isDestroyed) return@post
                reading = false
                if (result == null || !permitted(result)) {
                    clear("Saved dashboard unavailable. Open the existing workspace and sync.")
                    return@post
                }
                val redraw = snapshot?.version != result.version || snapshot?.key != result.key
                snapshot = result
                status.text = if (SavedWebsite.connected(this)) "Saved dashboard · connected" else "Saved dashboard · offline"
                if (redraw) render(result.props)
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
        NativeDashboardPolicy.destination(href)?.let { target ->
            item.isFocusable = true
            item.setOnClickListener { navigate(target) }
        }
        parent.addView(item)
        return item
    }

    private fun navigate(target: String) {
        val value = snapshot ?: return
        if (!active || !permitted(value) || NativeDashboardPolicy.destination(target) == null) {
            clear("Dashboard access needs verification.")
            return
        }
        if (target == "/dashboard" || target == "/dashboard/") {
            scroll.smoothScrollTo(0, 0)
            return
        }
        // No new authorization is granted here. The destination keeps its
        // existing independent hosted/local module permission checks.
        WorkspaceActivity.nextPage.set(target)
        startActivity(Intent(this, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
        finish()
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
                        NativeDashboardPolicy.destination(href)?.let { target ->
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
