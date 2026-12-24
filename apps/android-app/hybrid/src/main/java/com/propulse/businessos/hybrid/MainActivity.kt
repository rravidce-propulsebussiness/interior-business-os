package com.propulse.businessos.hybrid

import android.Manifest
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
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import androidx.webkit.JavaScriptReplyProxy
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import org.json.JSONObject
import android.os.Build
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
import androidx.browser.auth.AuthTabIntent
import androidx.browser.customtabs.CustomTabsClient
import androidx.browser.customtabs.CustomTabsIntent
import androidx.browser.customtabs.CustomTabsService
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.lifecycle.Lifecycle
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume

/**
 * The hosted application remains the source of truth. Never accept a new
 * origin from an intent, bypass TLS errors or grant arbitrary WebView permissions.
 */
class MainActivity : ComponentActivity() {
    @Volatile private var moduleLease: String? = null
    @Volatile private var studioLease: String? = null
    @Volatile private var studioLead:LeadQuotation.Source?=null
    private var editorDocumentEpoch=0L
    private val moduleReplies=ModuleReplyGate()
    private lateinit var web: WebView
    private lateinit var progress: ProgressBar
    private lateinit var errorPanel: LinearLayout
    private lateinit var origin: Uri
    private var failedUrl: String? = null
    private var retryGet = false
    @Volatile private var savedRecoveryUrl: String? = null
    private val launchPage = java.util.concurrent.atomic.AtomicReference<String?>()
    private var fileResult: ValueCallback<Array<Uri>>? = null
    private var microphoneRequest: PermissionRequest? = null
    private var pendingDownload: WorkspaceDownload? = null
    private var notificationPermissionReply: ((Boolean) -> Unit)? = null
    private var notificationSettingsPage: String? = null
    private var callPermissionReply: ((Boolean) -> Unit)? = null
    private var providerStarting = false
    private val nativeGoogleScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val cutlistExport=CutlistExport(this,nativeGoogleScope) {
        if(!::web.isInitialized || isDestroyed || isFinishing) null
        else web.url?.let { url ->
            val uri=Uri.parse(url)
            val lease=moduleLease
            if(trusted(uri) && ModuleRuntime.module(uri,true) in setOf("cutlist","gst","reports") &&
                lease!=null && lease==QuotationRuntime.key(this)) CutlistExport.Page(uri,lease,editorDocumentEpoch)
            else null
        }
    }
    private val billingFiles=BillingFiles(this,nativeGoogleScope) {
        if(!::web.isInitialized || isDestroyed || isFinishing)null
        else web.url?.let { url ->
            val uri=Uri.parse(url)
            val lease=moduleLease
            if(trusted(uri) && BillingWorkspaces.module(uri)!=null && lease!=null && lease==QuotationRuntime.key(this))
                CutlistExport.Page(uri,lease,editorDocumentEpoch)
            else null
        }
    }
    private var nativeGoogleJob: Job? = null
    private var nativeGoogleClearJob: Job? = null
    private val nativeGoogleNavigation = NativeGoogleSignInPolicy.SessionNavigation()
    private var nativeGoogleAttempt = 0L
    private var nativeGooglePage: String? = null
    private val nativeGoogle by lazy { NativeGoogleSignIn(this, origin.toString()) }
    private val providerLauncher = AuthTabIntent.registerActivityResultLauncher(this) { result ->
        // A previous browser attempt cannot replace an active native picker.
        if (nativeGooglePage != null) return@registerActivityResultLauncher
        if (!isFinishing && !isDestroyed && ::web.isInitialized) {
            providerStarting = false
            when (result.resultCode) {
                AuthTabIntent.RESULT_OK -> {
                    val callback = result.resultUri
                    if (callback == null || !consumeProviderCallback(callback)) providerSignInHelp()
                }
                AuthTabIntent.RESULT_CANCELED -> {
                    // Keep the bounded pending record: a browser that fell back
                    // to Custom Tabs can still deliver the existing App Link.
                    // An explicit new attempt replaces it with a new verifier.
                }
                AuthTabIntent.RESULT_VERIFICATION_FAILED,
                AuthTabIntent.RESULT_VERIFICATION_TIMED_OUT -> providerSignInHelp(browserRetry = true)
                else -> providerSignInHelp()
            }
        }
    }

    private fun trusted(uri: Uri?): Boolean = uri != null &&
        uri.scheme.equals("https", ignoreCase = true) &&
        uri.host.equals(origin.host, ignoreCase = true) &&
        (uri.port == -1 || uri.port == 443) && uri.userInfo == null

    private val resumePrefs by lazy { getSharedPreferences("workspace_resume", MODE_PRIVATE) }

