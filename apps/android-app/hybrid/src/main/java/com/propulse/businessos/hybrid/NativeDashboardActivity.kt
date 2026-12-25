package com.propulse.businessos.hybrid

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.runtime.*
import org.json.JSONObject

class NativeDashboardActivity : ComponentActivity() {
    companion object {
        internal fun available(context: Context): Boolean = ModuleRuntime.enabled(context)
    }

    private val handler = Handler(Looper.getMainLooper())
    private var active = false
    private var epoch = 0L
    private var reading = false
    private var snapshot by mutableStateOf<Snapshot?>(null)
    private var status by mutableStateOf("Opening saved workspace…")
    private var saving by mutableStateOf(false)
    private var route = "/dashboard"
    private val routeHistory = java.util.ArrayDeque<String>()

    private data class Snapshot(
        val owner: String, val key: String, val version: String, val route: String,
        val issued: Long, val expires: Long, val props: JSONObject, val pending: JSONObject?,
        val projectEdit: JSONObject?,
    )

    private val invalidated: (String?) -> Unit = { module ->
        handler.post {
            val current = NativeDashboardPolicy.module(route)
            if (active && (module == null || module == current ||
                module == "projects" && current?.startsWith(ProjectWorkspaces.PREFIX) == true ||
                module == "quotations" && current?.startsWith(QuotationWorkspaces.PREFIX) == true ||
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
        intent.getStringExtra("nativePath")?.let { target ->
            val module = NativeDashboardPolicy.module(target)
            if (module == null || ModuleRuntime.module(Uri.parse(target), true) != module) {
                finish()
                return
            }
            route = target
        }
        setContent {
            BackHandler { back() }
            val view = snapshot
            key(view?.owner, view?.key, view?.route) {
                BusinessScreen(status, view?.route, view?.props, view?.pending, view?.projectEdit, saving,
                    ::back, ::navigate, ::saveRecord, ::refreshNow, ::openFull)
            }
        }
    }

    private fun openFull(target: String) {
        val safe = NativeDashboardPolicy.destination(target) ?: return
        startActivity(Intent(this, WorkspaceActivity::class.java).putExtra("path", safe)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
        finish()
    }

    private fun back() {
        if (routeHistory.isEmpty()) finish() else open(routeHistory.removeLast())
    }

    private fun navigate(target: String) {
        val view = snapshot ?: return
        if (!active || !permitted(view) || route == target) return
        val module = NativeDashboardPolicy.module(target) ?: return
        if (ModuleRuntime.module(Uri.parse(target), true) != module) return
        if (routeHistory.size >= 64) routeHistory.removeFirst()
        routeHistory.addLast(route)
        open(target)
    }

    private fun open(target: String) {
        epoch++
        reading = false
        route = target
        clear("Opening saved workspace…")
        refresh()
    }

    private fun refreshNow() {
        if (!active) return
        status = if (SavedWebsite.connected(this)) "Refreshing workspace…" else "Offline · showing saved copy"
        epoch++
        reading = false
        if (SavedWebsite.connected(this)) {
            val origin = getString(R.string.business_os_origin)
            val agent = runCatching { android.webkit.WebSettings.getDefaultUserAgent(this) }.getOrDefault("")
            runCatching {
                HybridSync.refresh(applicationContext, Uri.parse(origin + route), agent, true,
                    active = { active && !isFinishing && !isDestroyed },
                    priority = Uri.parse(origin + route)) {
                    handler.post { if (active && !isFinishing && !isDestroyed) refresh() }
                }
            }
        }
        refresh()
    }

    override fun onResume() {
        super.onResume()
        if (!available(this) || isFinishing) return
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
        clear("Opening saved dashboard…")
        super.onPause()
    }

    private fun permitted(value: Snapshot): Boolean =
        value.route == route && ChatFiles.scope(this) == value.owner && QuotationRuntime.key(this) == value.key &&
            NativeDashboardPolicy.current(value.issued, value.expires, System.currentTimeMillis(), value.version)

    private fun clear(message: String) {
        snapshot = null
        saving = false
        status = message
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
        val module = NativeDashboardPolicy.module(requested) ?: return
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
                if (!NativeDashboardPolicy.current(issued, expires, System.currentTimeMillis(), version)) {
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
                val projectId = ProjectWorkspaces.id(module)
                val projectEdit = if (projectId == null) null else if (previous != null && previous.props === props)
                    previous.projectEdit else {
                    val menu = app.getSharedPreferences("mobile_identity", Context.MODE_PRIVATE).getString("menu", null)
                    val versionCode = props.optJSONObject("data")?.optJSONObject("projectRaw")?.optInt("version") ?: 0
                    if (menu.isNullOrBlank() || versionCode <= 0) null
                    else ProjectEdit.read(app, owner, menu, projectId, versionCode)
                }
                val pending = when {
                    leadId != null && props.optJSONObject("permissions")?.opt("manage") == true ->
                        Edits.read(app).optJSONObject("$owner:leads:$leadId")
                    projectEdit != null -> Edits.read(app).optJSONObject("$owner:projects:$projectId")
                    else -> null
                }
                if (ChatFiles.scope(app) != owner || QuotationRuntime.key(app) != key) return@runCatching null
                Snapshot(owner, key, version, requested, issued, expires, props, pending, projectEdit)
            }.getOrNull()
            handler.post {
                if (!active || ticket != epoch || isFinishing || isDestroyed) return@post
                reading = false
                if (result == null || !permitted(result)) {
                    clear("Saved workspace unavailable. Check access and sync from the workspace.")
                    return@post
                }
                snapshot = result
                status = if (SavedWebsite.connected(this)) "On this phone · Connected" else "On this phone · Offline"
            }
        }
    }

    private fun saveRecord(inputs: Map<String, String>) {
        if (saving || inputs["name"].isNullOrBlank()) return
        val value = snapshot ?: return
        if (!active || !permitted(value) || value.pending != null) return
        if (businessPage(route, value.props, value.pending, value.projectEdit)?.editable != true) return
        val project = value.projectEdit
        val recordData = project ?: value.props.optJSONObject("lead") ?: return
        val original = project?.optJSONObject("fields") ?: recordData
        val record = recordData.optString("id")
        val revision = recordData.optInt("version", 0)
        val kind = if (project == null) "leads" else "projects"
        val labels = if (project == null) leadFields else projectFields
        val patch = JSONObject()
        for ((field, text) in inputs) {
            if (field !in labels || text.length > 10000) return
            if (text != original.label(field)) patch.put(field, text)
        }
        if (patch.length() == 0) return
        val request = JSONObject().put("id", java.util.UUID.randomUUID().toString()).put("kind", kind)
            .put("record", record).put("version", revision).put("patch", patch)
        saving = true
        val app = applicationContext
        LocalWork.io.execute {
            val result = runCatching {
                require(QuotationRuntime.key(app) == value.key && ChatFiles.scope(app) == value.owner)
                require(NativeDashboardPolicy.current(value.issued, value.expires, System.currentTimeMillis(), value.version))
                PhoneForms.enqueue(app, value.owner, Uri.parse(value.route.substringBefore('?')), request.toString())
            }.getOrElse { JSONObject() }
            handler.post {
                if (!active || !permitted(value) || isFinishing || isDestroyed) return@post
                saving = false
                val message = when {
                    result.optBoolean("queued") -> "Saved on phone · sync pending"
                    result.optString("reason") == "pending" -> "An earlier edit is still pending."
                    result.optString("reason") == "stale" -> "Record changed. Sync before editing."
                    else -> "Edit not saved. Check access and storage."
                }
                Toast.makeText(this, message, Toast.LENGTH_LONG).show()
                refresh()
            }
        }
    }
}
