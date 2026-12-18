package com.propulse.businessos.hybrid

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.view.WindowInsets
import android.webkit.CookieManager
import android.webkit.PermissionRequest
import android.webkit.URLUtil
import java.net.HttpURLConnection
import java.net.URL
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.browser.customtabs.CustomTabsIntent

/**
 * The hosted application remains the source of truth. Never accept a new
 * origin from an intent, bypass TLS errors or grant arbitrary WebView permissions.
 */
class MainActivity : Activity() {
    private lateinit var web: WebView
    private lateinit var progress: ProgressBar
    private lateinit var errorPanel: LinearLayout
    private lateinit var origin: Uri
    private var failedUrl: String? = null
    private var fileResult: ValueCallback<Array<Uri>>? = null
    private var microphoneRequest: PermissionRequest? = null
    private var pendingDownload: String? = null

    private fun trusted(uri: Uri?): Boolean = uri != null &&
        uri.scheme.equals("https", ignoreCase = true) &&
        uri.host.equals(origin.host, ignoreCase = true) &&
        (uri.port == -1 || uri.port == 443) && uri.userInfo == null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        origin = Uri.parse(getString(R.string.business_os_origin))
        web = WebView(this)
        web.setBackgroundColor(Color.rgb(250, 250, 249))
        progress = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal)
        progress.max = 100
        errorPanel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = android.view.Gravity.CENTER
            setPadding(32, 32, 32, 32)
            setBackgroundColor(Color.rgb(250, 250, 249))
            visibility = View.GONE
            addView(TextView(context).apply {
                text = "Business OS is unavailable. Check your connection and try again."
                gravity = android.view.Gravity.CENTER
                textSize = 16f
            })
            addView(Button(context).apply {
                text = "Retry"
                setOnClickListener {
                    val url = failedUrl?.takeIf { trusted(Uri.parse(it)) }
                        ?: origin.toString() + "/dashboard"
                    errorPanel.visibility = View.GONE
                    web.loadUrl(url)
                }
            })
        }
        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.rgb(7, 17, 31))
            addView(web, FrameLayout.LayoutParams(-1, -1))
            addView(errorPanel, FrameLayout.LayoutParams(-1, -1))
            addView(progress, FrameLayout.LayoutParams(-1, 8))
            setOnApplyWindowInsetsListener { view, insets ->
                if (android.os.Build.VERSION.SDK_INT >= 30) {
                    val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime())
                    view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
                } else {
                    @Suppress("DEPRECATION")
                    view.setPadding(insets.systemWindowInsetLeft, insets.systemWindowInsetTop, insets.systemWindowInsetRight, insets.systemWindowInsetBottom)
                }
                insets
            }
        }
        setContentView(root)
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = true
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            safeBrowsingEnabled = true
            javaScriptCanOpenWindowsAutomatically = false
            setSupportMultipleWindows(false)
            mediaPlaybackRequiresUserGesture = true
            cacheMode = WebSettings.LOAD_DEFAULT
        }
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false)
        WebView.setWebContentsDebuggingEnabled(false)
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (!request.isForMainFrame) return false
                val uri = request.url
                if (trusted(uri)) {
                    // OAuth PKCE must start in the browser, not in the WebView.
                    if (uri.path == "/auth/google" || uri.path == "/auth/propulse") {
                        AlertDialog.Builder(this@MainActivity)
                            .setTitle("Continue in browser")
                            .setMessage("Provider sign-in uses your secure browser session. Use the browser for this session, or sign into the Android app with your email and password.")
                            .setPositiveButton("Continue") { _, _ -> openBrowser(uri) }
                            .setNegativeButton("Cancel", null)
                            .show()
                        return true
                    }
                    return false
                }
                when (uri.scheme?.lowercase()) {
                    "tel" -> if (request.hasGesture()) openIntent(Intent(Intent.ACTION_DIAL, uri))
                    "mailto", "sms" -> if (request.hasGesture()) openIntent(Intent(Intent.ACTION_SENDTO, uri))
                    "https" -> if (request.hasGesture()) openBrowser(uri)
                }
                return true
            }
            override fun onPageStarted(view: WebView, url: String, favicon: android.graphics.Bitmap?) {
                progress.visibility = View.VISIBLE
                errorPanel.visibility = View.GONE
            }
            override fun onPageFinished(view: WebView, url: String) {
                progress.visibility = View.GONE
                CookieManager.getInstance().flush()
            }
            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame && trusted(request.url)) {
                    failedUrl = request.url.toString()
                    progress.visibility = View.GONE
                    errorPanel.visibility = View.VISIBLE
                }
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView, newProgress: Int) {
                progress.progress = newProgress
                progress.visibility = if (newProgress < 100 && errorPanel.visibility != View.VISIBLE) View.VISIBLE else View.GONE
            }
            override fun onPermissionRequest(request: PermissionRequest) {
                runOnUiThread {
                    // Grant only audio capture, and only to our HTTPS origin.
                    if (!trusted(request.origin) || !trusted(Uri.parse(web.url.orEmpty())) ||
                        !request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) {
                        request.deny()
                    } else if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                        request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
                    } else {
                        microphoneRequest?.deny()
                        microphoneRequest = request
                        requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO), MIC_REQUEST)
                    }
                }
            }
            override fun onPermissionRequestCanceled(request: PermissionRequest) {
                if (microphoneRequest === request) microphoneRequest = null
            }
            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>,
                params: FileChooserParams): Boolean {
                fileResult?.onReceiveValue(null)
                fileResult = callback
                return try {
                    val picker = params.createIntent().apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                    }
                    @Suppress("DEPRECATION")
                    startActivityForResult(picker, FILE_REQUEST)
                    true
                } catch (_: ActivityNotFoundException) {
                    fileResult = null
                    callback.onReceiveValue(null)
                    true
                }
            }
        }
        web.setDownloadListener { url, _, disposition, mime, _ ->
            if (!trusted(Uri.parse(url)) || !trusted(Uri.parse(web.url.orEmpty()))) {
                Toast.makeText(this, "Open this file in your browser to download.", Toast.LENGTH_LONG).show()
            } else {
                val name = URLUtil.guessFileName(url, disposition, mime)
                    .replace(Regex("[^A-Za-z0-9._ -]"), "_").take(120).ifBlank { "download" }
                pendingDownload = url
                val picker = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = mime?.takeIf { it.contains("/") } ?: "application/octet-stream"
                    putExtra(Intent.EXTRA_TITLE, name)
                }
                try {
                    @Suppress("DEPRECATION")
                    startActivityForResult(picker, DOWNLOAD_REQUEST)
                } catch (_: ActivityNotFoundException) {
                    pendingDownload = null
                    Toast.makeText(this, "No document provider is installed.", Toast.LENGTH_LONG).show()
                }
            }
        }
        if (savedInstanceState == null || web.restoreState(savedInstanceState) == null) {
            web.loadUrl(origin.toString() + "/dashboard")
        }
    }

    private fun openIntent(intent: Intent) {
        try { startActivity(intent) } catch (_: ActivityNotFoundException) {
            Toast.makeText(this, "No compatible app is installed.", Toast.LENGTH_SHORT).show()
        }
    }

    private fun openBrowser(uri: Uri) {
        try { CustomTabsIntent.Builder().build().launchUrl(this, uri) }
        catch (_: ActivityNotFoundException) { openIntent(Intent(Intent.ACTION_VIEW, uri)) }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, results: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, results)
        if (requestCode == MIC_REQUEST) {
            val pending = microphoneRequest
            microphoneRequest = null
            if (pending != null) {
                if (results.firstOrNull() == PackageManager.PERMISSION_GRANTED &&
                    trusted(pending.origin) && trusted(Uri.parse(web.url.orEmpty()))) {
                    pending.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
                } else pending.deny()
            }
        }
    }

    // Do not use DownloadManager with session cookies: redirects could carry
    // credentials to another host. This downloader rejects every redirect.
    private fun download(url: String, destination: Uri) {
        if (!trusted(Uri.parse(url)) || destination.scheme != "content") return
        val cookie = CookieManager.getInstance().getCookie(url)
        val userAgent = web.settings.userAgentString
        Thread {
            var connection: HttpURLConnection? = null
            val success = try {
                val request = URL(url).openConnection() as HttpURLConnection
                connection = request
                request.instanceFollowRedirects = false
                request.connectTimeout = 15000
                request.readTimeout = 30000
                request.setRequestProperty("User-Agent", userAgent)
                if (!cookie.isNullOrEmpty()) request.setRequestProperty("Cookie", cookie)
                check(request.responseCode in 200..299)
                val mime = request.contentType.orEmpty().substringBefore(';').trim()
                check(!mime.equals("text/html", ignoreCase = true))
                contentResolver.openOutputStream(destination, "w")?.use { output ->
                    request.inputStream.use { input -> input.copyTo(output) }
                } ?: error("No output stream")
                true
            } catch (_: Exception) {
                runCatching { android.provider.DocumentsContract.deleteDocument(contentResolver, destination) }
                false
            } finally {
                connection?.disconnect()
            }
            runOnUiThread {
                Toast.makeText(this, if (success) "File saved" else "Download failed. Sign in and retry.", Toast.LENGTH_LONG).show()
            }
        }.start()
    }

    @Deprecated("Activity result callback")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode == DOWNLOAD_REQUEST) {
            val url = pendingDownload
            pendingDownload = null
            if (resultCode == RESULT_OK && url != null && data?.data != null) download(url, data.data!!)
        } else if (requestCode == FILE_REQUEST) {
            val callback = fileResult
            fileResult = null
            val result = WebChromeClient.FileChooserParams.parseResult(resultCode, data)
            callback?.onReceiveValue(result?.filter { it.scheme == "content" }?.toTypedArray()?.takeIf { it.isNotEmpty() })
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        web.saveState(outState)
        super.onSaveInstanceState(outState)
    }

    @Deprecated("Platform back callback")
    override fun onBackPressed() {
        if (web.canGoBack()) web.goBack() else super.onBackPressed()
    }

    override fun onDestroy() {
        microphoneRequest?.deny()
        microphoneRequest = null
        fileResult?.onReceiveValue(null)
        fileResult = null
        web.stopLoading()
        web.destroy()
        super.onDestroy()
    }

    companion object {
        private const val MIC_REQUEST = 101
        private const val FILE_REQUEST = 102
        private const val DOWNLOAD_REQUEST = 103
    }
}