    private fun rememberPage(url: String) {
        val page = Uri.parse(url)
        if (!trusted(page)) return
        val path = page.path?.trimEnd('/') ?: return
        // Next.js can redirect a Server Action through history without a new
        // document load. Observe both history and page-finished callbacks.
        if (nativeGooglePage != null && url != nativeGooglePage) cancelNativeGoogleSignIn()
        if (errorPanel.visibility != View.VISIBLE && nativeGoogleNavigation.finished(path)) {
            clearNativeGoogleCredentialState()
        }
        if (path == "/login" || path == "/client/login" || path == "/auth/signout") {
            resumePrefs.edit().clear().apply()
            LocalWork.clear(applicationContext)
            InboxPreview.clear(applicationContext)
        } else if (dashboard(page)) {
            DashboardResume.remember(this, path)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        ChatFiles.sweepPreviews(applicationContext)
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
                text = "This page is not saved for offline use yet. Reconnect, open Dashboard, enable Sync, and keep the app open for its first download. Saved phone records remain available below."
                gravity = android.view.Gravity.CENTER
                textSize = 16f
            })
            addView(Button(context).apply {
                text = "Dashboard"
                setOnClickListener { web.loadUrl(origin.toString()+"/dashboard") }
            })
            addView(Button(context).apply {
                text = "Saved records and pending changes"
                setOnClickListener {
                    startActivity(Intent(this@MainActivity,WorkspaceActivity::class.java)
                        .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
                    finish()
                }
            })
            addView(Button(context).apply {
                text = "Sync settings"
                setOnClickListener { syncSettings() }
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
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (web.canGoBack()) web.goBack()
                else if (!isTaskRoot) finish()
                else if (!moveTaskToBack(true)) {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                    isEnabled = true
                }
            }
        })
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
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(web, "BusinessOSAndroid", setOf(origin.toString())) { _, message, source, main, reply ->
                if (main && trusted(source)) handleBridge(message.data.orEmpty(), reply)
            }
        }
        val agent=web.settings.userAgentString
        if(WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)){
            WebViewCompat.addWebMessageListener(web,"BusinessSyncSettings",setOf(origin.toString())) { _,message,source,main,_ ->
                val page=Uri.parse(web.url.orEmpty())
                if(main && trusted(source) && trusted(page) && dashboard(page)){
                    when(message.data){
                        "open" -> syncSettings()
                        "status" -> publishSyncState()
                        "updates" -> if(updates.supported) updates.check(true)
                        "print" -> if(OfflineRoutes.printable(page.path.orEmpty())) {
                            printPage=web.url
                            val printer=getSystemService(android.print.PrintManager::class.java)
                            printer.print("Business OS",web.createPrintDocumentAdapter("Business OS"),null)
                        }
                        else -> message.data?.let { raw ->
                            if(raw.startsWith("billing-print:"))printSavedBill(page,raw.removePrefix("billing-print:"))
                            else if(raw.startsWith("billing-file:"))billingFiles.request(raw.removePrefix("billing-file:"))
                            else if(raw.startsWith("{"))draftPrint.show(raw,ChatFiles.scope(this))
                        }
                    }
                }
            }
            if(ModuleRuntime.enabled(this)) WebViewCompat.addWebMessageListener(web,"BusinessCutlist",setOf(origin.toString())) { _,message,source,main,_ ->
                if(main && trusted(source))cutlistExport.request(message.data.orEmpty())
            }
            if(ModuleRuntime.enabled(this)) WebViewCompat.addWebMessageListener(web,"BusinessReportExport",setOf(origin.toString())) { _,message,source,main,_ ->
                if(main && trusted(source))cutlistExport.report(message.data.orEmpty())
            }
            if(ModuleRuntime.enabled(this)) WebViewCompat.addWebMessageListener(web,"BusinessGstExport",setOf(origin.toString())) { _,message,source,main,_ ->
                if(main && trusted(source))cutlistExport.gst(message.data.orEmpty())
            }
            if (ModuleRuntime.enabled(this)) WebViewCompat.addWebMessageListener(web,"BusinessModules",setOf(origin.toString())) { _,message,source,main,reply ->
                val current=Uri.parse(web.url.orEmpty())
                val lease=moduleLease
                if (main && trusted(source) && trusted(current) && dashboard(current) && lease!=null && lease==QuotationRuntime.key(applicationContext)) {
                    val raw=message.data.orEmpty()
                    if(raw.length>8192)return@addWebMessageListener
                    val query=if(raw.startsWith("{"))runCatching { JSONObject(raw) }.getOrNull() else null
                    val target=Uri.parse(query?.optString("url") ?: raw)
                    val ticket=if(query?.optBoolean("remember")==true)null else moduleReplies.begin(editorDocumentEpoch)
                    val app=applicationContext
                    LocalWork.io.execute {
                        if(query!=null && query.optBoolean("remember")){
                            if(trusted(target) && dashboard(target))runCatching { ModuleRuntime.remember(app,target,lease,query) }
                            return@execute
                        }
                        val result=runCatching {
                            if (trusted(target) && dashboard(target)) ModuleRuntime.read(app,target,lease,query?.optString("version").orEmpty()) else null
                        }.getOrNull()
                        val answer=JSONObject().put("url",target.toString()).put("options",result).toString()
                        runOnUiThread {
                            if (!isDestroyed && !isFinishing && ticket!=null &&
                                moduleReplies.current(ticket,editorDocumentEpoch) &&
                                lease==moduleLease && lease==QuotationRuntime.key(app) && web.url==current.toString())
                                runCatching { reply.postMessage(answer) }
                        }
                    }
                }
            }
            WebViewCompat.addWebMessageListener(web,"BusinessEditorStore",setOf(origin.toString())) { _,message,source,main,reply ->
                val current=Uri.parse(web.url.orEmpty())
                if(main && trusted(source) && trusted(current) && dashboard(current)){
                    val app=applicationContext
                    val scope=ChatFiles.scope(app)
                    val raw=message.data.orEmpty()
                    val identity=app.getSharedPreferences("mobile_identity",MODE_PRIVATE)
                    val document=EditorReplies.Document(editorDocumentEpoch,scope,identity.getString("menu",null),moduleLease,studioLease)
                    LocalWork.io.execute {
                        val answer=EditorStore.handle(app,scope,raw,current)
                        val generation=JSONObject(answer).optString("generation").takeIf {it.isNotEmpty()}
                        runOnUiThread {
                            if(isDestroyed)return@runOnUiThread
                            val address=web.url.orEmpty();val page=Uri.parse(address)
                            val after=EditorReplies.Document(editorDocumentEpoch,ChatFiles.scope(app),identity.getString("menu",null),moduleLease,studioLease)
                            if(EditorReplies.allowed(document,after,current.toString(),address,
                                QuotationRuntime.key(app),trusted(page) && dashboard(page),generation))
                                runCatching { reply.postMessage(answer) }
                        }
                    }
                }
            }
            WebViewCompat.addWebMessageListener(web,"BusinessSavedPage",setOf(origin.toString())) { _,message,source,main,_ ->
                val current=Uri.parse(web.url.orEmpty())
                if(main && trusted(source) && trusted(current) && dashboard(current) &&
                    message.data==current.toString() && !SavedWebsite.connected(this))
                    showPageRecovery(current)
            }
            WebViewCompat.addWebMessageListener(web,"BusinessRecordQueue",setOf(origin.toString())) { _,message,source,main,reply ->
                val current=Uri.parse(web.url.orEmpty())
                if(main && trusted(source) && trusted(current) && dashboard(current)){
                    val app=applicationContext
                    val scope=ChatFiles.scope(app)
                    val raw=message.data.orEmpty()
                    LocalWork.io.execute {
                        val result=PhoneForms.enqueue(app,scope,current,raw)
                        runOnUiThread {
                            if(!isDestroyed && scope==ChatFiles.scope(app))runCatching {
                                reply.postMessage(result.toString())
                            }
                        }
                    }
                }
            }
            WebViewCompat.addWebMessageListener(web,"BusinessPhoneQueue",setOf(origin.toString())) { _,message,source,main,reply ->
                val current=Uri.parse(web.url.orEmpty())
                if(main && trusted(source) && trusted(current) && current.path?.trimEnd('/')=="/dashboard/whatsapp")
                    enqueueOffline(message.data.orEmpty(),reply)
            }
        }
        val script=assets.open("offline.js").bufferedReader().use { it.readText() }
        val early=WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
        if(early)WebViewCompat.addDocumentStartJavaScript(web,"if(location.pathname!='/dashboard/device-quotation'){"+script+"\n}",setOf(origin.toString()))
        web.setOnLongClickListener {
            val page=Uri.parse(web.url.orEmpty())
            if (!trusted(page) || web.hitTestResult.type != WebView.HitTestResult.UNKNOWN_TYPE) {
                false
            } else if (dashboard(page)) {
                val items = mutableListOf("Saved records and pending changes", "Sync settings")
                if (updates.supported) items.add(updates.label)
                val studio = items.size
                if (QuotationRuntime.key(this) != null) items.add("Create quotation on device")
                AlertDialog.Builder(this).setItems(items.toTypedArray()) { _, which ->
                    when (which) {
                        0 -> startActivity(Intent(this, WorkspaceActivity::class.java).putExtra("path", page.path))
                        1 -> syncSettings()
                        studio -> web.loadUrl(origin.toString()+QuotationRuntime.PATH)
                        else -> updates.check(true)
                    }
                }.show()
                true
            } else if (updates.supported && page.path == "/login") {
                AlertDialog.Builder(this).setItems(arrayOf(updates.label)) { _, _ -> updates.check(true) }.show()
                true
            } else false
        }
        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view:WebView,request:WebResourceRequest):android.webkit.WebResourceResponse? {
                if (request.isForMainFrame) { moduleLease=null; studioLease=null; studioLead=null }
                if (trusted(request.url) && request.method == "GET") {
                    val app=applicationContext
                    if (ModuleRuntime.enabled(app)) {
                        val lease=QuotationRuntime.key(app)
                        runCatching { ModuleRuntime.serve(app,request.url,request.isForMainFrame) }.getOrNull()?.let {
                            if (request.isForMainFrame) moduleLease=lease
                            return it
                        }
                    }
                    val studioKey=if(request.isForMainFrame && request.url.path==QuotationRuntime.PATH)QuotationRuntime.key(app) else null
                    QuotationRuntime.serve(applicationContext,request.url,request.isForMainFrame) { studioLead=it }?.let {
                        if(request.isForMainFrame)studioLease=studioKey
                        return it
                    }
                }
                if (request.isForMainFrame && launchPage.getAndSet(null) == request.url.toString() &&
                    request.method == "GET" && !request.isRedirect && !request.hasGesture()) {
                    SavedWebsite.launch(applicationContext,request.url)?.let { return it }
                }
                if (request.isForMainFrame && request.method == "GET" && !request.isRedirect &&
                    request.hasGesture() && savedRecoveryUrl != request.url.toString()) {
                    SavedWebsite.launch(applicationContext,request.url,menuNavigation=true)?.let { return it }
                }
                return SavedWebsite.intercept(applicationContext,request,agent, savedRecoveryUrl == request.url.toString())
            }

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (!request.isForMainFrame) return false
                val uri = request.url
                if (trusted(uri)) {
                    if (uri.path == "/auth/google" || uri.path == "/auth/propulse") {
                        val from = Uri.parse(view.url.orEmpty())
                        val loginScreen = trusted(from) &&
                            from.path in setOf("/login", "/client/login")
                        if (ProviderSignInPolicy.shouldLaunchFromWebView(
                                request.hasGesture(), loginScreen, request.isRedirect
                            )) startProviderSignIn(uri)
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
                editorDocumentEpoch++
                refreshAfterResume=null
                failedUrl=null
                retryGet=false
                if (savedRecoveryUrl != url) savedRecoveryUrl = null
                // A permission result from a previous page cannot answer a call.
                callPermissionReply = null
                // A password login or any other navigation supersedes the
                // picker/network request. Never replace that newer session.
                if (nativeGooglePage != null) cancelNativeGoogleSignIn()
                stopRing()
                progress.visibility = View.VISIBLE
                errorPanel.visibility = View.GONE
            }
            override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) {
                rememberPage(url)
                val page=Uri.parse(url)
                if(trusted(page)&&dashboard(page)&&moduleLease==null&&page.path!=QuotationRuntime.PATH)SavedWebsite.visit(applicationContext,page,agent)
            }
            override fun onPageFinished(view: WebView, url: String) {
                rememberPage(url)
                progress.visibility = View.GONE
                CookieManager.getInstance().flush()
                val page=Uri.parse(url)
                if(trusted(page)&&dashboard(page)){
                    DocumentSync.visible = moduleLease==null && page.path != QuotationRuntime.PATH
                    if (page.path == QuotationRuntime.PATH) return
                    if(!early)web.evaluateJavascript(script,null)
                    if(moduleLease!=null) {
                        syncVisiblePage(false)
                        return
                    }
                    if(errorPanel.visibility!=View.VISIBLE){
                        web.evaluateJavascript("window.__businessNetwork?.("+SavedWebsite.connected(this@MainActivity)+")",null)
                        syncVisiblePage(false)
                    }
                    if(errorPanel.visibility!=View.VISIBLE){
                        SavedWebsite.visit(applicationContext,page,agent)
                        web.post { prepareSync() }
                    }
                }
                // Recovery is for this one failed document only. A later
                // refresh must be able to request the current server page.
                if(savedRecoveryUrl==url && errorPanel.visibility!=View.VISIBLE)savedRecoveryUrl=null
                if (trusted(Uri.parse(url)) && Uri.parse(url).path == "/login") {
                    InboxPreview.clear(applicationContext)
                    disableLocalAlerts()
                }
            }
            override fun onReceivedHttpError(view:WebView,request:WebResourceRequest,response:android.webkit.WebResourceResponse) {
                if(request.isForMainFrame && trusted(request.url)){
                    // Do not substitute saved records for an authentication or permission failure.
                    recoverMainPage(request, response.statusCode in setOf(500,502,503,504))
                }
            }
            override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                if (request.isForMainFrame && trusted(request.url)) {
                    recoverMainPage(request, error.errorCode in setOf(
                        ERROR_HOST_LOOKUP, ERROR_CONNECT, ERROR_IO, ERROR_TIMEOUT))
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
                if(pendingDownload!=null)return@setDownloadListener
                pendingDownload = WorkspaceDownload.capture(applicationContext,url)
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
        // A system-displayed Firebase alert can arrive on the launcher intent,
        // even when Android is also restoring a previously saved WebView.
        val chat = LeadAlerts.take(this,intent) ?: WhatsAppRoute.takeMessage(intent)
        val restored = chat == null && savedInstanceState != null && web.restoreState(savedInstanceState) != null
        // A new sign-in callback takes precedence over a restored login page
        // when Android recreates the Activity after the authentication window.
        if (!consumeProviderCallback(intent) && !restored) {
            val notification = if (savedInstanceState == null)
                BusinessMessagingService.safeNotificationPath(intent.getStringExtra("notification_path")) else null
            val module = WorkspaceActivity.nextPage.getAndSet(null)
            val lastSection = DashboardResume.section(this)
            val section = module ?: if (!SavedWebsite.connected(this) && lastSection!="/dashboard" &&
                !SavedWebsite.hasPage(this,Uri.parse(origin.toString()+lastSection))) "/dashboard" else lastSection
            val target = origin.toString() + (chat ?: notification ?: section)
            if (chat == null && notification == null && module == null && intent.action == Intent.ACTION_MAIN)
                launchPage.set(target)
            web.loadUrl(target)
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (consumeProviderCallback(intent)) return
        LeadAlerts.take(this,intent)?.let { path ->
            if (NativeCallService.snapshot.phase != "idle") return
            if (web.url?.contains("/dashboard/whatsapp") == true) {
                AlertDialog.Builder(this).setMessage("Open Leads? This will leave WhatsApp.")
                    .setPositiveButton("Open") { _, _ -> web.loadUrl(origin.toString()+path) }
                    .setNegativeButton("Stay here",null).show()
            } else web.loadUrl(origin.toString()+path)
            return
        }
        WhatsAppRoute.takeMessage(intent)?.let { path ->
            WorkspaceActivity.nextPage.getAndSet(null)
            openChatPath(path)
            return
        }
        if (intent.action == Intent.ACTION_MAIN) {
            WorkspaceActivity.nextPage.getAndSet(null)?.let {web.loadUrl(origin.toString()+it)}
            return
        }
        WorkspaceActivity.nextPage.getAndSet(null)?.let {web.loadUrl(origin.toString()+it);return}
        if (intent.getBooleanExtra("return_to_inbox", false) &&
            web.url?.contains("/dashboard/whatsapp") == true) return
        BusinessMessagingService.safeNotificationPath(intent.getStringExtra("notification_path"))?.let {
            if (NativeCallService.snapshot.phase != "idle" && web.url?.contains("/dashboard/whatsapp") == true) return
            // Do not interrupt a live WebRTC call by replacing its page.
            if (web.url?.contains("/dashboard/whatsapp") == true) {
                AlertDialog.Builder(this).setMessage("Open the WhatsApp notification? This may end a current call.")
                    .setPositiveButton("Open") { _, _ -> web.loadUrl(origin.toString() + it) }
                    .setNegativeButton("Stay here", null).show()
            } else web.loadUrl(origin.toString() + it)
        }
    }

    private fun openChatPath(path: String) {
        val current = Uri.parse(web.url.orEmpty())
        if (trusted(current) && current.path?.trimEnd('/') == "/dashboard/whatsapp") {
            val target = Uri.parse(path)
            val detail = JSONObject().put("tab", "inbox")
                .put("connectionId", target.getQueryParameter("connectionId").orEmpty())
                .put("waId", target.getQueryParameter("waId").orEmpty())
                .put("contactId", target.getQueryParameter("contactId").orEmpty())
            web.evaluateJavascript("window.dispatchEvent(new CustomEvent('business-open-chat',{detail:" + detail + "}));", null)
        } else web.loadUrl(origin.toString() + path)
    }

    private fun providerSignInHelp(links: Boolean = false, browserRetry: Boolean = false) {
        providerStarting = false
        if (isFinishing || isDestroyed) return
        val prefs = getSharedPreferences("oauth", MODE_PRIVATE)
        val provider = if (prefs.getString("provider", null) == "propulse") "propulse" else "google"
        val audience = if (prefs.getString("audience", null) == "client") "client" else "business"
        prefs.edit().clear().apply()
        val dialog = AlertDialog.Builder(this).setTitle("Sign in to Business OS")
            .setMessage(when {
                links -> "Enable Open supported links for ${origin.host}, then retry sign-in here. This lets Google return you to Business OS."
                browserRetry -> "The sign-in window could not verify its return to Business OS. You can retry with your browser, then return through the app's supported link."
                else -> "Could not complete app sign-in. Retry here or use email and password in the app."
            })
            .setNegativeButton("Back", null)
        if (links) dialog.setPositiveButton("Open settings") { _, _ ->
            openIntent(Intent(android.provider.Settings.ACTION_APP_OPEN_BY_DEFAULT_SETTINGS, Uri.parse("package:$packageName")))
        }
        else if (browserRetry) dialog.setPositiveButton("Continue in browser") { _, _ ->
            val retry = origin.buildUpon().path("/auth/$provider").appendQueryParameter("audience", audience).build()
            startProviderSignIn(retry, forceBrowser = true)
        }
        dialog.show()
    }

    private fun startProviderSignIn(uri: Uri, forceBrowser: Boolean = false) {
        if (providerStarting || nativeGoogleJob?.isActive == true) return
        val provider = if (uri.path == "/auth/google") "google" else "propulse"
        // This isolated debug package has no registered native Android OAuth
        // client. Reuse the existing Google/Supabase browser OAuth identity,
        // while preserving native-first sign-in for production packages.
        val qaBrowserGoogle = ProviderSignInPolicy.usesBrowserGoogleForIsolatedQa(packageName, provider)
        if (NativeGoogleSignInPolicy.shouldTryNative(provider, forceBrowser || qaBrowserGoogle)) {
            val audience = if (uri.getQueryParameter("audience") == "client") "client" else "business"
            startNativeGoogleSignIn(audience)
        } else startBrowserProviderSignIn(uri, forceBrowser)
    }

    private fun startNativeGoogleSignIn(audience: String) {
        val page = web.url?.takeIf { trusted(Uri.parse(it)) } ?: return
        val cookies = CookieManager.getInstance()
        val cookie = cookies.getCookie(nativeGoogle.endpoint)
        val attempt = ++nativeGoogleAttempt
        nativeGooglePage = page
        // A new explicit attempt supersedes any old browser callback.
        getSharedPreferences("oauth", MODE_PRIVATE).edit().clear().apply()
        val retry = origin.buildUpon().path("/auth/google").appendQueryParameter("audience", audience).build()
        fun live(checkSession: Boolean = true): Boolean = attempt == nativeGoogleAttempt &&
            !isFinishing && !isDestroyed && web.url == page &&
            (!checkSession || cookies.getCookie(nativeGoogle.endpoint) == cookie)

        nativeGoogleJob = nativeGoogleScope.launch {
            var storingSession = false
            try {
                val config = nativeGoogle.configuration(cookie)
                if (!live()) return@launch
                if (config === NativeGoogleSignInPolicy.Configuration.Disabled) {
                    // Until the server explicitly enables registered OAuth
                    // clients, keep the working v14 browser sign-in route.
                    nativeGooglePage = null
                    startBrowserProviderSignIn(retry)
                    return@launch
                }
                nativeGoogleClearJob?.join()
                if (!live() || !lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) return@launch
                val nonce = NativeGoogleSignInPolicy.newNonce()
                val idToken = nativeGoogle.idToken((config as NativeGoogleSignInPolicy.Configuration.Enabled).clientId, nonce)
                if (!live()) return@launch
                val session = nativeGoogle.exchange(idToken, nonce, audience, cookie)
                if (!live()) return@launch
                storingSession = true
                storeNativeGoogleCookies(session.cookies) { live(checkSession = false) }
                if (!live(checkSession = false)) return@launch
                nativeGooglePage = null
                web.loadUrl(origin.toString() + session.destination)
            } catch (_: GetCredentialCancellationException) {
                // Dismissing Google's picker leaves this exact page untouched.
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                if (live(checkSession = !storingSession)) {
                    AlertDialog.Builder(this@MainActivity).setTitle("Sign in to Business OS")
                        .setMessage("Google sign-in could not finish. Retry here or continue with your browser.")
                        .setPositiveButton("Try again") { _, _ -> startProviderSignIn(retry) }
                        .setNeutralButton("Continue in browser") { _, _ -> startBrowserProviderSignIn(retry) }
                        .setNegativeButton("Back", null).show()
                }
            } finally {
                if (attempt == nativeGoogleAttempt) {
                    nativeGooglePage = null
                    nativeGoogleJob = null
                }
            }
        }
    }

    private suspend fun storeNativeGoogleCookies(values: List<String>, live: () -> Boolean) {
        val cookies = CookieManager.getInstance()
        // Preserve every SSR cookie, including chunks/deletions/attributes,
        // and wait for every write before opening an authenticated page.
        for (value in values) {
            currentCoroutineContext().ensureActive()
            if (!live()) throw CancellationException("Sign-in superseded.")
            val stored = suspendCancellableCoroutine<Boolean> { continuation ->
                cookies.setCookie(nativeGoogle.endpoint, value) { success ->
                    if (continuation.isActive) continuation.resume(success)
                }
            }
            check(stored) { "Could not store sign-in session." }
        }
        currentCoroutineContext().ensureActive()
        if (!live()) throw CancellationException("Sign-in superseded.")
        cookies.flush()
    }

    private fun cancelNativeGoogleSignIn() {
        nativeGoogleAttempt += 1
        nativeGooglePage = null
        nativeGoogleJob?.cancel()
        nativeGoogleJob = null
    }

    private fun clearNativeGoogleCredentialState() {
        val previous = nativeGoogleClearJob
        nativeGoogleClearJob = nativeGoogleScope.launch {
            previous?.join()
            try {
                nativeGoogle.clearCredentialState()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                // Provider hints are best-effort; the website has already
                // ended its session. The next picker is always explicit.
            }
        }
    }

    private fun startBrowserProviderSignIn(uri: Uri, forceBrowser: Boolean = false) {
        if (providerStarting) return
        val provider = if (uri.path == "/auth/google") "google" else "propulse"
        val audience = if (uri.getQueryParameter("audience") == "client") "client" else "business"
        val route = providerSignInRoute(forceBrowser)
        if (route === ProviderSignInPolicy.Route.AppLinksRequired) {
            providerSignInHelp(links = true)
            return
        }
        providerStarting = true
        val authBrowser = (route as? ProviderSignInPolicy.Route.AuthTab)?.browserPackage
        val endpoint = origin.toString() + "/auth/android/start"
        val cookies = CookieManager.getInstance()
        val cookie = cookies.getCookie(endpoint)
        Thread {
            val result = runCatching {
                val connection = URL(endpoint).openConnection() as HttpURLConnection
                try {
                    connection.instanceFollowRedirects = false
                    connection.connectTimeout = 15000
                    connection.readTimeout = 15000
                    connection.requestMethod = "POST"
                    connection.doOutput = true
                    connection.setRequestProperty("Origin", origin.toString())
                    connection.setRequestProperty("Content-Type", "application/json")
                    if (!cookie.isNullOrBlank()) connection.setRequestProperty("Cookie", cookie)
                    connection.outputStream.use {
                        it.write(JSONObject().put("provider", provider).toString().toByteArray(Charsets.UTF_8))
                    }
                    check(connection.responseCode == 200)
                    val target = Uri.parse(JSONObject(connection.inputStream.bufferedReader().use { it.readText() }).getString("url"))
                    check(target.scheme == "https" && target.host != null && target.userInfo == null)
                    val values = connection.headerFields.entries
                        .filter { it.key?.equals("Set-Cookie", true) == true }
                        .flatMap { it.value }
                    check(values.isNotEmpty())
                    Pair(target, values)
                } finally { connection.disconnect() }
            }
            runOnUiThread {
                if (isFinishing || isDestroyed) return@runOnUiThread
                result.onSuccess { (target, values) ->
                    var remaining = values.size
                    var stored = true
                    values.forEach { value ->
                        cookies.setCookie(endpoint, value) { success ->
                            stored = stored && success
                            remaining -= 1
                            if (remaining == 0) {
                                if (isFinishing || isDestroyed) return@setCookie
                                if (stored) {
                                    cookies.flush()
                                    getSharedPreferences("oauth", MODE_PRIVATE).edit()
                                        .putLong("pending", System.currentTimeMillis())
                                        .putString("audience", audience)
                                        .putString("provider", provider).apply()
                                    providerStarting = false
                                    if (authBrowser != null) {
                                        runCatching {
                                            AuthTabIntent.Builder().build().apply { intent.setPackage(authBrowser) }
                                                .launch(providerLauncher, target, requireNotNull(origin.host), ProviderCallback.PATH)
                                        }.onFailure { providerSignInHelp(browserRetry = true) }
                                    } else openBrowser(target)
                                } else providerSignInHelp()
                            }
                        }
                    }
                }.onFailure {
                    providerSignInHelp()
                }
            }
        }.start()
    }

    @Suppress("DEPRECATION")
    private fun providerSignInRoute(forceBrowser: Boolean): ProviderSignInPolicy.Route {
        val preferred = if (forceBrowser) null else runCatching {
            CustomTabsClient.getPackageName(this, null)
        }.getOrNull()
        // A default browser may support Custom Tabs without supporting Auth
        // Tab. Discover installed providers through the documented service
        // action, then let AndroidX check each provider's Auth Tab capability.
        val installed = if (forceBrowser) emptyList() else runCatching {
            packageManager.queryIntentServices(Intent(CustomTabsService.ACTION_CUSTOM_TABS_CONNECTION), 0)
                .mapNotNull { it.serviceInfo?.packageName }.distinct()
        }.getOrDefault(emptyList())
        return ProviderSignInPolicy.choose(preferred, installed, forceBrowser,
            supportsAuthTab = { browser ->
                runCatching {
                    val https = Intent(Intent.ACTION_VIEW, origin)
                        .addCategory(Intent.CATEGORY_BROWSABLE).setPackage(browser)
                    packageManager.resolveActivity(https, PackageManager.MATCH_DEFAULT_ONLY)
                        ?.activityInfo?.packageName == browser &&
                        CustomTabsClient.isAuthTabSupported(this, browser)
                }.getOrDefault(false)
            },
            legacyLinksAllowed = { Build.VERSION.SDK_INT < 31 || canReceiveAppLinks() })
    }

    @android.annotation.TargetApi(31)
    private fun canReceiveAppLinks(): Boolean = runCatching {
        val manager = getSystemService(android.content.pm.verify.domain.DomainVerificationManager::class.java)
        val state = manager?.getDomainVerificationUserState(packageName) ?: return@runCatching false
        val host = origin.host ?: return@runCatching false
        val domainState = state.hostToStateMap[host] ?: 0
        state.isLinkHandlingAllowed && domainState in setOf(
            android.content.pm.verify.domain.DomainVerificationUserState.DOMAIN_STATE_VERIFIED,
            android.content.pm.verify.domain.DomainVerificationUserState.DOMAIN_STATE_SELECTED,
        )
    }.getOrDefault(false)

    private fun consumeProviderCallback(intent: Intent): Boolean {
        val uri = intent.data ?: return false
        if (!ProviderCallback.isCallback(origin.toString(), uri.toString())) return false
        intent.data = null
        return consumeProviderCallback(uri)
    }

    private fun consumeProviderCallback(uri: Uri): Boolean {
        if (!ProviderCallback.isCallback(origin.toString(), uri.toString())) return false
        if (nativeGooglePage != null) return true
        val prefs = getSharedPreferences("oauth", MODE_PRIVATE)
        val startedAt = prefs.getLong("pending", 0)
        val audience = prefs.getString("audience", "business")
        val code = ProviderCallback.code(origin.toString(), uri.toString(), startedAt, System.currentTimeMillis())
        prefs.edit().clear().apply()
        providerStarting = false
        if (code == null) {
            // A duplicate/unrequested link must not sign an existing dashboard
            // out or clear its offline records by navigating to /login.
            if (startedAt == 0L) {
                if (web.url == null) web.loadUrl(origin.toString() + "/dashboard")
                return true
            }
            Toast.makeText(this, "Sign-in expired or cancelled. Please retry.", Toast.LENGTH_LONG).show()
            web.loadUrl(origin.toString() + if (audience == "client") "/client/login" else "/login")
            return true
        }
        val callback = origin.buildUpon().path("/auth/callback").appendQueryParameter("code", code)
        if (audience == "client") callback.appendQueryParameter("audience", "client")
        web.loadUrl(callback.build().toString())
        return true
    }

    private fun disableLocalAlerts() {
        AlertRegistrationJob.cancel(this)
        IncomingRingService.stop()
        getSystemService(android.app.NotificationManager::class.java).cancelAll()
        runCatching { NativeCallService.command(this, "native_call_end") }
        getSharedPreferences("alerts", MODE_PRIVATE).edit().clear().apply()
        if (FirebaseApp.getApps(this).isNotEmpty()) {
            FirebaseMessaging.getInstance().isAutoInitEnabled = false
            FirebaseMessaging.getInstance().deleteToken()
        }
    }

    private var incomingTone: android.media.Ringtone? = null
    private val ringHandler = android.os.Handler(android.os.Looper.getMainLooper())
    private val silence = Runnable { incomingTone?.stop() }

    private fun stopRing() {
        ringHandler.removeCallbacks(silence)
        incomingTone?.stop()
        incomingTone = null
    }

    private val connectivity by lazy { getSystemService(android.net.ConnectivityManager::class.java) }
    private var foreground=false
    private val phoneDataListener: () -> Unit = { runOnUiThread { notifyPhoneData() } }
    private fun notifyPhoneData() {
        if (!foreground || isFinishing || isDestroyed || !::web.isInitialized) return
        val page=Uri.parse(web.url.orEmpty())
        if (trusted(page) && page.path?.trimEnd('/')=="/dashboard/whatsapp")
            web.evaluateJavascript("window.dispatchEvent(new Event('business-phone-data-updated'));",null)
    }
    private val draftPrint by lazy { DraftPrint(this) }
    private var identifying=false
    private val updates by lazy { StableUpdates(this, nativeGoogleScope) { publishUpdateState() } }
    private var settingsOpen=false
    private fun publishUpdateState(){
        if(!::web.isInitialized || isFinishing || isDestroyed)return
        val page=Uri.parse(web.url.orEmpty())
        if(!trusted(page)||!dashboard(page)||!updates.supported)return
        web.evaluateJavascript("window.__businessUpdate?.("+
            JSONObject.quote(updates.currentVersion)+","+
            JSONObject.quote(updates.latestVersion.orEmpty())+","+updates.inProgress+","+JSONObject.quote(updates.stage)+")",null)
    }
    private fun publishSyncState(){
        val page=Uri.parse(web.url.orEmpty())
        if(!trusted(page)||!dashboard(page))return
        web.evaluateJavascript("window.__businessSync?.("+PhoneSync.enabled(this)+","+SavedWebsite.connected(this)+")",null)
        publishUpdateState()
    }
    private fun prepareSync(explicit:Boolean=false){
        if(isDestroyed || isFinishing || identifying)return
        val page=Uri.parse(web.url.orEmpty())
        if(!trusted(page)||!dashboard(page))return
        val scope=ChatFiles.scope(this)
        if(scope.isEmpty()){
            if(!SavedWebsite.internet(this) || LocalWork.session(this).isEmpty()){
                if(explicit)Toast.makeText(this,"Connect and sign in once to set up this phone.",Toast.LENGTH_LONG).show()
                return
            }
            identifying=true
            val app=applicationContext
            Edits.network.execute {
                runCatching { NativeCallApi(app,"").identify() }
                runOnUiThread {
                    identifying=false
                    if(!isDestroyed && !isFinishing){
                        if(ChatFiles.scope(app).isNotEmpty())prepareSync(explicit)
                        else Toast.makeText(this,"Connect and sign in to set up Sync.",Toast.LENGTH_LONG).show()
                    }
                }
            }
            return
        }
        DashboardResume.remember(this, page.path.orEmpty())
        publishSyncState()
        if(explicit || !PhoneSync.chosen(this,scope))syncSettings()
        else if(PhoneSync.enabled(this)){
            AndroidAlertRegistration.ensureRegistered(this)
            networkState(SavedWebsite.connected(this))
            offerFirstRunCallSetup()
        }
    }
    private var contactOwner=""
    private fun syncSettings(){
        if(settingsOpen || isDestroyed || isFinishing)return
        val owner=ChatFiles.scope(this)
        if(owner.isEmpty()){prepareSync(true);return}
        val enabled=PhoneSync.enabled(this,owner)
        val toggle=android.widget.Switch(this).apply {
            text="Sync this account on this phone   "
            isChecked=enabled
            setPadding(48,24,48,24)
        }
        val book=android.widget.Switch(this).apply {
            text="Sync phone contacts · "+PhoneBook.status(this@MainActivity,owner)
            isChecked=PhoneBook.enabled(this@MainActivity,owner)
            setPadding(48,16,48,16)
        }
        val options=android.widget.LinearLayout(this).apply {
            orientation=android.widget.LinearLayout.VERTICAL
            addView(toggle)
            addView(book)
            addView(android.widget.Button(this@MainActivity).apply {
                isAllCaps = false
                text = if (AndroidAlertRegistration.incomingOwner(this@MainActivity)==owner)
                    "New lead notifications" else "Enable lead and WhatsApp alerts"
                setOnClickListener {
                    val activity = this@MainActivity
                    if (!PhoneSync.enabled(activity,owner) || owner != ChatFiles.scope(activity))
                        Toast.makeText(activity,"Turn on Sync and save first.",Toast.LENGTH_LONG).show()
                    else if (!activity.getSystemService(android.app.NotificationManager::class.java).areNotificationsEnabled())
                        runCatching { startActivity(Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                            .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE,packageName)) }
                    else if (AndroidAlertRegistration.incomingOwner(activity)==owner)
                        runCatching { startActivity(Intent(android.provider.Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                            .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE,packageName)
                            .putExtra(android.provider.Settings.EXTRA_CHANNEL_ID,LeadAlerts.CHANNEL)) }
                    else if (FirebaseApp.getApps(activity).isNotEmpty()) {
                        FirebaseMessaging.getInstance().isAutoInitEnabled = true
                        AndroidAlertRegistration(activity,"notification_enable").queueRetry()
                        Toast.makeText(activity,"Registering this phone for alerts…",Toast.LENGTH_SHORT).show()
                    } else Toast.makeText(activity,"Alerts are unavailable on this build.",Toast.LENGTH_LONG).show()
                }
            })
            if (updates.supported) {
                addView(android.widget.Button(this@MainActivity).apply {
                    text = updates.label
                    isAllCaps = false
                    setOnClickListener { updates.check(true) }
                })
            }
            addView(android.widget.Button(this@MainActivity).apply {
                text = "Incoming call settings"
                isAllCaps = false
                setOnClickListener {
                    if(CallNotificationSettings.open(this@MainActivity)) notificationSettingsPage=web.url
                }
            })
            addView(android.widget.Button(this@MainActivity).apply {
                text = "WhatsApp message notifications"
                isAllCaps = false
                setOnClickListener { CallNotificationSettings.openMessages(this@MainActivity) }
            })
        }
        settingsOpen=true
        AlertDialog.Builder(this).setTitle("Settings · Sync")
            .setNeutralButton("App info") { _, _ ->
                runCatching { startActivity(Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:$packageName"))) }
                    .onFailure { Toast.makeText(this, "Open Business OS in Android app settings.", Toast.LENGTH_LONG).show() }
            }
            .setMessage(SavedWebsite.coverage(this,owner)+"\n\n"+CallNotificationSettings.backgroundStatus(this)+"\n\nSync saves pages, chats and records on this phone. Keep the app open for the first download.\n\nOff uses saved copies. Turn on for lead alerts, incoming calls and messages. Long-press a blank area to return here.")
            .setView(android.widget.ScrollView(this).apply { addView(options) })
            .setNegativeButton("Cancel",null)
            .setPositiveButton("Save"){_,_->
                if(!toggle.isChecked && NativeCallService.snapshot.phase!="idle"){
                    Toast.makeText(this,"End your call before turning off Sync.",Toast.LENGTH_LONG).show()
                    return@setPositiveButton
                }
                if(!PhoneSync.set(this,owner,toggle.isChecked)){
                    Toast.makeText(this,"Could not save Sync. Check your account.",Toast.LENGTH_LONG).show()
                    return@setPositiveButton
                }
                if (!book.isChecked) PhoneBook.set(this,owner,false)
                if (toggle.isChecked && book.isChecked && (!PhoneBook.enabled(this,owner) || !PhoneBook.granted(this))) {
                    AlertDialog.Builder(this).setTitle("Sync the whole address book?")
                        .setMessage("Upload all contact names and phone numbers to your private Business OS address book for this account. Automatically add named customers from accessible WhatsApp numbers to this phone. Existing contacts are kept. Turning sync off stops future transfers and keeps saved copies.")
                        .setNegativeButton("Cancel",null)
                        .setPositiveButton("Allow sync") { _,_ ->
                            if (PhoneBook.granted(this)) PhoneBook.set(this,owner,true)
                            else {
                                contactOwner=owner
                                requestPermissions(PhoneBook.permissions,PhoneBook.REQUEST)
                            }
                        }.show()
                } else if (toggle.isChecked) PhoneBook.refresh(this)
                publishSyncState()
                networkState(SavedWebsite.connected(this))
                if(toggle.isChecked){
                    if (!enabled && AndroidAlertRegistration.resumeAfterSync(this, owner) &&
                        FirebaseApp.getApps(this).isNotEmpty()) {
                        FirebaseMessaging.getInstance().isAutoInitEnabled = true
                    }
                    AlertRegistrationJob.scheduleIfPending(this)
                    if(SavedWebsite.connected(this)){
                        SavedWebsite.visit(applicationContext,Uri.parse(web.url.orEmpty()),web.settings.userAgentString,true)
                        AndroidAlertRegistration.ensureRegistered(this)
                        if (!book.isChecked || PhoneBook.granted(this)) offerFirstRunCallSetup()
                    }else Toast.makeText(this,"Sync will start when connected.",Toast.LENGTH_LONG).show()
                }else{
                    // System-displayed alerts can arrive without our service running.
                    // Retire the device token while paused, retaining consent only
                    // for the previously registered workspace on this phone.
                    val resume = AndroidAlertRegistration.mayResume(this, owner)
                    disableLocalAlerts()
                    val alerts = getSharedPreferences("alerts", MODE_PRIVATE).edit().putBoolean("asked", true)
                    if (resume) alerts.putString("resume_scope", owner)
                    alerts.apply()
                    Toast.makeText(this,"Sync off · Using saved copies",Toast.LENGTH_LONG).show()
                }
            }.setOnDismissListener { settingsOpen=false }.show()
    }
    private var validated=false
    private var lastValidatedNetwork: android.net.Network? = null
    private var disconnected=false
    private val syncTick=object:Runnable {
        override fun run(){
            if(!foreground)return
            syncVisiblePage(false)
            web.postDelayed(this,120000L)
        }
    }
    private var refreshAfterResume: String? = null
    private var visibilityEpoch = 0
    private fun syncVisiblePage(reconnect:Boolean, resuming:Boolean=false){
        if(!foreground||isFinishing||isDestroyed)return
        val page=Uri.parse(web.url.orEmpty())
        if(!trusted(page)||!dashboard(page))return
        if (!settingsOpen && SavedWebsite.connected(this)) updates.check(false)
        if (moduleLease!=null || page.path == QuotationRuntime.PATH) {
            // The hosted dashboard refresh retains the session binding. The
            // actual open record determines native data priority independently.
            HybridSync.refresh(applicationContext, Uri.parse(origin.toString()+"/dashboard"), web.settings.userAgentString, reconnect,priority=page) {
                runOnUiThread {
                    if(foreground && !isDestroyed && !isFinishing && web.url==page.toString())
                        web.evaluateJavascript("window.dispatchEvent(new Event('phone-editor-updated'));",null)
                }
            }
            return
        }
        val recover=failedUrl?.takeIf { retryGet && errorPanel.visibility==View.VISIBLE && it==web.url }
        val address=web.url
        val epoch=visibilityEpoch
        HybridSync.refresh(applicationContext,page,web.settings.userAgentString,reconnect){ changed ->
            runOnUiThread {
                if (!isDestroyed && web.url==address) notifyPhoneData()
                if(!foreground||isFinishing||isDestroyed||web.url!=address||
                    !SavedWebsite.connected(this)||NativeCallService.snapshot.phase!="idle")return@runOnUiThread
                if(recover!=null&&reconnect&&errorPanel.visibility==View.VISIBLE){
                    // Never resubmit a POST. Only retry an interrupted dashboard GET.
                    web.loadUrl(recover)
                }else if(errorPanel.visibility!=View.VISIBLE){
                    // Keep the live WebView and its scroll position on task switches.
                    // An idle update can still be applied at the next foreground tick.
                    if(resuming || epoch!=visibilityEpoch) {
                        if(changed || reconnect)refreshAfterResume=address
                        return@runOnUiThread
                    }
                    val release=SavedWebsite.readyDeployment(this,page)
                    if(release!=null && !settingsOpen && !IncomingRingService.isRinging() &&
                        ActiveCallActivity.pendingStatus(this)==null){
                        web.evaluateJavascript("window.__businessRelease?.("+JSONObject.quote(address.orEmpty())+","+
                            JSONObject.quote(release)+")",null)
                    }
                    if(!changed && !reconnect && refreshAfterResume!=address)return@runOnUiThread
                    refreshAfterResume=null
                    web.evaluateJavascript("window.__businessRefresh?.("+JSONObject.quote(address.orEmpty())+")",null)
                }
            }
        }
    }
    private fun networkState(online:Boolean, resuming:Boolean=false){
        if(!foreground || isDestroyed || isFinishing)return
        val page=Uri.parse(web.url.orEmpty())
        if(trusted(page)&&dashboard(page))
            web.evaluateJavascript("window.__businessNetwork?.($online)",null)
        if(!online)disconnected=true
        val currentNetwork = if (online) connectivity.activeNetwork else null
        val switched = online && lastValidatedNetwork != null && currentNetwork != lastValidatedNetwork
        if(online && (!validated || switched)){
            syncVisiblePage(disconnected || switched, resuming)
            disconnected=false
        }
        lastValidatedNetwork = currentNetwork
        validated=online
    }
    private val onConnected=object:android.net.ConnectivityManager.NetworkCallback(){
        override fun onCapabilitiesChanged(network:android.net.Network,caps:android.net.NetworkCapabilities){
            runOnUiThread { networkState(SavedWebsite.connected(this@MainActivity)) }
        }
        override fun onLost(network:android.net.Network){
            runOnUiThread { networkState(SavedWebsite.connected(this@MainActivity)) }
        }
    }
    private val grantListener:(String?)->Unit={ denied ->
        runOnUiThread {
            if(foreground && !isDestroyed && ::web.isInitialized){
                val page=Uri.parse(web.url.orEmpty())
                val current=if(studioLease!=null)QuotationRuntime.PATH else ModuleRuntime.module(page,true)
                if(moduleLease!=null && trusted(page) && dashboard(page) && current?.let(OperationStockBalances::id)!=null && OperationStockWorkspaces.invalidated(current,denied)) {
                    verifyResumedGrant()
                    return@runOnUiThread
                }
                if((moduleLease!=null || studioLease!=null) && trusted(page) && dashboard(page) &&
                    (denied==null || denied==current || OperationWorkOrderWorkspaces.invalidated(current,denied) || OperationRequestWorkspaces.invalidated(current,denied) || OperationSnagWorkspaces.invalidated(current,denied) || OperationStockWorkspaces.invalidated(current,denied) || OperationInspectionWorkspaces.invalidated(current,denied) || OperationStructureWorkspaces.invalidated(current,denied) || OperationPlanWorkspaces.invalidated(current,denied) || OperationHandoverWorkspaces.invalidated(current,denied) ||
                        studioLease!=null && studioLead?.let { denied=="leads" || denied==LeadWorkspaces.PREFIX+it.id }==true || denied=="finance" && current?.startsWith(BillingWorkspaces.PREFIX)==true || denied=="projects" && current?.startsWith(ProjectWorkspaces.PREFIX)==true ||
                        denied=="leads" && current?.startsWith(LeadWorkspaces.PREFIX)==true ||
                        denied=="quotations" && current?.startsWith(QuotationWorkspaces.PREFIX)==true ||
                        current!=null && OperationWorkspaces.forModule(current)?.entity==denied)){
                    web.evaluateJavascript("window.dispatchEvent(new Event('business-access-revoked'))",null)
                }
            }
        }
    }

    private fun verifyResumedGrant(){
        val lease=moduleLease ?: studioLease ?: return
        val address=web.url ?: return
        val page=Uri.parse(address)
        if(!trusted(page) || !dashboard(page))return
        val studio=studioLease!=null
        val name=if(studio)QuotationRuntime.PATH else ModuleRuntime.module(page,true) ?: return
        val ticket=moduleReplies.snapshot(editorDocumentEpoch)
        val visibleEpoch=visibilityEpoch
        val app=applicationContext
        LocalWork.io.execute {
            var resumedVersion:String?=null
            val allowed=runCatching {
                val owner=ChatFiles.scope(app)
                if(lease!=QuotationRuntime.key(app))return@runCatching false
                ProjectWorkspaces.id(name)?.let {
                    if(!ProjectWorkspaces.member(app,lease,owner,it))return@runCatching false
                }
                LeadWorkspaces.id(name)?.let {
                    if(!LeadWorkspaces.member(app,lease,owner,it))return@runCatching false
                }
                val data=when {
                    studio -> LocalWork.read(app,lease).also { saved ->
                        studioLead?.let { mounted ->
                            val latest=LeadQuotation.attach(app,lease,owner,saved.getJSONObject("options"),mounted.id)
                            if(latest==null || latest.version!=mounted.version || latest.expires<mounted.expires)
                                return@runCatching false
                        }
                    }
                    BillingWorkspaces.id(name)!=null || name==OperationAdminSources.RECOVERY || OperationAdminSources.module(name)!=null || OperationSnagWorkspaces.revalidate(name) || OperationStockWorkspaces.revalidate(name) || OperationWorkOrderWorkspaces.revalidate(name) || OperationRequestWorkspaces.revalidate(name) || OperationInspectionWorkspaces.revalidate(name) || OperationStructureWorkspaces.revalidate(name) || OperationPlanWorkspaces.revalidate(name) || OperationHandoverWorkspaces.revalidate(name) -> {
                        val document=ModuleRuntime.read(app,page,lease)?:return@runCatching false
                        resumedVersion=document.getString("version")
                        return@runCatching true
                    }
                    name=="whatsapp" -> return@runCatching ModuleRuntime.read(app,page,lease)!=null
                    else -> LocalWork.header(app,"$lease:module:$name")
                }
                val valid=data.optString("mobileScope")==owner && (studio || data.optString("module")==name) &&
                    data.optString("version").matches(Regex("[0-9a-f]{64}")) &&
                    (ProjectWorkspaces.id(name)==null || ProjectWorkspaces.permits(data,page,owner)) &&
                    (LeadWorkspaces.id(name)==null || LeadWorkspaces.permits(data,page,owner)) &&
                    (QuotationWorkspaces.id(name)==null || QuotationWorkspaces.permits(data,page,owner) &&
                        QuotationWorkspaces.member(app,lease,owner,requireNotNull(QuotationWorkspaces.id(name)),data.getJSONObject("quotationAccess").getString("quotationId"))) &&
                    (OperationWorkspaces.id(name)==null || OperationWorkspaces.permits(data,page,owner) &&
                        OperationWorkspaces.member(app,lease,owner,requireNotNull(OperationWorkspaces.id(name)),data.getJSONObject("operationAccess"))) &&
                    data.optLong("leaseMs",OfflineGrant.DAY)<=OfflineGrant.duration(if(studio)"quotations" else name,Long.MAX_VALUE) &&
                    OfflineGrant.valid(data.optLong("verified"),data.optLong("leaseMs",OfflineGrant.DAY),System.currentTimeMillis()) &&
                    lease==QuotationRuntime.key(app)
                if(valid)resumedVersion=data.getString("version")
                valid
            }.getOrDefault(false)
            runOnUiThread {
                if(!isDestroyed && !isFinishing && foreground && visibleEpoch==visibilityEpoch &&
                    moduleReplies.current(ticket,editorDocumentEpoch) &&
                    web.url==address && (moduleLease ?: studioLease)==lease && lease==QuotationRuntime.key(app)) {
                    if(!allowed) grantListener(name)
                    else if(!studio && resumedVersion!=null) {
                        // Permission updates may have arrived while onStop had
                        // no listener. Reconcile the mounted view through the
                        // scoped bridge, retaining forms when its version agrees.
                        val detail=JSONObject().put("version",resumedVersion).toString()
                        web.evaluateJavascript("window.dispatchEvent(new CustomEvent('business-workspace-resume',{detail:$detail}))",null)
                    }
                }
            }
        }
    }

    override fun onStart(){
        super.onStart()
        foreground=true
        ReplyPump.notifyChat=phoneDataListener
        OfflineGrant.invalidated=grantListener
        validated=false
        connectivity.registerDefaultNetworkCallback(onConnected)
        networkState(SavedWebsite.connected(this), resuming=visibilityEpoch>0)
        web.postDelayed(syncTick,120000L)
    }
    override fun onStop(){
        visibilityEpoch++
        foreground=false
        if(OfflineGrant.invalidated===grantListener)OfflineGrant.invalidated=null
        if (ReplyPump.notifyChat===phoneDataListener) ReplyPump.notifyChat=null
        web.removeCallbacks(syncTick)
        connectivity.unregisterNetworkCallback(onConnected)
        super.onStop()
    }
    override fun onPause() {
        stopRing()
        super.onPause()
        DocumentSync.visible=false
        val app=applicationContext
        LocalWork.io.execute {
            runCatching {
                val scope=ChatFiles.scope(app)
                val menu=app.getSharedPreferences("mobile_identity",MODE_PRIVATE).getString("menu",null)
                if(menu!=null && PhoneSync.enabled(app,scope)){
                    val rows=LocalWork.read(app,"editor:$scope:$menu").optJSONArray("rows")
                    if(rows!=null && DocumentSync.hasPending(rows)) Edits.schedule(app)
                }
            }
        }
    }
    private fun printSavedBill(page:Uri,version:String) {
        val base=moduleLease ?: return
        val epoch=editorDocumentEpoch
        if(BillingWorkspaces.module(page)==null || !version.matches(Regex("[a-f0-9]{64}")))return
        val app=applicationContext
        LocalWork.io.execute {
            val validUntil=runCatching {
                val value=requireNotNull(ModuleRuntime.read(app,page,base))
                require(value.getString("version")==version)
                val doc=value.getJSONObject("props").getJSONObject("doc")
                require(doc.getString("status") in setOf("issued","recorded"))
                value.getLong("expires")
            }.getOrDefault(0L)
            runOnUiThread {
                if(isDestroyed || !foreground || web.url!=page.toString() || editorDocumentEpoch!=epoch ||
                    moduleLease!=base || QuotationRuntime.key(app)!=base)return@runOnUiThread
                if(validUntil<=System.currentTimeMillis()) {
                    grantListener(BillingWorkspaces.module(page))
                    return@runOnUiThread
                }
                runCatching {
                    printPage=web.url
                    getSystemService(android.print.PrintManager::class.java).print("Business OS",web.createPrintDocumentAdapter("Business OS"),null)
                }.onFailure { Toast.makeText(this,"Printing unavailable.",Toast.LENGTH_SHORT).show() }
            }
        }
    }

    private var printPage:String?=null
    override fun onResume() {
        super.onResume()
        DocumentSync.visible= !::web.isInitialized || moduleLease==null && Uri.parse(web.url.orEmpty()).path != QuotationRuntime.PATH
        if (::web.isInitialized) web.post {
            verifyResumedGrant()
            offerFirstRunCallSetup()
            updates.resumed()
            val current = Uri.parse(web.url.orEmpty())
            if (!settingsOpen && trusted(current) && dashboard(current) && SavedWebsite.connected(this))
                updates.check(false)
        }
        val printed=printPage
        printPage=null
        if(printed!=null && ::web.isInitialized && web.url==printed && trusted(Uri.parse(printed)))
            web.evaluateJavascript("window.dispatchEvent(new Event('afterprint'))",null)
        val settingsPage = notificationSettingsPage ?: return
        notificationSettingsPage = null
        if (!::web.isInitialized) return
        // Re-read capabilities after the user returns. Opening Android settings
        // is not evidence that permission was granted, and never re-subscribes.
        web.post {
            val page = Uri.parse(web.url.orEmpty())
            if (!isFinishing && !isDestroyed && web.url == settingsPage && trusted(page) && dashboard(page) &&
                lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) {
                web.evaluateJavascript("window.dispatchEvent(new Event('android-notification-settings-returned'));", null)
            }
        }
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus && ::web.isInitialized) web.post { offerFirstRunCallSetup() }
    }

    /** Android owns both permission surfaces. Full-screen access is a separate
     * special-access switch on Android 14+, not another app-generated dialog.
     * One attempt per missing permission, including upgrades from shown_v1. */
    private fun offerFirstRunCallSetup() {
        if (Build.VERSION.SDK_INT < 33 || isFinishing || isDestroyed ||
            !::web.isInitialized || !::errorPanel.isInitialized || !::origin.isInitialized ||
            !lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED) ||
            !hasWindowFocus() || settingsOpen || !PhoneSync.enabled(this) ||
            notificationPermissionReply != null || callPermissionReply != null ||
            contactOwner.isNotEmpty() || microphoneRequest != null ||
            NativeCallService.snapshot.phase != "idle" || IncomingRingService.isRinging() ||
            ActiveCallActivity.pendingStatus(this) != null) return
        val page = Uri.parse(web.url.orEmpty())
        if (!trusted(page) || !dashboard(page) || errorPanel.visibility == View.VISIBLE) return
        AndroidAlertRegistration.ensureRegistered(this)
        val prefs = getSharedPreferences("call_permission_onboarding", MODE_PRIVATE)
        val action = CallNotificationSettings.status(this).onboardingAction(
            Build.VERSION.SDK_INT,
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED,
            prefs.getBoolean("notification_requested_v2", false),
            prefs.getBoolean("full_screen_requested_v2", false),
        )
        when (action) {
            CallNotificationReadiness.OnboardingAction.REQUEST_NOTIFICATIONS -> {
                prefs.edit().putBoolean("notification_requested_v2", true).apply()
                notificationPermissionReply = { granted ->
                    if (granted && !isDestroyed && !isFinishing) {
                        web.evaluateJavascript("window.dispatchEvent(new Event('android-call-setup-completed'));", null)
                        web.post { offerFirstRunCallSetup() }
                    }
                }
                requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), NOTIFICATION_REQUEST)
            }
            CallNotificationReadiness.OnboardingAction.OPEN_FULL_SCREEN -> {
                // The user must grant access in the real Android Settings app.
                // Record the attempt before leaving; declining never causes a loop.
                prefs.edit().putBoolean("full_screen_requested_v2", true).apply()
                if (CallNotificationSettings.open(this)) notificationSettingsPage = page.toString()
            }
            CallNotificationReadiness.OnboardingAction.NONE -> Unit
        }
    }

    private fun recoverMainPage(request:WebResourceRequest, allowSaved:Boolean) {
        val address=request.url.toString()
        if(failedUrl==address && errorPanel.visibility==View.VISIBLE)return
        retryGet=allowSaved && request.method=="GET"
        progress.visibility=View.GONE
        showPageRecovery(request.url)
        if(!dashboard(request.url) || savedRecoveryUrl==address)return
        val wasOffline = !SavedWebsite.internet(this)
        LocalWork.io.execute {
            val available=SavedWebsite.hasPage(applicationContext,request.url)
            val owner=ChatFiles.scope(applicationContext)
            val session=LocalWork.session(applicationContext)
            val cached=if(wasOffline && !available && owner.isNotEmpty() && session.isNotEmpty())
                runCatching { LocalWork.read(applicationContext,"snapshot") }.getOrNull() else null
            val authorized=OfflineRecoveryPolicy.savedWorkspace(
                cached?.optString("scope"), cached?.optString("session"),
                cached?.has("menu")==true, owner, session)
            runOnUiThread {
                if(isDestroyed || isFinishing || failedUrl!=address ||
                    web.url!=address || errorPanel.visibility!=View.VISIBLE)return@runOnUiThread
                if(available && retryGet){
                    savedRecoveryUrl=address
                    web.loadUrl(address)
                }else if(OfflineRecoveryPolicy.openNative(
                        online=SavedWebsite.internet(this), dashboard=dashboard(request.url),
                        savedHtml=false, sameSessionWorkspace=authorized, foreground=foreground) &&
                    owner==ChatFiles.scope(applicationContext) && session==LocalWork.session(applicationContext)){
                    startActivity(Intent(this,WorkspaceActivity::class.java)
                        .putExtra("path",request.url.path))
                    // Keep the original WebView page for the Back button.
                    errorPanel.visibility=View.GONE
                }
            }
        }
    }

    private fun showPageRecovery(page:Uri) {
        // Keep the current web workspace. The old records activity is only
        // available by explicit choice, never as an automatic replacement.
        failedUrl=page.toString()
        errorPanel.visibility=View.VISIBLE
    }

    private fun dashboard(page: Uri): Boolean =
        page.path == "/dashboard" || page.path?.startsWith("/dashboard/") == true

    private fun enqueueOffline(raw:String,reply:JavaScriptReplyProxy){
        val request=runCatching {JSONObject(raw)}.getOrNull()?:return
        val id=request.optString("id").take(32)
        val scope=ChatFiles.scope(applicationContext)
        if(request.optString("action")=="inbox"){
            val target=Uri.parse(request.optString("url"))
            if(!trusted(target) || target.path!="/api/whatsapp/inbox" || scope.length!=73)return
            LocalWork.io.execute {
                val result=runCatching {
                    require(scope==ChatFiles.scope(applicationContext))
                    val response=SavedWebsite.cachedInbox(applicationContext,target)?:error("Saved conversation unavailable")
                    JSONObject().put("status",response.statusCode)
                        .put("data",JSONObject(response.data.bufferedReader().use{it.readText()}))
                }.getOrElse { JSONObject() }
                runOnUiThread {
                    if(!isDestroyed && scope==ChatFiles.scope(applicationContext))runCatching {
                        reply.postMessage(result.put("id",id).toString())
                    }
                }
            }
            return
        }
        if(request.optString("action")=="outbox"){
            val line=request.optString("connectionId")
            val to=request.optString("waId")
            if(!ChatAccess.allowed(applicationContext,scope,line) || !line.matches(Regex("[0-9a-fA-F-]{36}")) || !to.matches(Regex("[1-9][0-9]{7,14}"))) {
                reply.postMessage(JSONObject().put("id",id).put("rows",org.json.JSONArray()).toString())
                return
            }
            LocalWork.queueIO.execute {
                val rows=runCatching {
                    require(scope==ChatFiles.scope(applicationContext))
                    PhoneOutbox.rows(LocalWork.queue(applicationContext),scope,line,to,ReplyPump.inFlight)
                }.getOrNull()
                runOnUiThread {
                    if(!isDestroyed && scope==ChatFiles.scope(applicationContext))runCatching {
                        reply.postMessage(JSONObject().put("id",id).put("rows",rows).toString())
                    }
                }
            }
            ChatSync.focus(applicationContext,scope,line,to)
            return
        }
        if(request.optString("action")=="document"){
            val line=request.optString("line")
            val message=request.optString("message")
            if(scope.length!=73 || !listOf(line,message).all {it.matches(Regex("[0-9a-fA-F-]{36}"))})return
            ChatFiles.fetch(applicationContext,scope,line,message,"Document",true){result->
                if(!isDestroyed && scope==ChatFiles.scope(this)){
                    runCatching {startActivity(requireNotNull(result.getOrThrow()))}.onFailure {
                        Toast.makeText(this,"Download this document while connected or check your document viewer",Toast.LENGTH_LONG).show()
                    }
                }
            }
            return
        }
        LocalWork.queueIO.execute {
            val result=runCatching {
                require(raw.length<=30000 && scope.length==73 && scope==ChatFiles.scope(applicationContext))
                val payload=request.getJSONObject("payload")
                val line=payload.getString("connectionId")
                require(ChatAccess.allowed(applicationContext,scope,line))
                val number=payload.getString("to").removePrefix("+")
                val body=payload.getString("body").trim()
                require(payload.optString("messageType")=="text" && number.matches(Regex("[1-9][0-9]{7,14}")) && body.length in 1..4096)
                require(ChatHistory.contact(applicationContext,scope,line,number)!=null)
                LocalWork.add(applicationContext,scope,line,number,body,
                    request.optString("localId").ifEmpty { java.util.UUID.randomUUID().toString() },
                    payload.optString("replyToId"))
            }
            runOnUiThread {
                if(!isDestroyed && scope==ChatFiles.scope(applicationContext))runCatching {
                    reply.postMessage(JSONObject().put("id",id).put("queued",result.isSuccess)
                        .put("localId",result.getOrNull()).toString())
                    if(result.isSuccess)notifyPhoneData()
                }
            }
        }
    }

    private fun handleBridge(raw: String, reply: JavaScriptReplyProxy) {
        if (raw.length > 100000) return
        val request = runCatching { JSONObject(raw) }.getOrNull() ?: return
        val id = request.optString("id").take(32)
        fun respond(data: JSONObject) {
            runCatching { reply.postMessage(data.put("id", id).toString()) }
        }
        val action = request.optString("action")
        if (action == "open_chats") {
            val page = Uri.parse(web.url.orEmpty())
            val connection = request.optString("connectionId")
            if (!trusted(page) || !dashboard(page) || !connection.matches(Regex("[a-fA-F0-9-]{36}"))) {
                respond(JSONObject().put("error", "Open WhatsApp first"))
                return
            }
            resumePrefs.edit().putString("connection", connection).apply()
            openChatPath(WhatsAppRoute.path(connection) ?: "/dashboard/whatsapp")
            respond(JSONObject())
            return
        }
        if (action in setOf("composer_read", "composer_save")) {
            val page=Uri.parse(web.url.orEmpty())
            val owner=ChatFiles.scope(applicationContext)
            val scope=request.optString("scope")
            val line=scope.takeLast(36)
            if (!trusted(page) || page.path?.trimEnd('/')!="/dashboard/whatsapp" ||
                !ChatAccess.matches(owner,scope) || !ChatAccess.allowed(applicationContext,owner,line)) {
                respond(JSONObject().put("error","Open the authorized WhatsApp account to recover drafts."))
                return
            }
            LocalWork.io.execute {
                val result=runCatching { ChatDrafts.access(applicationContext,owner,request) }
                    .getOrElse { JSONObject().put("error","Draft save was not confirmed. Reopen this account before leaving your draft.") }
                runOnUiThread {
                    if (!isDestroyed && web.url==page.toString() && ChatFiles.scope(applicationContext)==owner)
                        respond(if(ChatAccess.allowed(applicationContext,owner,line)) result
                            else JSONObject().put("error","WhatsApp access changed. Reconnect to recover your saved draft."))
                }
            }
            return
        }
        if (action in setOf("inbox_read", "inbox_save")) {
            val page = Uri.parse(web.url.orEmpty())
            if (!trusted(page) || page.path?.trimEnd('/') != "/dashboard/whatsapp") {
                respond(JSONObject())
                return
            }
            if (action == "inbox_read" && request.has("thread")) {
                val owner = ChatFiles.scope(applicationContext)
                val key = request.optString("scope")
                val phone = request.optString("thread")
                val before = request.optString("before").takeIf { it.isNotEmpty() }
                LocalWork.io.execute {
                    val saved = SavedWebsite.threadPreview(applicationContext, owner, key, phone,before)
                    runOnUiThread {
                        if (!isDestroyed && web.url == page.toString() && ChatFiles.scope(applicationContext) == owner)
                            respond(JSONObject().put("thread", saved?.takeIf { ChatAccess.allowed(applicationContext,owner,key.takeLast(36)) }))
                    }
                }
                return
            }
            val connection = request.optString("scope").takeLast(36)
            val owner = ChatFiles.scope(applicationContext)
            if (!ChatAccess.matches(owner,request.optString("scope")) || !ChatAccess.allowed(applicationContext,owner,connection)) {
                respond(JSONObject())
                return
            }
            if (action == "inbox_save" && connection.matches(Regex("[a-fA-F0-9-]{36}")))
                resumePrefs.edit().putString("connection", connection).apply()
            InboxPreview.access(applicationContext, action.substringBefore('_') + ":" + request.optString("scope"),
                if (action.endsWith("_save")) request.optJSONObject("preview")?.toString() ?: "{}" else null) { result ->
                runOnUiThread {
                    if (!isDestroyed && web.url == page.toString()) respond(if(ChatAccess.allowed(applicationContext,owner,connection)) result else JSONObject())
                }
            }
            return
        }
        if (raw.length > 4096) return
        if (action == "ring_stop") {
            stopRing()
            respond(JSONObject())
            return
        }
        if (action == "ring_start") {
            val page = Uri.parse(web.url.orEmpty())
            if (!trusted(page) || !dashboard(page) || NativeCallService.snapshot.phase != "idle" || !lifecycle.currentState.isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED)) {
                respond(JSONObject().put("error", "WhatsApp is not visible"))
                return
            }
            // A web poll must never cancel a system call alert. That would leave
            // only an Activity ringtone, which stops as soon as the screen locks.
            val callId = request.optString("callId")
            if (callId.isNotEmpty() && BusinessMessagingService.ringing(this, callId.hashCode())) {
                stopRing()
                respond(JSONObject())
                return
            }
            runCatching {
                val tone = incomingTone ?: android.media.RingtoneManager.getRingtone(
                    this, android.media.RingtoneManager.getDefaultUri(android.media.RingtoneManager.TYPE_RINGTONE)
                ) ?: error("Ringtone unavailable")
                if (incomingTone == null) {
                    tone.audioAttributes = android.media.AudioAttributes.Builder()
                        .setUsage(android.media.AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                        .setContentType(android.media.AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
                    if (Build.VERSION.SDK_INT >= 28) tone.isLooping = true
                }
                incomingTone = tone
                if (!tone.isPlaying) tone.play()
                ringHandler.removeCallbacks(silence)
                ringHandler.postDelayed(silence, 3200L)
                respond(JSONObject())
            }.onFailure { respond(JSONObject().put("error", "Ringtone unavailable")) }
            return
        }
        if (action.startsWith("native_call_")) {
            handleCallCommand(request, action, ::respond)
            return
        }
        val page = Uri.parse(web.url.orEmpty())
        if (!trusted(page) || !dashboard(page)) {
            respond(JSONObject().put("error", "Open the signed-in dashboard"))
            return
        }
        fun respondNotifications(result: JSONObject) = respond(CallNotificationSettings.metadata(this, result))
        if (action == "notification_capabilities") {
            respondNotifications(JSONObject())
            return
        }
        if (action == "notification_settings") {
            if (!lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) {
                respondNotifications(JSONObject().put("error", "Open Business OS before changing call notifications."))
                return
            }
            if (CallNotificationSettings.open(this)) {
                notificationSettingsPage = page.toString()
                respondNotifications(JSONObject())
            } else respondNotifications(JSONObject().put("error", "Open Business OS notification settings on your phone."))
            return
        }
        if (action !in setOf("notification_prepare", "notification_status", "notification_enable", "notification_disable")) {
            respond(JSONObject().put("error", "Unsupported Android action"))
            return
        }
        if (FirebaseApp.getApps(this).isEmpty()) runCatching { FirebaseApp.initializeApp(applicationContext) }
        if (FirebaseApp.getApps(this).isEmpty()) {
            @Suppress("DEPRECATION")
            val version = runCatching { packageManager.getPackageInfo(packageName, 0).versionName }.getOrNull().orEmpty()
            respondNotifications(JSONObject().put("nativeConfigured", false).put("subscribed", false)
                .put("error", "Notifications could not start in Business OS $version. Close and reopen the app, then retry."))
            return
        }
        val prefs = getSharedPreferences("alerts", MODE_PRIVATE)
        val notificationsAllowed = CallNotificationSettings.status(this).notificationsAllowed
        val setup = action == "notification_prepare"
        val enabling = action == "notification_enable" || setup
        if (setup && !prefs.getBoolean("enabled", false) && prefs.getBoolean("asked", false) && !AndroidAlertRegistration.hasPending(this)) {
            respondNotifications(JSONObject().put("configured", true).put("subscribed", false))
            return
        }
        val registration = AndroidAlertRegistration(this, action)
        fun finishRegistration(token: String, result: JSONObject) {
            if (isDestroyed || isFinishing || web.url != page.toString()) return
            val accepted = registration.accept(token, result)
            if (action == "notification_disable" && registration.current()) {
                disableLocalAlerts()
                prefs.edit().putBoolean("asked", true).apply()
            }
            respondNotifications(accepted)
        }
        fun register() {
            if (!SavedWebsite.connected(this)) {
                finishRegistration("", registration.deferred())
                return
            }
            // Persist the approved operation before the Activity or its page can disappear.
            if (registration.operation == "subscribe") registration.queueRetry()
            FirebaseMessaging.getInstance().isAutoInitEnabled = true
            FirebaseMessaging.getInstance().token.addOnCompleteListener { task ->
                if (!registration.current()) {
                    respondNotifications(JSONObject().put("error", "Sign-in changed. Reopen this page."))
                    return@addOnCompleteListener
                }
                if (!task.isSuccessful) {
                    finishRegistration("", registration.deferred())
                    return@addOnCompleteListener
                }
                val token = task.result
                // Use the authenticated WebView session only against the fixed API.
                val cookie = CookieManager.getInstance().getCookie(origin.toString() + "/api/whatsapp/calling/android-push")
                if (cookie.isNullOrBlank()) {
                    respondNotifications(JSONObject().put("error", "Sign in again in the Android app."))
                    return@addOnCompleteListener
                }
                Thread {
                    val result = runCatching {
                        registration.post(token, cookie)
                    }
                    runOnUiThread {
                        if (isDestroyed || isFinishing || web.url != page.toString()) return@runOnUiThread
                        val response = result.fold(
                            { registration.response(it.status, it.body, cookie, it.cookies) },
                            { registration.deferred() },
                        )
                        finishRegistration(token, response)
                    }
                }.start()
            }
        }
        if (action == "notification_status" && (!notificationsAllowed ||
                (!prefs.getBoolean("enabled", false) && !AndroidAlertRegistration.hasPending(this)))) {
            respondNotifications(registration.saved())
        } else if (!SavedWebsite.connected(this)) {
            finishRegistration("", registration.deferred())
        } else if (setup && !notificationsAllowed) {
            // A background WebView status refresh must not repeatedly request
            // permission. The native foreground onboarding owns that request.
            offerFirstRunCallSetup()
            respondNotifications(registration.saved())
        } else if (enabling && Build.VERSION.SDK_INT >= 33 &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            if (notificationPermissionReply != null) {
                respondNotifications(JSONObject().put("error", "Notification permission request in progress"))
                return
            }
            prefs.edit().putBoolean("asked", true).apply()
            getSharedPreferences("call_permission_onboarding", MODE_PRIVATE).edit()
                .putBoolean("notification_requested_v2", true).apply()
            notificationPermissionReply = { granted ->
                if (granted && web.url == page.toString()) {
                    register()
                    web.post { offerFirstRunCallSetup() }
                } else respondNotifications(JSONObject().put("error", "Allow notifications in Android settings and retry"))
            }
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), NOTIFICATION_REQUEST)
        } else if (enabling && !notificationsAllowed) {
            respondNotifications(JSONObject().put("error", "Allow notifications in Android settings and retry"))
        } else register()
    }

    private fun handleCallCommand(request: JSONObject, action: String, respond: (JSONObject) -> Unit) {
        // Cancellation also works during navigation away from WhatsApp. Drop
        // an outstanding permission continuation before it can start audio.
        if (action == "native_call_end" && trusted(Uri.parse(web.url.orEmpty()))) {
            callPermissionReply = null
            ActiveCallActivity.cancelPending()
            respond(runCatching { NativeCallService.command(this, action) }
                .getOrElse { JSONObject().put("error", "Call control unavailable") })
            return
        }
        if (!trusted(Uri.parse(web.url.orEmpty())) || Uri.parse(web.url.orEmpty()).path?.contains("/dashboard/whatsapp") != true) {
            respond(JSONObject().put("error", "Open WhatsApp Calling first"))
            return
        }
        if (action == "native_call_status") {
            val active = NativeCallService.snapshot
            respond(if (active.phase != "idle") active.json()
                else ActiveCallActivity.pendingStatus(this) ?: active.json())
            return
        }
        if (action in setOf("native_call_mute", "native_call_speaker")) {
            respond(runCatching { NativeCallService.command(this, action) }
                .getOrElse { JSONObject().put("error", "Call control unavailable") })
            return
        }
        if (action !in setOf("native_call_start", "native_call_answer")) {
            respond(JSONObject().put("error", "Unknown call action"))
            return
        }
        if (action == "native_call_start") {
            callPermissionReply = null
            if (!lifecycle.currentState.isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED)) {
                respond(JSONObject().put("error", "Return to Business OS to start a call"))
                return
            }
            respond(runCatching {
                ActiveCallActivity.startOutgoing(this, request.getString("connectionId"),
                    request.getString("recipient"), request.optString("displayName"))
            }.getOrElse { JSONObject().put("error", it.message ?: "Could not open native call") })
            return
        }
        val answerPage = web.url.orEmpty()
        val answerSession = LocalWork.session(this)
        val missing = CallPermissions.missingToRequest(this)
        fun begin() {
            val current = Uri.parse(web.url.orEmpty())
            if (!lifecycle.currentState.isAtLeast(androidx.lifecycle.Lifecycle.State.RESUMED) ||
                answerSession.isBlank() || LocalWork.session(this) != answerSession ||
                web.url.orEmpty() != answerPage || !trusted(current) ||
                current.path?.contains("/dashboard/whatsapp") != true) {
                respond(JSONObject().put("error", "Return to WhatsApp Calling and tap Answer again"))
                return
            }
            respond(runCatching {
                NativeCallService.begin(this, request.getString("connectionId"),
                    request.getString("recipient"), action == "native_call_answer",
                    request.optString("displayName")).also {
                    if (action == "native_call_answer") IncomingCallActivity.silence(this, request.getString("recipient"))
                    startActivity(Intent(this, ActiveCallActivity::class.java))
                }
            }.getOrElse { JSONObject().put("error", it.message ?: "Could not start native call") })
        }
        if (missing.isEmpty()) begin()
        else {
            if (callPermissionReply != null) {
                respond(JSONObject().put("error", "Permission request in progress"))
                return
            }
            callPermissionReply = { granted ->
                if (granted) begin() else respond(JSONObject().put("error", "Microphone and notification permissions are required"))
            }
            CallPermissions.markPromptedIfNeeded(this, missing)
            requestPermissions(missing.toTypedArray(), CALL_PERMISSION_REQUEST)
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

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<String>, results: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, results)
        if (requestCode == PhoneBook.REQUEST) {
            val owner=contactOwner
            contactOwner=""
            if (PhoneBook.granted(this) && PhoneSync.enabled(this,owner)) PhoneBook.set(this,owner,true)
            else Toast.makeText(this,"Contacts are off. Allow Contacts in App info to sync.",Toast.LENGTH_LONG).show()
            return
        }
        if (requestCode == CALL_PERMISSION_REQUEST) {
            val callback = callPermissionReply
            callPermissionReply = null
            callback?.invoke(CallPermissions.requiredGranted(permissions, results) { checkSelfPermission(it) == PackageManager.PERMISSION_GRANTED })
        } else if (requestCode == NOTIFICATION_REQUEST) {
            val callback = notificationPermissionReply
            notificationPermissionReply = null
            callback?.invoke(results.firstOrNull() == PackageManager.PERMISSION_GRANTED)
        } else if (requestCode == MIC_REQUEST) {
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
    private fun download(source: WorkspaceDownload, destination: Uri) {
        val url=source.url
        if (!trusted(Uri.parse(url)) || destination.scheme != "content") return
        val app=applicationContext
        val outputOwner=runCatching {
            DownloadDestinations.shared.claim(destination.toString()){source.current(app)}
        }.getOrNull()?:return
        fun current()=outputOwner.current()
        val cookie = CookieManager.getInstance().getCookie(url)
        val userAgent = web.settings.userAgentString
        val uri=Uri.parse(url)
        val mediaKey=SavedMedia.key(applicationContext,uri)
        Thread {
            var connection: HttpURLConnection? = null
            val success = try {
                check(current())
                if(mediaKey!=null && !SavedWebsite.connected(applicationContext)){
                    check(mediaKey==SavedMedia.key(applicationContext,uri))
                    val offline=checkNotNull(SavedMedia.offline(applicationContext,uri))
                    outputOwner.open {checkNotNull(contentResolver.openOutputStream(destination,"w"))}.use { output->
                        offline.data.use {
                            WorkspaceDownload.transfer(it,output,-1L,offline.mimeType=="application/pdf",false,::current)
                        }
                    }
                }else{
                PhoneSync.requireEnabled(applicationContext)
                val request = URL(url).openConnection() as HttpURLConnection
                connection = request
                request.instanceFollowRedirects = false
                request.connectTimeout = 15000
                request.readTimeout = 30000
                request.setRequestProperty("User-Agent", userAgent)
                if (!cookie.isNullOrEmpty()) request.setRequestProperty("Cookie", cookie)
                request.setRequestProperty("Accept-Encoding","identity")
                check(current() && PhoneSync.enabled(app,source.owner))
                check(request.responseCode==200 && current())
                val mime = request.contentType.orEmpty().substringBefore(';').trim().lowercase()
                check(mime!="text/html")
                val pdf=mime=="application/pdf"
                if(mediaKey!=null && uri.encodedPath.orEmpty().endsWith("/pdf"))check(pdf)
                val saved=outputOwner.open({PhoneSync.enabled(app,source.owner)}) {
                    checkNotNull(contentResolver.openOutputStream(destination,"w"))
                }.use { output ->
                    request.inputStream.use { input ->
                        WorkspaceDownload.transfer(input,output,request.contentLengthLong,pdf,pdf && mediaKey!=null) {
                            PhoneSync.enabled(app,source.owner) && current()
                        }
                    }
                }
                check(current())
                if(mediaKey!=null && saved!=null)runCatching {
                    SavedMedia.remember(applicationContext,uri,mediaKey,mime,saved,source)
                }
                }
                true
            } catch (_: Exception) {
                // A provider may reuse this URI for another selected export.
                // Retain incomplete output: deleting it can invalidate a newer
                // picker result even before that replacement opens its stream.
                false
            } finally {
                runCatching { outputOwner.release() }
                connection?.disconnect()
            }
            runOnUiThread {
                if(outputOwner.latest() && source.current(app) && !isDestroyed)
                    Toast.makeText(this, if (success) "File saved" else "Download incomplete. Review the saved file, then retry.", Toast.LENGTH_LONG).show()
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

    override fun onDestroy() {
        draftPrint.close()
        cancelNativeGoogleSignIn()
        nativeGoogleScope.cancel()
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
        private const val NOTIFICATION_REQUEST = 104
        private const val CALL_PERMISSION_REQUEST = 105
    }
}
