package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import android.webkit.WebResourceResponse
import org.json.JSONObject

/** Staged entry point. Never issue a hosted request for a local document. */
internal object QuotationRuntime {
    const val PATH = "/dashboard/device-quotation"
    private val versionPattern = Regex("[0-9a-f]{64}")

    fun key(c: Context): String? {
        val scope = ChatFiles.scope(c)
        if (scope.length != 73) return null
        val menu = c.getSharedPreferences("mobile_identity", Context.MODE_PRIVATE)
            .getString("menu", null) ?: return null
        if (!versionPattern.matches(menu)) return null
        return "editor:$scope:$menu:quotation-options"
    }

    fun refresh(c: Context, active: () -> Boolean) {
        val storageKey = key(c) ?: return
        val owner = ChatFiles.scope(c)
        fun current() = active() && storageKey == key(c) && PhoneSync.enabled(c, owner) && owner == ChatFiles.scope(c)
        if (!current()) return
        val prior = LocalWork.read(c, storageKey)
        val version = prior.optString("version").takeIf { prior.has("options") && versionPattern.matches(it) } ?: ""
        if (!current()) return
        val response = try {
            NativeCallApi(c, "").quotationOptions(owner, version)
        } catch (e: NativeCallApi.Failure) {
            if (e.apiResponse && e.status in listOf(401, 403, 404) && storageKey == key(c)) {
                try { LocalWork.forget(c, storageKey) } finally { OfflineGrant.invalidated?.invoke(PATH) }
            }
            return
        }
        if (!current() || response.getString("mobileScope") != owner) return
        val next = response.getString("version")
        require(versionPattern.matches(next))
        val value = if (next == version) prior else response
        require(value.has("options") && value.getString("mobileScope") == owner)
        val lease = OfflineGrant.duration("quotations",response.optLong("offlineSeconds",-1))
        if (current()) LocalWork.save(c, storageKey, value.put("verified", System.currentTimeMillis()).put("leaseMs",lease))
    }

    fun response(type: String, content: java.io.InputStream, workspace:Boolean=false) =
        WebResourceResponse(type, "UTF-8", 200, "OK", mapOf(
            "Cache-Control" to "no-store",
            "X-Content-Type-Options" to "nosniff",
            "Content-Security-Policy" to (if (workspace) "connect-src 'self'; media-src 'self' blob: data:; default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-src about:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'" else "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src data: blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
        ), content)

    fun serve(c: Context, uri: Uri, main: Boolean, mounted:(LeadQuotation.Source?)->Unit={}): WebResourceResponse? {
        val path = uri.encodedPath
        if (!main && path == "/_device/studio.js") return response("application/javascript", c.assets.open("studio/studio.js"))
        if (!main && path == "/_device/studio.css") return response("text/css", c.assets.open("studio/studio.css"))
        if (path != PATH) return null
        val html = runCatching {
            require(main)
            val storageKey = requireNotNull(key(c))
            val saved = LocalWork.read(c, storageKey)
            val owner = saved.getString("mobileScope")
            val issued = saved.getLong("verified")
            val duration = saved.optLong("leaseMs",OfflineGrant.DAY)
            require(versionPattern.matches(saved.optString("version")) && duration<=OfflineGrant.duration("quotations",Long.MAX_VALUE) &&
                OfflineGrant.valid(issued,duration,System.currentTimeMillis()))
            require(storageKey == key(c) && owner == ChatFiles.scope(c) && owner.matches(Regex("[0-9a-fA-F:-]{73}")))
            val menu=storageKey.removePrefix("editor:$owner:").removeSuffix(":quotation-options")
            val scratch=ContactDrafts.projection(c,owner,menu,LocalWork.editorSnapshot(c,storageKey.removeSuffix(":quotation-options")).value)
            require(storageKey == key(c))
            val choices=saved.getJSONObject("options")
            val requested=scratch.optJSONObject("contactDraft")?.optString("leadId")
                ?:uri.getQueryParameter("lead")?.lowercase().orEmpty()
            val source=LeadQuotation.attach(c,storageKey,owner,choices,requested)
            require(storageKey==key(c))
            val options = choices.put("contactDraft",scratch.opt("contactDraft"))
                .put("contactToken",scratch.getString("contactToken")).put("contactBlocked",scratch.getBoolean("contactBlocked"))
                .put("verified",maxOf(issued,source?.issued?:issued))
                .put("expires",minOf(issued+duration,source?.expires?:Long.MAX_VALUE)).toString().replace("<", "\\u003c")
            mounted(source)
            """<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
            <link rel="stylesheet" href="/_device/studio.css"></head><body>
            <div id="studio" data-editor-owner="$owner"></div>
            <script type="application/json" id="options">$options</script>
            <script src="/_device/studio.js"></script></body></html>"""
        }.getOrElse {
            """<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
            <p>Quotation access needs a fresh sync. Check your workspace and Sync setting.</p>
            <a href="/dashboard">Dashboard</a>"""
        }
        return response("text/html", html.byteInputStream())
    }
}
