package com.brief.desktop

import android.annotation.SuppressLint
import android.app.AlertDialog
import android.app.PictureInPictureParams
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.media.AudioAttributes
import android.media.AudioManager
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.print.PrintAttributes
import android.print.PrintManager
import android.provider.Settings
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.util.Base64
import android.util.Rational
import android.view.LayoutInflater
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.lifecycle.lifecycleScope
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewFeature
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.BufferedWriter
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FileOutputStream
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URLDecoder
import java.net.URLEncoder
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Locale
import java.util.concurrent.TimeUnit

/**
 * Hosts the full Brief v2.0.1 HTML/CSS/JS UI via AndroidX `WebViewAssetLoader`
 * (`https://appassets.androidplatform.net/assets/app.html`) — Google's official
 * secure origin standard (`allowFileAccess = false`, zero file-URL flags, zero
 * Play Protect / Samsung McAfee WebView false positives) with Samsung Algorithmic
 * Darkening disabled (zero muddy gray wash!) and hardware-accelerated 60-120fps animations.
 */
class MainActivity : AppCompatActivity() {
    private lateinit var vault: ApiKeyVault
    private val aiClient = BriefAiClient()
    private val minecraftBridge = MinecraftBridge()
    private val briefChatBridge: BriefChatBridge by lazy {
        BriefChatBridge(
            applicationContext,
            vault,
            aiClient,
            getOAuthCreds = {
                val cidRes = runCatching { getString(R.string.brief_google_oauth_client_id) }.getOrNull().orEmpty().trim()
                val csecRes = runCatching { getString(R.string.brief_google_oauth_client_secret) }.getOrNull().orEmpty().trim()
                val cid = cidRes.ifBlank { (uiPrefs.getString("google_oauth_client_id", "") ?: "").trim() }
                val csec = csecRes.ifBlank { (uiPrefs.getString("google_oauth_client_secret", "") ?: "").trim() }
                cid to csec
            }
        ) { ch, payload ->
            emitJsEvent(ch, payload)
        }
    }
    private lateinit var agent: PhoneAgentRunner
    private lateinit var webView: WebView
    private lateinit var uiPrefs: android.content.SharedPreferences
    private var setupDialog: AlertDialog? = null
    private var pendingInstallApkFile: File? = null
    private var speechRecognizer: SpeechRecognizer? = null
    @Volatile
    private var voiceMemoKeepListening: Boolean = false
    @Volatile
    private var voiceMemoCycle: Int = 0
    @Volatile
    private var briefChimeMuted: Boolean = false
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    private var pendingWebMediaRequest: PermissionRequest? = null
    @Volatile
    private var liveModeActive: Boolean = false
    @Volatile
    private var liveActiveCall: okhttp3.Call? = null
    @Volatile
    private var liveTtsCall: okhttp3.Call? = null
    @Volatile
    private var liveTtsSeq: Long = 0L
    private var androidTts: TextToSpeech? = null
    @Volatile
    private var liveTtsDone: CompletableDeferred<Boolean>? = null
    @Volatile
    private var pendingGoogleOAuthVerifier: String = ""
    @Volatile
    private var pendingGoogleOAuthState: String = ""
    @Volatile
    private var pendingGoogleOAuthDeferred: CompletableDeferred<JSONObject>? = null
    @Volatile
    private var pendingGoogleLoopbackServer: ServerSocket? = null
    private val ttsPreviewCache = java.util.Collections.synchronizedMap(
        object : LinkedHashMap<String, JSONObject>(32, 0.75f, true) {
            override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, JSONObject>?): Boolean = size > 32
        }
    )
    private val updateHttp: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(120, TimeUnit.SECONDS)
        .followRedirects(true)
        .followSslRedirects(true)
        .build()
    private val fastHttp: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(6, TimeUnit.SECONDS)
        .readTimeout(12, TimeUnit.SECONDS)
        .callTimeout(14, TimeUnit.SECONDS)
        .followRedirects(true)
        .followSslRedirects(true)
        .build()
    private val ttsHttp: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(8, TimeUnit.SECONDS)
        .readTimeout(22, TimeUnit.SECONDS)
        .callTimeout(25, TimeUnit.SECONDS)
        .followRedirects(true)
        .followSslRedirects(true)
        .build()

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.statusBarColor = Color.parseColor("#090A0D")
        window.navigationBarColor = Color.parseColor("#090A0D")
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            window.attributes = window.attributes.apply {
                layoutInDisplayCutoutMode = android.view.WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            }
        }

        vault = ApiKeyVault(this)
        uiPrefs = getSharedPreferences("brief_ui_state_v201", Context.MODE_PRIVATE)
        agent = PhoneAgentRunner(this, aiClient, vault)
        minecraftBridge.onConnectionChanged = { connected, port ->
            emitJsEvent(
                "mc:progress",
                JSONObject()
                    .put("phase", if (connected) "paired" else "disconnected")
                    .put("paired", connected)
                    .put("port", port)
                    .put("command", "/connect 127.0.0.1:$port")
                    .put("sent", if (connected) 1 else 0)
                    .put("total", 1)
                    .put("failed", 0)
                    .put(
                        "message",
                        if (connected) "Paired live with Minecraft Pocket!"
                        else "Minecraft disconnected — run /connect 127.0.0.1:$port to reconnect."
                    )
            )
        }

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView = WebView(this).apply {
            setBackgroundColor(Color.parseColor("#090A0D"))
            setLayerType(View.LAYER_TYPE_HARDWARE, null)
            isVerticalScrollBarEnabled = true
            isHorizontalScrollBarEnabled = false
            overScrollMode = View.OVER_SCROLL_IF_CONTENT_SCROLLS
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                databaseEnabled = true
                allowFileAccess = false
                allowContentAccess = false
                setGeolocationEnabled(false)
                javaScriptCanOpenWindowsAutomatically = false
                setSupportMultipleWindows(false)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    safeBrowsingEnabled = true
                }
                textZoom = 100
                useWideViewPort = true
                loadWithOverviewMode = true
                setSupportZoom(false)
                builtInZoomControls = false
                displayZoomControls = false
                mediaPlaybackRequiresUserGesture = false
                cacheMode = WebSettings.LOAD_NO_CACHE
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    @Suppress("DEPRECATION")
                    isForceDarkAllowed = false
                }
                if (WebViewFeature.isFeatureSupported(WebViewFeature.ALGORITHMIC_DARKENING)) {
                    WebSettingsCompat.setAlgorithmicDarkeningAllowed(this, false)
                }
            }
            webChromeClient = object : WebChromeClient() {
                override fun onPermissionRequest(request: PermissionRequest) {
                    runOnUiThread {
                        val appOrigin = request.origin.scheme == "https" && request.origin.host == "appassets.androidplatform.net"
                        val wantsAudio = request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
                        val wantsVideo = request.resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)
                        if (appOrigin && (wantsAudio || wantsVideo)) {
                            val missing = mutableListOf<String>()
                            if (wantsAudio && ContextCompat.checkSelfPermission(this@MainActivity, android.Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                                missing.add(android.Manifest.permission.RECORD_AUDIO)
                            }
                            if (wantsVideo && ContextCompat.checkSelfPermission(this@MainActivity, android.Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                                missing.add(android.Manifest.permission.CAMERA)
                            }
                            if (missing.isEmpty()) {
                                val grantList = mutableListOf<String>()
                                if (wantsAudio) grantList.add(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
                                if (wantsVideo) grantList.add(PermissionRequest.RESOURCE_VIDEO_CAPTURE)
                                request.grant(grantList.toTypedArray())
                            } else {
                                pendingWebMediaRequest = request
                                androidx.core.app.ActivityCompat.requestPermissions(
                                    this@MainActivity,
                                    missing.toTypedArray(),
                                    1002
                                )
                            }
                        } else {
                            request.deny()
                        }
                    }
                }
            }
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    val uri = request.url
                    val isLocalApp = uri.scheme == "https" &&
                        uri.host == "appassets.androidplatform.net" &&
                        uri.path?.startsWith("/assets/") == true
                    // Keep the Javascript bridge on the trusted local app origin. External
                    // pages are opened only through Brief's explicit external-link action.
                    return !isLocalApp
                }

                override fun shouldInterceptRequest(
                    view: WebView,
                    request: WebResourceRequest
                ): WebResourceResponse? {
                    val uri = request.url
                    val isLocalApp = uri.scheme == "https" && uri.host == "appassets.androidplatform.net"
                    val host = uri.host.orEmpty().lowercase()
                    val path = uri.path.orEmpty()
                    val isApprovedAppResource = uri.scheme == "https" && when {
                        host == "raw.githubusercontent.com" -> path.startsWith("/albrhe1466-dotcom/Brief/main/")
                        host == "albrhe1466-dotcom.github.io" -> path.startsWith("/Brief/")
                        host == "api.github.com" -> (path == "/repos/albrhe1466-dotcom/Brief/releases/tags/v2.7.0" || path == "/repos/albrhe1466-dotcom/Brief/releases/tags/v2.6.1" || path == "/repos/albrhe1466-dotcom/Brief/releases/tags/v2.6.0" || path == "/repos/albrhe1466-dotcom/Brief/releases/tags/v2.5.8" || path == "/repos/albrhe1466-dotcom/Brief/releases/tags/v2.5.7" || path == "/repos/albrhe1466-dotcom/Brief/releases/tags/v2.5.6" || path == "/repos/albrhe1466-dotcom/Brief/releases/tags/v2.5.5" || path == "/repos/albrhe1466-dotcom/Brief/releases/tags/v2.5.4" || path == "/repos/albrhe1466-dotcom/Brief/releases/tags/v2.5.3" || path == "/repos/albrhe1466-dotcom/Brief/releases/tags/v2.5.2" || path == "/repos/albrhe1466-dotcom/Brief/releases/tags/v2.5.1" || path == "/repos/albrhe1466-dotcom/Brief/releases/tags/v2.5.0" || path == "/repos/albrhe1466-dotcom/Brief/releases/tags/v2.4.9" || path == "/repos/albrhe1466-dotcom/Brief/releases/tags/v2.4.8" || path == "/repos/albrhe1466-dotcom/Brief/releases/tags/v2.4.7" || path == "/repos/albrhe1466-dotcom/Brief/releases/tags/v2.4.6" || path == "/repos/albrhe1466-dotcom/Brief/releases/tags/v2.4.5" || path == "/repos/albrhe1466-dotcom/Brief/releases/tags/v2.4.4" || path == "/repos/albrhe1466-dotcom/Brief/releases/tags/v2.4.3" || path == "/repos/albrhe1466-dotcom/Brief/releases/tags/v2.4.2" || path == "/repos/albrhe1466-dotcom/Brief/releases/tags/v2.4.1" || path == "/repos/albrhe1466-dotcom/Brief/releases/tags/v2.4.0" || path == "/repos/albrhe1466-dotcom/Brief/releases/tags/v2.3.9" || path == "/repos/albrhe1466-dotcom/Brief/releases/tags/v2.3.8" || path == "/repos/albrhe1466-dotcom/Brief/releases/tags/v2.3.7" || path == "/repos/albrhe1466-dotcom/Brief/releases/tags/v2.3.6" || path == "/repos/albrhe1466-dotcom/Brief/releases/tags/v2.3.5" || path == "/repos/albrhe1466-dotcom/Brief/releases/tags/v2.3.4" || path == "/repos/albrhe1466-dotcom/Brief/releases/tags/v2.3.3" || path == "/repos/albrhe1466-dotcom/Brief/releases/tags/v2.3.2" || path == "/repos/albrhe1466-dotcom/Brief/releases/tags/v2.3.1" || path == "/repos/albrhe1466-dotcom/Brief/releases/tags/v2.3.0" || path == "/repos/albrhe1466-dotcom/Brief/releases/tags/v2.2.9" || path == "/repos/albrhe1466-dotcom/Brief/releases/tags/v2.2.8" || path == "/repos/albrhe1466-dotcom/Brief/releases/tags/v2.2.0-beta" || path == "/repos/albrhe1466-dotcom/Brief/releases/latest")
                        host == "api.puter.com" -> path.startsWith("/puterai/openai/v1/")
                        host == "fonts.googleapis.com" || host == "fonts.gstatic.com" -> true
                        host == "www.google.com" || host.endsWith(".gstatic.com") -> true
                        else -> false
                    }
                    if (!isLocalApp && !isApprovedAppResource) {
                        return WebResourceResponse("text/plain", "utf-8", ByteArrayInputStream(ByteArray(0)))
                    }
                    // Brief may fetch its public release feed and static images/fonts,
                    // but no remote page, script, or unlisted host gets WebView access.
                    if (!isLocalApp) return null
                    val resp = assetLoader.shouldInterceptRequest(uri)
                        ?: return WebResourceResponse("text/plain", "utf-8", ByteArrayInputStream(ByteArray(0)))
                    val headers = HashMap<String, String>(resp.responseHeaders ?: emptyMap())
                    headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
                    headers["Pragma"] = "no-cache"
                    headers["Expires"] = "0"
                    resp.responseHeaders = headers
                    return resp
                }
            }
            addJavascriptInterface(BriefJsBridge(), "BriefAndroidBridge")
        }
        val rootContainer = FrameLayout(this).apply {
            setBackgroundColor(Color.parseColor("#090A0D"))
            layoutParams = FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
            addView(
                webView,
                FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT,
                    FrameLayout.LayoutParams.MATCH_PARENT
                )
            )
        }
        setContentView(rootContainer)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }
        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { v, windowInsets ->
            val barsAndCutout = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            val ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime())
            val bottomInset = maxOf(barsAndCutout.bottom, ime.bottom)
            v.setPadding(barsAndCutout.left, barsAndCutout.top, barsAndCutout.right, bottomInset)
            WindowInsetsCompat.CONSUMED
        }
        ViewCompat.requestApplyInsets(rootContainer)
        webView.clearCache(true)
        webView.loadUrl("https://appassets.androidplatform.net/assets/app.html?v=292")

        // Automatically request official Android runtime Notifications permission on launch so Permissions is never empty!
        if (Build.VERSION.SDK_INT >= 33 && !OemCompatibilityHelper.hasNotificationPermission(this)) {
            androidx.core.app.ActivityCompat.requestPermissions(
                this,
                arrayOf(android.Manifest.permission.POST_NOTIFICATIONS),
                1001
            )
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) webView.goBack() else finish()
            }
        })
        registerNetworkMonitor()
    }

    private fun readCurrentNetworkStatus(): JSONObject {
        return runCatching {
            val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            val net = cm.activeNetwork
            val caps = if (net != null) cm.getNetworkCapabilities(net) else null
            val hasInternet = caps != null &&
                caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) &&
                (caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) ||
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) ||
                    caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN))
            val kind = when {
                !hasInternet || caps == null -> "none"
                caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
                caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "cellular"
                else -> "other"
            }
            JSONObject().put("online", hasInternet).put("type", kind)
        }.getOrElse { JSONObject().put("online", true).put("type", "unknown") }
    }

    private fun registerNetworkMonitor() {
        runCatching {
            val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
            val cb = object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) {
                    emitJsEvent("network:status", readCurrentNetworkStatus())
                }
                override fun onLost(network: Network) {
                    webView.postDelayed({ emitJsEvent("network:status", readCurrentNetworkStatus()) }, 250L)
                }
                override fun onCapabilitiesChanged(network: Network, networkCapabilities: NetworkCapabilities) {
                    emitJsEvent("network:status", readCurrentNetworkStatus())
                }
            }
            networkCallback = cb
            cm.registerDefaultNetworkCallback(cb)
        }
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == 1002) {
            val audioOk = ContextCompat.checkSelfPermission(this, android.Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
            val camOk = ContextCompat.checkSelfPermission(this, android.Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED
            pendingWebMediaRequest?.let { req ->
                pendingWebMediaRequest = null
                val grantList = mutableListOf<String>()
                if (audioOk && req.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) {
                    grantList.add(PermissionRequest.RESOURCE_AUDIO_CAPTURE)
                }
                if (camOk && req.resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) {
                    grantList.add(PermissionRequest.RESOURCE_VIDEO_CAPTURE)
                }
                if (grantList.isNotEmpty()) req.grant(grantList.toTypedArray()) else req.deny()
            }
            emitJsEvent("voice:permission", JSONObject().put("granted", audioOk).put("cameraGranted", camOk))
        } else if (requestCode == 1004 || requestCode == 1005) {
            emitJsEvent("briefchat:updated", briefChatBridge.getPublicStatus())
        }
        refreshSetupDialogUi()
        emitJsEvent("models:updated", buildBundleObject())
        runCatching { emitJsEvent("briefchat:updated", briefChatBridge.getPublicStatus()) }
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (liveModeActive && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            runCatching {
                val params = PictureInPictureParams.Builder()
                    .setAspectRatio(Rational(1, 1))
                    .build()
                enterPictureInPictureMode(params)
            }
        }
    }

    private fun muteRecognizerChime() {
        // Mute ONLY Notification/System streams — NEVER touch STREAM_MUSIC so Brief's own Live voice is ALWAYS 100% loud!
        runCatching {
            val am = getSystemService(Context.AUDIO_SERVICE) as AudioManager
            for (s in intArrayOf(AudioManager.STREAM_NOTIFICATION, AudioManager.STREAM_SYSTEM)) {
                am.adjustStreamVolume(s, AudioManager.ADJUST_MUTE, 0)
            }
            briefChimeMuted = true
        }
    }

    private fun unmuteMusicOnly() {
        runCatching {
            val am = getSystemService(Context.AUDIO_SERVICE) as AudioManager
            am.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_UNMUTE, 0)
        }
    }

    private fun unmuteRecognizerChime() {
        if (!briefChimeMuted) return
        runCatching {
            val am = getSystemService(Context.AUDIO_SERVICE) as AudioManager
            for (s in intArrayOf(AudioManager.STREAM_NOTIFICATION, AudioManager.STREAM_SYSTEM, AudioManager.STREAM_MUSIC)) {
                am.adjustStreamVolume(s, AudioManager.ADJUST_UNMUTE, 0)
            }
        }
        briefChimeMuted = false
    }

    override fun onPause() {
        unmuteRecognizerChime()
        super.onPause()
    }

    override fun onDestroy() {
        unmuteRecognizerChime()
        runCatching {
            networkCallback?.let { cb ->
                val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
                cm.unregisterNetworkCallback(cb)
            }
        }
        networkCallback = null
        runCatching { speechRecognizer?.destroy() }
        speechRecognizer = null
        runCatching {
            androidTts?.stop()
            androidTts?.shutdown()
        }
        androidTts = null
        runCatching { liveActiveCall?.cancel() }
        runCatching { liveTtsCall?.cancel() }
        runCatching { minecraftBridge.dispose() }
        pendingGoogleOAuthDeferred?.cancel()
        runCatching { pendingGoogleLoopbackServer?.close() }
        pendingGoogleLoopbackServer = null
        super.onDestroy()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleGoogleOAuthRedirectIntent(intent)
    }

    private fun handleGoogleOAuthRedirectIntent(intent: Intent?) {
        val data = intent?.data ?: return
        if (data.scheme != "com.brief.desktop" || data.host != "oauth2callback") return
        val err = data.getQueryParameter("error")
        val code = data.getQueryParameter("code")
        val st = data.getQueryParameter("state")
        val def = pendingGoogleOAuthDeferred ?: return
        if (!err.isNullOrBlank()) {
            def.complete(JSONObject().put("ok", false).put("error", "Google sign-in was canceled ($err)."))
            return
        }
        if (st != pendingGoogleOAuthState || code.isNullOrBlank()) {
            def.complete(JSONObject().put("ok", false).put("error", "Invalid Google sign-in response state."))
            return
        }
        def.complete(JSONObject().put("ok", true).put("code", code))
    }

    override fun onResume() {
        super.onResume()
        refreshSetupDialogUi()
        emitJsEvent("models:updated", buildBundleObject())
        runCatching { emitJsEvent("briefchat:updated", briefChatBridge.getPublicStatus()) }
        pendingInstallApkFile?.let { apkFile ->
            if (apkFile.exists() && (Build.VERSION.SDK_INT < Build.VERSION_CODES.O || packageManager.canRequestPackageInstalls())) {
                pendingInstallApkFile = null
                launchApkPackageInstaller(apkFile)
            }
        }
    }

    private fun launchApkPackageInstaller(apkFile: File) {
        if (!apkFile.exists() || apkFile.length() < 100_000L) return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !packageManager.canRequestPackageInstalls()) {
            pendingInstallApkFile = apkFile
            android.widget.Toast.makeText(
                this,
                "Allow 'Install unknown apps' once — Brief will launch the update right away!",
                android.widget.Toast.LENGTH_LONG
            ).show()
            try {
                startActivity(
                    Intent(
                        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:$packageName")
                    )
                )
                return
            } catch (_: Exception) {}
        }
        try {
            val apkUri = FileProvider.getUriForFile(this, "$packageName.fileprovider", apkFile)
            val installIntent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(apkUri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            startActivity(installIntent)
        } catch (e: Exception) {
            android.widget.Toast.makeText(
                this,
                "Opening browser download fallback: ${e.message}",
                android.widget.Toast.LENGTH_LONG
            ).show()
        }
    }

    private fun emitJsEvent(channel: String, payload: JSONObject) {
        runOnUiThread {
            val script = "window.__briefAndroidEvent && window.__briefAndroidEvent(${JSONObject.quote(channel)}, $payload);"
            webView.evaluateJavascript(script, null)
        }
    }

    private fun resolveJsCall(callId: String, result: JSONObject?, error: String? = null) {
        runOnUiThread {
            val resPart = result?.toString() ?: "null"
            val errPart = if (error != null) JSONObject.quote(error) else "null"
            val script = "window.__briefAndroidResolve && window.__briefAndroidResolve(${JSONObject.quote(callId)}, $resPart, $errPart);"
            webView.evaluateJavascript(script, null)
        }
    }

    private fun maskKey(k: String?): String {
        val s = k?.trim().orEmpty()
        if (s.isEmpty()) return ""
        if (s.length <= 10) return "••••"
        return s.take(5) + "••••••••" + s.takeLast(4)
    }

    private fun buildSlotsJson(): JSONObject {
        val slots = JSONObject()
        for (p in ProviderId.entries) {
            val raw = vault.getKey(p)
            slots.put(
                p.wireId,
                JSONObject().apply {
                    put("has", !raw.isNullOrBlank())
                    put("masked", maskKey(raw))
                }
            )
        }
        return slots
    }

    private fun buildModelsForProvider(p: ProviderId): JSONArray {
        val arr = JSONArray()
        for (m in ProviderModels.presetsFor(p)) {
            arr.put(
                JSONObject().apply {
                    put("id", m.id)
                    put("name", "models/${m.id}")
                    put("displayName", m.label)
                    put("description", m.hint)
                    put("thinking", m.supportsThinking)
                    put("methods", JSONArray().put("generateContent"))
                }
            )
        }
        return arr
    }

    private fun buildPresetsForProvider(p: ProviderId): JSONArray {
        val arr = JSONArray()
        for (m in ProviderModels.presetsFor(p)) {
            arr.put(
                JSONObject().apply {
                    put("key", m.id)
                    put("id", m.id)
                    put("label", m.label)
                    put("hint", m.hint)
                }
            )
        }
        return arr
    }

    private fun buildSettingsObject(): JSONObject {
        val raw = uiPrefs.getString("settings_json", null)
        val obj = runCatching { if (raw != null) JSONObject(raw) else JSONObject() }.getOrElse { JSONObject() }
        val activeProv = vault.getActiveProvider()
        obj.put("provider", activeProv.wireId)
        obj.put("activeModel", vault.getActiveModel(activeProv))
        obj.put("thinkingLevel", vault.getThinkingLevel().wire)
        val isLargeTablet = OemCompatibilityHelper.isTablet(this) && resources.configuration.smallestScreenWidthDp >= 720
        if (!obj.has("permissionMode")) obj.put("permissionMode", "full")
        if (!obj.has("touchTypingMode")) obj.put("touchTypingMode", "keyboard")
        if (!obj.has("sidebarCollapsed")) obj.put("sidebarCollapsed", !isLargeTablet)
        return obj
    }

    private fun buildDiagnosticsObject(): JSONObject {
        val accOk = BriefAccessibilityService.isEnabled(this)
        val permsOk = OemCompatibilityHelper.hasCoreAppPermissions(this)
        val (w, h) = DisplayUtils.getRealScreenSize(this)
        val checks = JSONArray().apply {
            put(
                JSONObject().apply {
                    put("id", "android-app-permissions")
                    put("name", "1. App & Background Permissions (Notifications + Keep-Alive)")
                    put("status", if (permsOk) "granted" else "required")
                    put("ok", permsOk)
                    put("detail", if (permsOk) "Granted ✓ App & background execution permissions active." else "Tap 'Grant Permissions' to allow Notifications & Always-Run-In-Background.")
                }
            )
            put(
                JSONObject().apply {
                    put("id", "android-accessibility")
                    put("name", "2. Brief Assistant Screen Control (Un-Gray + Touch + Cursors)")
                    put("status", if (accOk) "granted" else "required")
                    put("ok", accOk)
                    put("detail", if (accOk) "Enabled (${w}x${h}) — Floating provider cursors, touch & vision ready with zero root." else "Tap the green 'Enable Android Control Permissions' button to un-gray and activate Brief Assistant.")
                }
            )
        }
        val guides = JSONArray().apply {
            put(
                JSONObject().apply {
                    put("title", OemCompatibilityHelper.detectedBrandLabel(this@MainActivity))
                    put("steps", JSONArray().put(OemCompatibilityHelper.getZeroRootSetupGuide(this@MainActivity)))
                }
            )
        }
        return JSONObject().apply {
            put("platform", "android")
            put("accessibilityEnabled", accOk)
            put("permissionsGranted", permsOk)
            put("osLabel", OemCompatibilityHelper.detectedBrandLabel(this@MainActivity))
            put("backendName", "Android Safe Mode · Trusted Accessibility Overlay")
            put("dpiMode", "${w}x${h}")
            put("checks", checks)
            put("limitations", JSONArray().put("Zero root & zero background recording permissions. Banking/DRM screens with FLAG_SECURE are protected by Android OS."))
            put("guides", guides)
        }
    }

    private fun buildBundleObject(validationObj: JSONObject? = null): JSONObject {
        val prov = vault.getActiveProvider()
        val rawKey = vault.getKey(prov)
        val (w, h) = DisplayUtils.getRealScreenSize(this)
        val settingsObj = buildSettingsObject()
        if (validationObj != null) {
            settingsObj.put("lastValidation", validationObj)
        }
        val chatsRaw = uiPrefs.getString("chats_json", null)
        val chatsObj = runCatching {
            if (chatsRaw != null) JSONObject(chatsRaw) else JSONObject().put("chats", JSONArray()).put("projects", JSONArray())
        }.getOrElse { JSONObject().put("chats", JSONArray()).put("projects", JSONArray()) }

        val pkgInfo = runCatching { packageManager.getPackageInfo(packageName, 0) }.getOrNull()
        val actualVersionName = pkgInfo?.versionName ?: "2.7.0"
        val actualBuildCode = if (pkgInfo != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            pkgInfo.longVersionCode.toInt()
        } else {
            @Suppress("DEPRECATION")
            pkgInfo?.versionCode ?: 292
        }
        val isTablet = OemCompatibilityHelper.isTablet(this)
        return JSONObject().apply {
            put("version", actualVersionName)
            put("buildNumber", actualBuildCode)
            put("firstRunRequested", false)
            put(
                "os",
                JSONObject().apply {
                    put("platform", "android")
                    put("release", Build.VERSION.RELEASE ?: "15")
                    put("type", OemCompatibilityHelper.detectedBrandLabel(this@MainActivity))
                    put("arch", Build.SUPPORTED_ABIS.firstOrNull() ?: "arm64")
                    put("isTablet", isTablet)
                    put("backendName", if (isTablet) "Android Tablet · Safe Accessibility Overlay" else "Android Phone · Safe Accessibility Overlay")
                }
            )
            put(
                "displays",
                JSONArray().put(
                    JSONObject().apply {
                        put("index", 0)
                        put("id", 0)
                        put("label", if (isTablet) "Tablet Screen (${w}x${h})" else "Phone Screen (${w}x${h})")
                        put("primary", true)
                        put("scaleFactor", resources.displayMetrics.density.toDouble())
                    }
                )
            )
            put("diagnostics", buildDiagnosticsObject())
            val slots = buildSlotsJson()
            put(
                "key",
                JSONObject().apply {
                    put("has", !rawKey.isNullOrBlank())
                    put("masked", maskKey(rawKey))
                    put("backend", "Android Hardware Keystore (AES-256-GCM)")
                    put("available", true)
                    put("slots", slots)
                }
            )
            put("slots", slots)
            put("provider", prov.wireId)
            put("settings", settingsObj)
            put("chatsData", chatsObj)
            put("models", buildModelsForProvider(prov))
            put("presets", buildPresetsForProvider(prov))
            if (validationObj != null) put("validation", validationObj)
        }
    }

    inner class BriefJsBridge {
        @JavascriptInterface
        fun getBootstrapJson(): String = buildBundleObject().toString()

        @JavascriptInterface
        fun getKeyStatusJson(): String = buildBundleObject().optJSONObject("key")?.toString() ?: "{}"

        @JavascriptInterface
        fun getKeySlotsJson(): String = buildSlotsJson().toString()

        @JavascriptInterface
        fun getDiagnosticsJson(): String = buildDiagnosticsObject().toString()

        @JavascriptInterface
        fun saveElevenLabsVoiceKeyJson(rawKey: String): String {
            val trimmed = rawKey.trim()
            if (trimmed.isNotEmpty()) {
                vault.saveAux("elevenlabs", trimmed)
                return JSONObject().put("ok", true).put("has", true).toString()
            }
            vault.clearAux("elevenlabs")
            return JSONObject().put("ok", true).put("has", false).toString()
        }

        @JavascriptInterface
        fun exportVaultKeysForAccountJson(): String {
            val keys = JSONObject()
            for (p in ProviderId.entries) {
                val k = vault.getKey(p)
                if (!k.isNullOrBlank()) keys.put(p.wireId, k)
            }
            val el = vault.getAux("elevenlabs")
            if (!el.isNullOrBlank()) keys.put("elevenlabs", el)
            return JSONObject()
                .put("primaryProvider", vault.getActiveProvider().wireId)
                .put("keys", keys)
                .toString()
        }

        @JavascriptInterface
        fun importVaultKeysForAccountJson(payloadJson: String): String {
            val obj = runCatching { JSONObject(payloadJson) }.getOrElse { JSONObject() }
            val keys = obj.optJSONObject("keys") ?: JSONObject()
            for (p in ProviderId.entries) vault.clearKey(p)
            vault.clearAux("elevenlabs")
            val el = keys.optString("elevenlabs").trim()
            if (el.isNotEmpty()) vault.saveAux("elevenlabs", el)
            val prim = ProviderId.fromWire(obj.optString("primaryProvider", "gemini"))
            for (p in ProviderId.entries) {
                val k = keys.optString(p.wireId).trim()
                if (k.isNotEmpty() && p != prim) vault.saveKey(p, k)
            }
            val pk = keys.optString(prim.wireId).trim()
            if (pk.isNotEmpty()) vault.saveKey(prim, pk)
            return buildBundleObject().toString()
        }

        @JavascriptInterface
        fun switchKeySlotJson(providerWire: String): String {
            val p = ProviderId.fromWire(providerWire)
            vault.setActiveProvider(p)
            return buildBundleObject().toString()
        }

        @JavascriptInterface
        fun puterStatusJson(): String {
            val t = vault.getAux("puter").orEmpty().trim()
            val masked = if (t.length > 10) t.take(4) + "••••••" + t.takeLast(4) else if (t.isNotEmpty()) "••••••" else ""
            return JSONObject().put("connected", t.isNotEmpty()).put("masked", masked).toString()
        }

        @JavascriptInterface
        fun getPuterToken(): String = vault.getAux("puter").orEmpty().trim()

        @JavascriptInterface
        fun savePuterTokenJson(token: String): String {
            val clean = token.trim()
            if (clean.length < 16) return JSONObject().put("ok", false).put("error", "Invalid Puter token").toString()
            vault.saveAux("puter", clean)
            val masked = clean.take(4) + "••••••" + clean.takeLast(4)
            return JSONObject().put("ok", true).put("connected", true).put("masked", masked).toString()
        }

        @JavascriptInterface
        fun clearPuterTokenJson(): String {
            vault.clearAux("puter")
            return JSONObject().put("ok", true).put("connected", false).put("masked", "").toString()
        }

        @JavascriptInterface
        fun removeKeyJson(providerWire: String): String {
            val p = if (providerWire.isNotBlank()) ProviderId.fromWire(providerWire) else vault.getActiveProvider()
            vault.clearKey(p)
            return buildBundleObject().toString()
        }

        @JavascriptInterface
        fun updateSettingsJson(patchJson: String): String {
            val current = buildSettingsObject()
            val patch = runCatching { JSONObject(patchJson) }.getOrElse { JSONObject() }
            val keys = patch.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                current.put(k, patch.get(k))
            }
            if (patch.has("provider")) {
                vault.setActiveProvider(ProviderId.fromWire(patch.optString("provider")))
            }
            if (patch.has("activeModel")) {
                val m = patch.optString("activeModel")
                if (m.isNotBlank()) vault.setActiveModel(vault.getActiveProvider(), m)
            }
            if (patch.has("thinkingLevel")) {
                val tl = ThinkingLevel.entries.firstOrNull { it.wire == patch.optString("thinkingLevel") }
                if (tl != null) vault.setThinkingLevel(tl)
            }
            uiPrefs.edit().putString("settings_json", current.toString()).apply()
            return current.toString()
        }

        @JavascriptInterface
        fun saveChatsJson(chatsJson: String) {
            uiPrefs.edit().putString("chats_json", chatsJson).apply()
        }

        @JavascriptInterface
        fun openExternalUrl(url: String) {
            runOnUiThread {
                try {
                    val clean = if (url.startsWith("http://") || url.startsWith("https://")) url else "https://$url"
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(clean)))
                } catch (_: Exception) {}
            }
        }

        @JavascriptInterface
        fun openPhoneSetupDialog() {
            runOnUiThread { showNativePhoneSetupDialog() }
        }

        private fun compareSemver(aRaw: String, bRaw: String): Int {
            fun parse(s: String): Triple<IntArray, Boolean, String> {
                val clean = s.trim().removePrefix("v").removePrefix("V")
                val parts = clean.split("-", limit = 2)
                val nums = parts[0].split(".").map { it.toIntOrNull() ?: 0 }
                val arr = intArrayOf(nums.getOrElse(0) { 0 }, nums.getOrElse(1) { 0 }, nums.getOrElse(2) { 0 })
                val pre = if (parts.size > 1) parts[1].lowercase() else ""
                return Triple(arr, pre.isNotEmpty(), pre)
            }
            val (aN, aPre, aTag) = parse(aRaw)
            val (bN, bPre, bTag) = parse(bRaw)
            for (i in 0..2) {
                if (aN[i] != bN[i]) return aN[i].compareTo(bN[i])
            }
            if (!aPre && bPre) return 1
            if (aPre && !bPre) return -1
            return aTag.compareTo(bTag)
        }

        @JavascriptInterface
        fun checkRemoteUpdateAsync(callId: String, argJson: String) {
            lifecycleScope.launch {
                val resObj = withContext(Dispatchers.IO) {
                    var feed: JSONObject? = null
                    val ts = System.currentTimeMillis()
                    val feedUrls = listOf(
                        "https://raw.githubusercontent.com/albrhe1466-dotcom/Brief/main/news.json?t=$ts",
                        "https://albrhe1466-dotcom.github.io/Brief/news.json?t=$ts"
                    )
                    for (u in feedUrls) {
                        try {
                            val req = Request.Builder()
                                .url(u)
                                .header("Cache-Control", "no-cache, no-store")
                                .header("Pragma", "no-cache")
                                .build()
                            updateHttp.newCall(req).execute().use { resp ->
                                if (resp.isSuccessful) {
                                    val body = resp.body?.string().orEmpty()
                                    val parsed = JSONObject(body)
                                    if (parsed.optString("version").isNotBlank()) {
                                        feed = parsed
                                    }
                                }
                            }
                            if (feed != null) break
                        } catch (_: Exception) {}
                    }

                    try {
                        val ghReq = Request.Builder()
                            .url("https://api.github.com/repos/albrhe1466-dotcom/Brief/releases/tags/v2.7.0")
                            .header("Accept", "application/vnd.github+json")
                            .header("Cache-Control", "no-cache")
                            .build()
                        updateHttp.newCall(ghReq).execute().use { resp ->
                            if (resp.isSuccessful) {
                                val gh = JSONObject(resp.body?.string().orEmpty())
                                val ghVer = gh.optString("tag_name").removePrefix("v").removePrefix("V")
                                val assets = gh.optJSONArray("assets") ?: JSONArray()
                                var apkHit = ""
                                var winHit = ""
                                var debHit = ""
                                for (i in 0 until assets.length()) {
                                    val a = assets.optJSONObject(i) ?: continue
                                    val name = a.optString("name")
                                    val dl = a.optString("browser_download_url")
                                    if (name.startsWith("Brief-Android-v", ignoreCase = true) && name.endsWith(".apk", ignoreCase = true)) {
                                        apkHit = dl
                                    } else if (apkHit.isEmpty() && name.equals("Brief-Android.apk", ignoreCase = true)) {
                                        apkHit = dl
                                    } else if (name.equals("Brief-Setup.exe", ignoreCase = true)) {
                                        winHit = dl
                                    } else if (name.equals("Brief-Linux-x64.deb", ignoreCase = true)) {
                                        debHit = dl
                                    }
                                }
                                val merged = feed ?: JSONObject()
                                val feedVer = merged.optString("version")
                                val ghIsSameOrNewer = ghVer.isNotBlank() && (feedVer.isBlank() || compareSemver(ghVer, feedVer) >= 0)
                                if (feedVer.isBlank() && ghVer.isNotBlank()) {
                                    merged.put("version", ghVer)
                                } else if (ghVer.isNotBlank() && compareSemver(ghVer, feedVer) > 0) {
                                    merged.put("version", ghVer)
                                }
                                // Only replace asset download links when GitHub release matches or is newer than news.json
                                if (ghIsSameOrNewer) {
                                    if (apkHit.isNotBlank()) merged.put("apkUrl", apkHit)
                                    if (winHit.isNotBlank()) merged.put("winUrl", winHit)
                                    if (debHit.isNotBlank()) merged.put("linuxDebUrl", debHit)
                                }
                                if (!merged.has("mandatoryAndroid")) merged.put("mandatoryAndroid", true)
                                feed = merged
                            }
                        }
                    } catch (_: Exception) {}

                    feed ?: JSONObject().put("ok", false)
                }
                resolveJsCall(callId, resObj)
            }
        }

        @JavascriptInterface
        fun startAndroidApkUpdateJson(apkUrl: String, versionTag: String): String {
            val safeVer = versionTag.replace(Regex("[^a-zA-Z0-9._-]"), "").removePrefix("v").ifEmpty { "2.2.0-beta" }
            val cleanUrl = apkUrl.trim().ifEmpty {
                "https://github.com/albrhe1466-dotcom/Brief/releases/download/v$safeVer/Brief-Android-v$safeVer.apk"
            }
            runOnUiThread {
                android.widget.Toast.makeText(
                    this@MainActivity,
                    "Downloading Brief v$safeVer… The Android Update prompt will open automatically!",
                    android.widget.Toast.LENGTH_LONG
                ).show()
            }
            lifecycleScope.launch(Dispatchers.IO) {
                try {
                    val updatesDir = File(externalCacheDir ?: cacheDir, "updates").apply { mkdirs() }
                    updatesDir.listFiles()?.forEach { old ->
                        if (old.isFile && old.name.endsWith(".apk", ignoreCase = true)) {
                            runCatching { old.delete() }
                        }
                    }
                    val targetApk = File(updatesDir, "Brief-Android-v$safeVer.apk")
                    val candidateUrls = listOf(
                        cleanUrl,
                        "https://github.com/albrhe1466-dotcom/Brief/releases/download/v$safeVer/Brief-Android.apk"
                    ).distinct()
                    var downloaded = false
                    var lastErr: Exception? = null
                    for (dlUrl in candidateUrls) {
                        try {
                            val req = Request.Builder()
                                .url(dlUrl)
                                .header("Cache-Control", "no-cache")
                                .build()
                            updateHttp.newCall(req).execute().use { resp ->
                                if (!resp.isSuccessful) throw IllegalStateException("HTTP ${resp.code}")
                                val body = resp.body ?: throw IllegalStateException("Empty APK response")
                                val total = body.contentLength()
                                var written = 0L
                                var lastPct = -1
                                body.byteStream().use { input ->
                                    FileOutputStream(targetApk).use { output ->
                                        val buf = ByteArray(32 * 1024)
                                        while (true) {
                                            val n = input.read(buf)
                                            if (n <= 0) break
                                            output.write(buf, 0, n)
                                            written += n
                                            if (total > 0) {
                                                val pct = ((written * 100L) / total).toInt().coerceIn(0, 100)
                                                if (pct >= lastPct + 10 || pct == 100) {
                                                    lastPct = pct
                                                    emitJsEvent(
                                                        "update:progress",
                                                        JSONObject().put("percent", pct).put("version", safeVer)
                                                    )
                                                }
                                            }
                                        }
                                        output.flush()
                                    }
                                }
                            }
                            if (targetApk.exists() && targetApk.length() >= 500_000L) {
                                downloaded = true
                                break
                            }
                        } catch (ex: Exception) {
                            lastErr = ex
                        }
                    }
                    if (!downloaded) {
                        throw lastErr ?: IllegalStateException("Incomplete APK download")
                    }
                    emitJsEvent("update:progress", JSONObject().put("percent", 100).put("done", true).put("version", safeVer))
                    runOnUiThread {
                        launchApkPackageInstaller(targetApk)
                    }
                } catch (e: Exception) {
                    runOnUiThread {
                        try {
                            startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(cleanUrl)))
                        } catch (_: Exception) {}
                    }
                }
            }
            return JSONObject().put("ok", true).put("mode", "direct_installer").put("url", cleanUrl).toString()
        }

        @JavascriptInterface
        fun captureScreenAttachmentJson(): String {
            return JSONObject().put("canceled", true).toString()
        }

        @JavascriptInterface
        fun stopAgent() {
            agent.stop()
            emitJsEvent("agent:status", JSONObject().put("running", false).put("state", "idle").put("stepText", "Stopped"))
        }

        @JavascriptInterface
        fun validateKeyAsync(callId: String, argJson: String) {
            val args = runCatching { JSONObject(argJson) }.getOrElse { JSONObject() }
            val rawInputKey = args.optString("key").trim()
            val shouldSave = args.optBoolean("save", true)
            val detected = if (rawInputKey.isNotEmpty()) ProviderId.detectFromKey(rawInputKey) else vault.getActiveProvider()
            val keyToTest = if (rawInputKey.isNotEmpty()) rawInputKey else vault.getKey(detected).orEmpty()

            lifecycleScope.launch {
                if (keyToTest.isEmpty()) {
                    val v = JSONObject().apply {
                        put("status", "nokey")
                        put("icon", "❌")
                        put("title", "No API Key")
                        put("message", "Paste your API key first.")
                        put("steps", JSONArray())
                    }
                    resolveJsCall(callId, buildBundleObject(v))
                    return@launch
                }
                val (ok, msg) = withContext(Dispatchers.IO) { aiClient.validateAndSetup(detected, keyToTest) }
                if (ok && shouldSave) {
                    vault.saveKey(detected, keyToTest)
                }
                val v = JSONObject().apply {
                    put("status", if (ok) "valid" else "invalid")
                    put("icon", if (ok) "✅" else "❌")
                    put("title", if (ok) "${detected.displayName} Key Verified · Real & Ready" else "${detected.displayName} Key Rejected")
                    put("message", msg)
                    put(
                        "steps",
                        JSONArray().put(
                            JSONObject().put("step", "verify-${detected.wireId}").put("ok", ok).put("detail", msg)
                        )
                    )
                }
                resolveJsCall(callId, buildBundleObject(v))
            }
        }

        @JavascriptInterface
        fun transcribeVoiceAsync(callId: String, payloadJson: String) {
            val payload = runCatching { JSONObject(payloadJson) }.getOrElse { JSONObject() }
            val wavB64 = payload.optString("wavBase64")
            lifecycleScope.launch {
                val (ok, resTxt) = withContext(Dispatchers.IO) {
                    aiClient.transcribeAudioWav(wavB64, vault)
                }
                resolveJsCall(
                    callId,
                    JSONObject().apply {
                        put("ok", ok)
                        if (ok) put("text", resTxt) else put("error", resTxt)
                    }
                )
            }
        }

        @JavascriptInterface
        fun startNativeVoiceMemoJson(languageTag: String): String {
            val hasAudio = ContextCompat.checkSelfPermission(
                this@MainActivity,
                android.Manifest.permission.RECORD_AUDIO
            ) == PackageManager.PERMISSION_GRANTED
            if (!hasAudio) {
                runOnUiThread {
                    androidx.core.app.ActivityCompat.requestPermissions(
                        this@MainActivity,
                        arrayOf(android.Manifest.permission.RECORD_AUDIO),
                        1002
                    )
                }
                return JSONObject().put("ok", false).put("needsPermission", true).toString()
            }
            if (!SpeechRecognizer.isRecognitionAvailable(this@MainActivity)) {
                return JSONObject().put("ok", false).put("unavailable", true).toString()
            }
            runOnUiThread {
                try {
                    voiceMemoKeepListening = true
                    var transientRetryCount = 0

                    fun buildSpeechIntent(): Intent {
                        return Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                            putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, packageName)
                            val rawTag = languageTag.trim()
                            val isAuto = rawTag.isEmpty() || rawTag.equals("auto", ignoreCase = true)
                            if (isAuto) {
                                // Auto-detect ANY spoken language (Arabic, English, Turkish, Spanish, Portuguese, French, etc.)
                                putExtra("android.speech.extra.ENABLE_LANGUAGE_DETECTION", true)
                                putExtra("android.speech.extra.ENABLE_LANGUAGE_SWITCH", "high_precision")
                                putStringArrayListExtra(
                                    "android.speech.extra.LANGUAGE_DETECTION_ALLOWED_LANGUAGES",
                                    arrayListOf("en-US", "ar-SA", "tr-TR", "es-ES", "pt-BR", "fr-FR", "de-DE", "hi-IN", "ur-PK", "zh-CN", "ja-JP", "ko-KR")
                                )
                            } else {
                                val speechLanguage = rawTag.takeIf { it.matches(Regex("[A-Za-z]{2,3}([-_][A-Za-z0-9]{2,8})*")) } ?: "en-US"
                                putExtra(RecognizerIntent.EXTRA_LANGUAGE, speechLanguage.replace('_', '-'))
                                putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, speechLanguage.replace('_', '-'))
                            }
                            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 3)
                            putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS, 700L)
                            putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 1900L)
                            putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 1300L)
                        }
                    }

                    // Reuse the active SpeechRecognizer across normal pauses and turns to avoid
                    // Samsung/Honor ERROR_RECOGNIZER_BUSY thrashing, recreating only when needed.
                    fun startRecognizerCycle(forceRecreate: Boolean = false) {
                        if (!voiceMemoKeepListening) return
                        val cycle = ++voiceMemoCycle
                        try {
                            if (forceRecreate || speechRecognizer == null) {
                                runCatching { speechRecognizer?.destroy() }
                                speechRecognizer = SpeechRecognizer.createSpeechRecognizer(this@MainActivity)
                            }
                            val rec = speechRecognizer!!
                            rec.setRecognitionListener(object : RecognitionListener {
                                override fun onReadyForSpeech(params: Bundle?) {
                                    if (cycle != voiceMemoCycle || !voiceMemoKeepListening) return
                                    webView.postDelayed({ if (voiceMemoKeepListening) unmuteMusicOnly() }, 380L)
                                    emitJsEvent("voice:state", JSONObject().put("state", "listening"))
                                }
                                override fun onBeginningOfSpeech() {}
                                override fun onRmsChanged(rmsdB: Float) {
                                    if (cycle != voiceMemoCycle || !voiceMemoKeepListening) return
                                    val norm = ((rmsdB + 2f) / 12f).coerceIn(0.04f, 1.0f)
                                    emitJsEvent("voice:rms", JSONObject().put("level", norm.toDouble()))
                                }
                                override fun onBufferReceived(buffer: ByteArray?) {}
                                override fun onEndOfSpeech() {}
                                override fun onError(error: Int) {
                                    if (cycle != voiceMemoCycle) return
                                    if (!voiceMemoKeepListening) {
                                        unmuteRecognizerChime()
                                        emitJsEvent("voice:result", JSONObject().put("ok", false).put("errorCode", error).put("stopped", true))
                                        return
                                    }

                                    val naturalPause = error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT ||
                                        error == SpeechRecognizer.ERROR_NO_MATCH
                                    val busyOrClient = error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY ||
                                        error == SpeechRecognizer.ERROR_CLIENT
                                    val transientFailure = error == SpeechRecognizer.ERROR_AUDIO ||
                                        error == SpeechRecognizer.ERROR_NETWORK ||
                                        error == SpeechRecognizer.ERROR_NETWORK_TIMEOUT ||
                                        error == SpeechRecognizer.ERROR_SERVER ||
                                        busyOrClient
                                    if (naturalPause || (liveModeActive && busyOrClient) || (transientFailure && transientRetryCount < 4)) {
                                        if (transientFailure) transientRetryCount += 1 else transientRetryCount = 0
                                        val delayMs = when {
                                            busyOrClient -> 280L
                                            naturalPause -> if (liveModeActive) 90L else 45L
                                            else -> 220L * transientRetryCount
                                        }
                                        emitJsEvent("voice:state", JSONObject()
                                            .put("state", if (naturalPause) "listening" else "reconnecting")
                                            .put("retry", transientRetryCount))
                                        webView.postDelayed({ startRecognizerCycle(forceRecreate = busyOrClient) }, delayMs)
                                        return
                                    }

                                    voiceMemoKeepListening = false
                                    unmuteRecognizerChime()
                                    emitJsEvent("voice:result", JSONObject().put("ok", false).put("errorCode", error))
                                }
                                override fun onPartialResults(partialResults: Bundle?) {
                                    if (cycle != voiceMemoCycle || !voiceMemoKeepListening) return
                                    val list = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                                    val txt = list?.firstOrNull().orEmpty().trim()
                                    if (txt.isNotEmpty()) {
                                        emitJsEvent("voice:partial", JSONObject().put("text", txt).put("isFinal", false))
                                    }
                                }
                                override fun onResults(results: Bundle?) {
                                    if (cycle != voiceMemoCycle) return
                                    val list = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                                    val txt = list?.firstOrNull().orEmpty().trim()
                                    if (voiceMemoKeepListening) {
                                        transientRetryCount = 0
                                        if (txt.isNotEmpty()) {
                                            emitJsEvent("voice:partial", JSONObject().put("text", txt).put("isFinal", true))
                                        }
                                        webView.postDelayed({ startRecognizerCycle(forceRecreate = false) }, 65L)
                                    } else {
                                        unmuteRecognizerChime()
                                        emitJsEvent("voice:result", JSONObject().put("ok", txt.isNotEmpty()).put("text", txt))
                                    }
                                }
                                override fun onEvent(eventType: Int, params: Bundle?) {}
                            })
                            muteRecognizerChime()
                            rec.startListening(buildSpeechIntent())
                        } catch (e: Exception) {
                            voiceMemoKeepListening = false
                            unmuteRecognizerChime()
                            emitJsEvent("voice:result", JSONObject().put("ok", false).put("error", e.message ?: "Recognizer error"))
                        }
                    }
                    startRecognizerCycle(forceRecreate = false)
                } catch (e: Exception) {
                    voiceMemoKeepListening = false
                    unmuteRecognizerChime()
                    emitJsEvent("voice:result", JSONObject().put("ok", false).put("error", e.message ?: "Recognizer error"))
                }
            }
            return JSONObject().put("ok", true).toString()
        }

        @JavascriptInterface
        fun stopNativeVoiceMemoJson(cancel: Boolean): String {
            voiceMemoKeepListening = false
            unmuteRecognizerChime()
            runOnUiThread {
                unmuteRecognizerChime()
                try {
                    if (cancel) {
                        voiceMemoCycle += 1
                        speechRecognizer?.cancel()
                        speechRecognizer?.destroy()
                        speechRecognizer = null
                    } else {
                        speechRecognizer?.stopListening()
                    }
                } catch (_: Exception) {}
            }
            return JSONObject().put("ok", true).toString()
        }

        @JavascriptInterface
        fun runChatAsync(callId: String, payloadJson: String) {
            val payload = runCatching { JSONObject(payloadJson) }.getOrElse { JSONObject() }
            val chatId = payload.optString("chatId")
            val msgs = payload.optJSONArray("messages") ?: JSONArray()
            val lastPrompt = if (msgs.length() > 0) msgs.optJSONObject(msgs.length() - 1)?.optString("text").orEmpty() else ""
            val prov = vault.getActiveProvider()
            val model = vault.getActiveModel(prov)
            val webSearches = JSONArray()

            emitJsEvent("agent:status", JSONObject().put("running", true).put("mode", "chat").put("stepText", "Thinking…"))
            lifecycleScope.launch {
                val reply = withContext(Dispatchers.IO) {
                    val linkUrls = Regex("""(?:^|[\s(\[{"'])((?:https?://|www\.)[^\s<>)"'`]+)""").findAll(lastPrompt).map {
                        val raw = it.groupValues[1].trimEnd('.', ',', ';', '!', '?')
                        if (raw.startsWith("http://") || raw.startsWith("https://")) raw else "https://$raw"
                    }.distinct().take(4).toList()
                    val linkNotes = StringBuilder()
                    if (linkUrls.isNotEmpty()) {
                        val readSources = JSONArray()
                        for (u in linkUrls) {
                            runCatching {
                                val req = Request.Builder().url(u).header("User-Agent", "Mozilla/5.0").build()
                                updateHttp.newCall(req).execute().use { resp ->
                                    if (resp.isSuccessful) {
                                        val clean = resp.body?.string().orEmpty().replace(Regex("<script[\\s\\S]*?</script>|<style[\\s\\S]*?</style>|<[^>]+>"), " ").replace(Regex("\\s+"), " ").trim().take(3500)
                                        if (clean.isNotEmpty()) {
                                            linkNotes.append("\n[Link Read ($u)]: $clean")
                                            readSources.put(JSONObject().put("title", u).put("url", u).put("domain", Uri.parse(u).host.orEmpty()).put("visited", true))
                                        }
                                    }
                                }
                            }
                        }
                        if (readSources.length() > 0) {
                            val wsDone = JSONObject().put("chatId", chatId).put("mode", "chat").put("phase", "done").put("query", linkUrls[0]).put("sources", readSources)
                            webSearches.put(wsDone)
                            emitJsEvent("agent:web-sources", wsDone)
                        }
                    }
                    val enrichedPrompt = if (linkNotes.isNotEmpty()) lastPrompt + "\n\n[USER SHARED LINKS READ BY BRIEF]:" + linkNotes.toString() else lastPrompt
                    agent.runUserMessage(
                        prompt = enrichedPrompt,
                        workMode = false,
                        priorMessages = msgs,
                        onStep = { stepTxt ->
                            emitJsEvent("agent:status", JSONObject().put("running", true).put("mode", "chat").put("stepText", stepTxt))
                        },
                        onWebSources = { wsObj ->
                            wsObj.put("chatId", chatId).put("mode", "chat")
                            if (wsObj.optString("phase") == "done") webSearches.put(wsObj)
                            emitJsEvent("agent:web-sources", wsObj)
                        }
                    )
                }
                emitJsEvent("agent:status", JSONObject().put("running", false).put("mode", "chat").put("stepText", "Ready"))
                resolveJsCall(
                    callId,
                    JSONObject().apply {
                        put("text", reply)
                        put("model", model)
                        put("webSearches", webSearches)
                    }
                )
            }
        }

        @JavascriptInterface
        fun exportDocumentPdfAsync(callId: String, payloadJson: String) {
            val payload = runCatching { JSONObject(payloadJson) }.getOrElse { JSONObject() }
            val title = payload.optString("title", "Brief Document").ifBlank { "Brief Document" }
            val htmlBody = payload.optString("htmlBody", "")
            val providerLabel = payload.optString("providerLabel", "Brief Docs")
            runOnUiThread {
                try {
                    val printWv = WebView(this@MainActivity)
                    val safeTitle = title.replace("&", "&amp;").replace("<", "&lt;")
                    val safeProv = providerLabel.replace("&", "&amp;").replace("<", "&lt;")
                    val printHtml = """<!DOCTYPE html><html><head><meta charset="utf-8"><title>$safeTitle</title><style>
                        body { font-family: sans-serif; color: #111827; padding: 24px; line-height: 1.6; }
                        .hd { border-bottom: 1.5px solid #e5e7eb; padding-bottom: 10px; margin-bottom: 16px; }
                        .t { font-size: 20pt; font-weight: 700; margin: 0 0 4px 0; }
                        .m { font-size: 9pt; color: #64748b; }
                        pre { background: #f8fafc; padding: 10px; border-radius: 6px; white-space: pre-wrap; }
                        table { width: 100%; border-collapse: collapse; margin: 10px 0; }
                        th, td { border: 1px solid #cbd5e1; padding: 6px; text-align: left; }
                    </style></head><body><div class="hd"><div class="t">$safeTitle</div><div class="m">$safeProv</div></div>$htmlBody</body></html>"""
                    printWv.webViewClient = object : WebViewClient() {
                        override fun onPageFinished(view: WebView?, url: String?) {
                            val pm = getSystemService(Context.PRINT_SERVICE) as? PrintManager
                            if (pm != null && view != null) {
                                val adapter = view.createPrintDocumentAdapter(title.take(40))
                                pm.print("Brief - ${title.take(36)}", adapter, PrintAttributes.Builder().build())
                                resolveJsCall(callId, JSONObject().put("ok", true).put("printed", true))
                            } else {
                                resolveJsCall(callId, JSONObject().put("ok", false).put("error", "Print service unavailable"))
                            }
                        }
                    }
                    printWv.loadDataWithBaseURL("https://appassets.androidplatform.net/assets/", printHtml, "text/html", "UTF-8", null)
                } catch (e: Exception) {
                    resolveJsCall(callId, JSONObject().put("ok", false).put("error", e.message ?: "PDF export failed"))
                }
            }
        }

        @JavascriptInterface
        fun runWorkAsync(callId: String, payloadJson: String) {
            val payload = runCatching { JSONObject(payloadJson) }.getOrElse { JSONObject() }
            val chatId = payload.optString("chatId")
            val workVisualMode = payload.optString("workVisualMode", "photos")
            val msgs = payload.optJSONArray("messages") ?: JSONArray()
            val task = payload.optString("task").ifEmpty {
                if (msgs.length() > 0) msgs.optJSONObject(msgs.length() - 1)?.optString("text").orEmpty() else ""
            }
            val prov = vault.getActiveProvider()
            val model = vault.getActiveModel(prov)
            val webSearches = JSONArray()

            if (!BriefAccessibilityService.isEnabled(this@MainActivity)) {
                runOnUiThread { showNativePhoneSetupDialog() }
            }

            val settingsNow = buildSettingsObject()
            val touchTypingMode = "keyboard"
            val rawSpeed = settingsNow.optLong("cursorSpeedMs", 580L)
            val profile = settingsNow.optString("cursorSpeedProfile", "balanced").lowercase()
            val effectiveSpeedMs = when {
                rawSpeed in 180L..1500L && rawSpeed != 220L -> rawSpeed
                profile == "slow" || profile == "deliberate" -> 820L
                profile == "fast" -> 340L
                else -> 580L
            }

            val collectedSteps = JSONArray()
            emitJsEvent("agent:status", JSONObject().put("running", true).put("mode", "work").put("stepText", "150f Live Vision — Starting…"))
            lifecycleScope.launch {
                val reply = withContext(Dispatchers.IO) {
                    agent.runUserMessage(
                        prompt = task,
                        workMode = true,
                        workVisualMode = workVisualMode,
                        cursorSpeedMs = effectiveSpeedMs,
                        touchTypingMode = touchTypingMode,
                        priorMessages = msgs,
                        onStep = { stepTxt ->
                            emitJsEvent("agent:status", JSONObject().put("running", true).put("mode", "work").put("stepText", stepTxt))
                        },
                        onStepItem = { item ->
                            collectedSteps.put(item)
                            emitJsEvent(
                                "agent:work-step",
                                JSONObject().put("chatId", chatId).put("item", item)
                            )
                        },
                        onPlan = { planObj ->
                            emitJsEvent(
                                "agent:work-plan",
                                JSONObject()
                                    .put("chatId", chatId)
                                    .put("plan", planObj.optString("plan"))
                                    .put("planSteps", planObj.optJSONArray("planSteps"))
                            )
                        },
                        onWebSources = { wsObj ->
                            wsObj.put("chatId", chatId).put("mode", "work")
                            if (wsObj.optString("phase") == "done") webSearches.put(wsObj)
                            emitJsEvent("agent:web-sources", wsObj)
                        }
                    )
                }
                emitJsEvent("agent:status", JSONObject().put("running", false).put("mode", "work").put("stepText", "Ready"))
                resolveJsCall(
                    callId,
                    JSONObject().apply {
                        put("text", reply)
                        put("model", model)
                        put("steps", collectedSteps)
                        put("webSearches", webSearches)
                    }
                )
            }
        }

        @JavascriptInterface
        fun captureLiveScreenFrameAsync(callId: String) {
            val service = BriefAccessibilityService.instance
            if (service == null || !BriefAccessibilityService.isEnabled(this@MainActivity)) {
                resolveJsCall(
                    callId,
                    JSONObject()
                        .put("ok", false)
                        .put("needsAccessibility", true)
                        .put("error", "Enable Brief Assistant Accessibility to share your screen cleanly.")
                )
                return
            }
            lifecycleScope.launch {
                val res = withContext(Dispatchers.IO) {
                    val frame = runCatching { service.captureLiveVisionFrame(settleMaxMs = 240L) }.getOrNull()
                    if (frame != null && frame.cleanUserBase64.isNotBlank()) {
                        JSONObject()
                            .put("ok", true)
                            .put("base64", frame.cleanUserBase64)
                            .put("mimeType", "image/jpeg")
                    } else {
                        JSONObject().put("ok", false).put("error", "Screen capture busy")
                    }
                }
                resolveJsCall(callId, res)
            }
        }

        @JavascriptInterface
        fun setLiveModeActive(active: Boolean) {
            liveModeActive = active
            if (!active) {
                runCatching { liveActiveCall?.cancel() }
                runCatching { liveTtsCall?.cancel() }
                runCatching { androidTts?.stop() }
                liveTtsDone?.complete(false)
            }
        }

        @JavascriptInterface
        fun abortLiveMode(): String {
            runCatching { liveActiveCall?.cancel() }
            liveActiveCall = null
            runCatching { liveTtsCall?.cancel() }
            liveTtsCall = null
            runCatching { androidTts?.stop() }
            liveTtsDone?.complete(false)
            return JSONObject().put("ok", true).toString()
        }

        @JavascriptInterface
        fun abortLiveTts(): String {
            liveTtsSeq++
            runCatching { liveTtsCall?.cancel() }
            liveTtsCall = null
            runCatching { androidTts?.stop() }
            liveTtsDone?.complete(false)
            return JSONObject().put("ok", true).toString()
        }

        @JavascriptInterface
        fun getGoogleOAuthStatusJson(): String {
            val cidRes = runCatching { getString(R.string.brief_google_oauth_client_id) }.getOrNull().orEmpty().trim()
            val csecRes = runCatching { getString(R.string.brief_google_oauth_client_secret) }.getOrNull().orEmpty().trim()
            val cid = cidRes.ifBlank { (uiPrefs.getString("google_oauth_client_id", "") ?: "").trim() }
            val csec = csecRes.ifBlank { (uiPrefs.getString("google_oauth_client_secret", "") ?: "").trim() }
            val masked = if (cid.length > 14) "${cid.take(8)}...${cid.takeLast(8)}" else cid
            return JSONObject()
                .put("configured", cid.isNotBlank())
                .put("clientIdMasked", masked)
                .put("hasSecret", csec.isNotBlank())
                .put("redirectUri", "http://127.0.0.1/oauth2/callback")
                .toString()
        }

        @JavascriptInterface
        fun configureGoogleOAuthJson(payloadJson: String): String {
            val p = runCatching { JSONObject(payloadJson) }.getOrElse { JSONObject() }
            val cid = p.optString("clientId").trim()
            val csec = p.optString("clientSecret").trim()
            if (cid.isBlank() || !Regex("^\\d+-[a-zA-Z0-9_-]+\\.apps\\.googleusercontent\\.com$", RegexOption.IGNORE_CASE).matches(cid)) {
                return JSONObject().put("ok", false).put("error", "Enter a valid Google OAuth Client ID (format: 123456789-xxxx.apps.googleusercontent.com)").toString()
            }
            uiPrefs.edit()
                .putString("google_oauth_client_id", cid)
                .putString("google_oauth_client_secret", csec)
                .apply()
            return JSONObject().put("ok", true).toString()
        }

        @JavascriptInterface
        fun clearGoogleOAuthJson(): String {
            uiPrefs.edit()
                .remove("google_oauth_client_id")
                .remove("google_oauth_client_secret")
                .apply()
            return JSONObject().put("ok", true).toString()
        }

        @JavascriptInterface
        fun getAuthMailerStatusJson(): String {
            val resendKey = vault.getAux("brief_mailer_resend").orEmpty().trim()
            val smtpUser = vault.getAux("brief_mailer_smtp_user").orEmpty().trim()
            val smtpPass = vault.getAux("brief_mailer_smtp_pass").orEmpty().trim()
            val smtpHost = vault.getAux("brief_mailer_smtp_host").orEmpty().trim()
            val smtpPort = vault.getAux("brief_mailer_smtp_port")?.toIntOrNull() ?: 465
            val fromEmail = vault.getAux("brief_mailer_from").orEmpty().trim()
            val hasResend = resendKey.startsWith("re_") && resendKey.length >= 16
            val hasSmtp = smtpUser.contains("@") && smtpPass.isNotBlank()
            return JSONObject()
                .put("configured", hasResend || hasSmtp)
                .put("mode", when {
                    hasResend -> "resend"
                    hasSmtp -> "smtp"
                    else -> "none"
                })
                .put("smtpUser", smtpUser)
                .put("smtpHost", smtpHost)
                .put("smtpPort", smtpPort)
                .put("fromEmail", fromEmail)
                .toString()
        }

        @JavascriptInterface
        fun configureAuthMailerJson(payloadJson: String): String {
            val p = runCatching { JSONObject(payloadJson) }.getOrElse { JSONObject() }
            val resendKey = p.optString("resendApiKey").trim()
            val smtpUser = p.optString("smtpUser").trim()
            val smtpPass = p.optString("smtpPass").replace(Regex("\\s+"), "").trim()
            val smtpHost = p.optString("smtpHost").trim()
            val smtpPort = p.optInt("smtpPort", 465)
            val fromEmail = p.optString("fromEmail").trim()
            if (resendKey.isBlank() && (smtpUser.isBlank() || smtpPass.isBlank())) {
                return JSONObject().put("ok", false).put("error", "Enter your Resend API key or Gmail / iCloud / Outlook email and App Password.").toString()
            }
            if (resendKey.isNotBlank()) {
                vault.saveAux("brief_mailer_resend", resendKey)
            }
            if (smtpUser.isNotBlank() && smtpPass.isNotBlank()) {
                vault.saveAux("brief_mailer_smtp_user", smtpUser)
                vault.saveAux("brief_mailer_smtp_pass", smtpPass)
                if (smtpHost.isNotBlank()) vault.saveAux("brief_mailer_smtp_host", smtpHost) else vault.clearAux("brief_mailer_smtp_host")
                vault.saveAux("brief_mailer_smtp_port", smtpPort.toString())
            }
            if (fromEmail.isNotBlank()) vault.saveAux("brief_mailer_from", fromEmail)
            return JSONObject().put("ok", true).toString()
        }

        @JavascriptInterface
        fun send2faEmailAsync(callId: String, payloadJson: String) {
            val p = runCatching { JSONObject(payloadJson) }.getOrElse { JSONObject() }
            val toEmail = p.optString("email").trim().lowercase()
            val userName = p.optString("userName").trim().ifBlank { toEmail.substringBefore("@") }
            val code = p.optString("code").trim()
            val purpose = p.optString("purpose", "signin").trim()
            if (!toEmail.contains("@") || code.length != 6) {
                resolveJsCall(callId, JSONObject().put("ok", false).put("error", "Valid email and 6-digit code are required."))
                return
            }
            val resendKey = vault.getAux("brief_mailer_resend").orEmpty().trim()
            val smtpUser = vault.getAux("brief_mailer_smtp_user").orEmpty().trim()
            val smtpPass = vault.getAux("brief_mailer_smtp_pass").orEmpty().trim()
            val customHost = vault.getAux("brief_mailer_smtp_host").orEmpty().trim()
            val customPort = vault.getAux("brief_mailer_smtp_port")?.toIntOrNull() ?: 0
            val fromEmail = vault.getAux("brief_mailer_from").orEmpty().trim()

            val hasResend = resendKey.startsWith("re_") && resendKey.length >= 16
            val hasSmtp = smtpUser.contains("@") && smtpPass.isNotBlank()
            if (!hasResend && !hasSmtp) {
                resolveJsCall(
                    callId,
                    JSONObject()
                        .put("ok", false)
                        .put("needsMailerSetup", true)
                        .put("error", "Configure Real Email Delivery below (Gmail App Password, Apple iCloud App Password, Outlook, or Resend) so your 6-digit 2FA code arrives directly in $toEmail.")
                )
                return
            }

            val subject = if (purpose == "reset") {
                "Brief Password Reset Code: $code"
            } else {
                "Brief 2FA Verification Code: $code"
            }
            val textBody = buildString {
                append("Hello $userName,\r\n\r\n")
                append("Your 6-digit Brief verification code is: $code\r\n\r\n")
                append("This code expires in 10 minutes. Enter it inside Brief to verify $toEmail.\r\n")
            }

            CoroutineScope(Dispatchers.IO).launch {
                val resObj = runCatching {
                    if (hasResend) {
                        val htmlBody = "<div style=\"font-family:-apple-system,Segoe UI,sans-serif;padding:20px;background:#0b1020;color:#f8fafc;border-radius:14px;\"><h2 style=\"margin:0 0 8px;color:#ffffff;\">Brief Verification Code</h2><p style=\"color:#cbd5e1;\">Hi $userName, enter this 6-digit code in Brief:</p><div style=\"font-size:32px;font-weight:800;letter-spacing:7px;color:#60a5fa;margin:14px 0;\">$code</div><p style=\"color:#94a3b8;font-size:12px;\">Expires in 10 minutes.</p></div>"
                        val bodyJson = JSONObject()
                            .put("from", fromEmail.ifBlank { "Brief Security <onboarding@resend.dev>" })
                            .put("to", JSONArray().put(toEmail))
                            .put("subject", subject)
                            .put("html", htmlBody)
                            .put("text", textBody)
                        val req = Request.Builder()
                            .url("https://api.resend.com/emails")
                            .header("Authorization", "Bearer $resendKey")
                            .post(bodyJson.toString().toRequestBody("application/json; charset=utf-8".toMediaType()))
                            .build()
                        fastHttp.newCall(req).execute().use { resp ->
                            val rStr = resp.body?.string().orEmpty()
                            if (resp.isSuccessful) {
                                val provider = if (toEmail.endsWith("@gmail.com")) "Gmail" else if (toEmail.endsWith("@icloud.com") || toEmail.endsWith("@me.com")) "Apple Mail" else "Email"
                                JSONObject().put("ok", true).put("deliveredVia", "resend").put("channelLabel", "$provider · Real Inbox")
                            } else {
                                val msg = runCatching { JSONObject(rStr).optString("message") }.getOrNull().orEmpty().ifBlank { "Resend rejected email (${resp.code})" }
                                JSONObject().put("ok", false).put("error", msg)
                            }
                        }
                    } else {
                        val domain = smtpUser.substringAfter("@").lowercase()
                        val (host, port) = when {
                            customHost.isNotBlank() -> customHost to (if (customPort > 0) customPort else 465)
                            domain == "gmail.com" || domain == "googlemail.com" -> "smtp.gmail.com" to (if (customPort > 0) customPort else 465)
                            domain == "icloud.com" || domain == "me.com" || domain == "mac.com" -> "smtp.mail.me.com" to (if (customPort > 0) customPort else 587)
                            domain == "outlook.com" || domain == "hotmail.com" || domain == "live.com" || domain == "msn.com" -> "smtp-mail.outlook.com" to (if (customPort > 0) customPort else 587)
                            domain == "yahoo.com" -> "smtp.mail.yahoo.com" to (if (customPort > 0) customPort else 465)
                            else -> "smtp.$domain" to (if (customPort > 0) customPort else 465)
                        }
                        sendSmtpEmailTls(
                            host = host,
                            port = port,
                            user = smtpUser,
                            pass = smtpPass,
                            fromAddr = fromEmail.ifBlank { smtpUser },
                            toEmail = toEmail,
                            subject = subject,
                            bodyText = textBody
                        )
                        val provider = if (toEmail.endsWith("@gmail.com")) "Gmail" else if (toEmail.endsWith("@icloud.com") || toEmail.endsWith("@me.com")) "Apple Mail" else "Email"
                        JSONObject().put("ok", true).put("deliveredVia", "smtp").put("channelLabel", "$provider · Real Inbox")
                    }
                }.getOrElse { err ->
                    JSONObject().put("ok", false).put("error", err.message ?: "Failed to send 2FA email to inbox.")
                }
                resolveJsCall(callId, resObj)
            }
        }

        @JavascriptInterface
        fun cancelGoogleOAuthJson(): String {
            pendingGoogleOAuthDeferred?.complete(JSONObject().put("ok", false).put("canceled", true).put("error", "Google sign-in canceled."))
            pendingGoogleOAuthDeferred = null
            runCatching { pendingGoogleLoopbackServer?.close() }
            pendingGoogleLoopbackServer = null
            return JSONObject().put("ok", true).toString()
        }

        @JavascriptInterface
        fun startGoogleOAuthAsync(callId: String, payloadJson: String) {
            val cidRes = runCatching { getString(R.string.brief_google_oauth_client_id) }.getOrNull().orEmpty().trim()
            val csecRes = runCatching { getString(R.string.brief_google_oauth_client_secret) }.getOrNull().orEmpty().trim()
            val cid = cidRes.ifBlank { (uiPrefs.getString("google_oauth_client_id", "") ?: "").trim() }
            val csec = csecRes.ifBlank { (uiPrefs.getString("google_oauth_client_secret", "") ?: "").trim() }
            val validCid = Regex("^\\d+-[a-zA-Z0-9_-]+\\.apps\\.googleusercontent\\.com$", RegexOption.IGNORE_CASE).matches(cid)
            if (!validCid) {
                resolveJsCall(
                    callId,
                    JSONObject()
                        .put("ok", false)
                        .put("error", "Google Sign-In is temporarily unavailable in this build. Please sign in with Regular Email or update Brief once OAuth secrets are enabled.")
                )
                return
            }

            runCatching { pendingGoogleLoopbackServer?.close() }
            pendingGoogleLoopbackServer = null
            pendingGoogleOAuthDeferred?.complete(JSONObject().put("ok", false).put("canceled", true).put("error", "Replaced by new Google sign-in attempt."))
            pendingGoogleOAuthDeferred = null

            val verifierBytes = ByteArray(32).also { SecureRandom().nextBytes(it) }
            val verifier = Base64.encodeToString(verifierBytes, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
            val challengeBytes = MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray(Charsets.US_ASCII))
            val challenge = Base64.encodeToString(challengeBytes, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
            val stateBytes = ByteArray(16).also { SecureRandom().nextBytes(it) }
            val stateToken = Base64.encodeToString(stateBytes, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)

            // Use Dispatchers.IO outside lifecycleScope so Android Custom Tab / Chrome foregrounding
            // never cancels or pauses the local loopback OAuth callback socket.
            CoroutineScope(Dispatchers.IO).launch {
                val out = run {
                    val server = runCatching { ServerSocket(0, 4, InetAddress.getByName("127.0.0.1")) }.getOrNull()
                        ?: return@run JSONObject().put("ok", false).put("error", "Could not open local OAuth callback listener.")
                    pendingGoogleLoopbackServer = server
                    runCatching { server.soTimeout = 180_000 }
                    val port = server.localPort
                    val redirectUri = "http://127.0.0.1:$port/oauth2/callback"
                    val authUrl = Uri.parse("https://accounts.google.com/o/oauth2/v2/auth").buildUpon()
                        .appendQueryParameter("client_id", cid)
                        .appendQueryParameter("redirect_uri", redirectUri)
                        .appendQueryParameter("response_type", "code")
                        .appendQueryParameter("scope", "openid email profile")
                        .appendQueryParameter("code_challenge", challenge)
                        .appendQueryParameter("code_challenge_method", "S256")
                        .appendQueryParameter("state", stateToken)
                        .appendQueryParameter("prompt", "select_account")
                        .build()
                        .toString()

                    runOnUiThread {
                        runCatching {
                            val browserIntent = Intent(Intent.ACTION_VIEW, Uri.parse(authUrl)).apply {
                                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                            }
                            startActivity(browserIntent)
                        }.onFailure { runCatching { server.close() } }
                    }

                    var code = ""
                    var errMsg = ""
                    var wasCanceled = false
                    try {
                        while (true) {
                            val sock = server.accept()
                            sock.use { s ->
                                val reader = BufferedReader(InputStreamReader(s.getInputStream()))
                                val reqLine = reader.readLine().orEmpty()
                                while (true) {
                                    val hLine = reader.readLine()
                                    if (hLine.isNullOrEmpty()) break
                                }
                                val reqPath = reqLine.split(" ").getOrNull(1).orEmpty()
                                if (!reqPath.startsWith("/oauth2/callback")) {
                                    val nf = "HTTP/1.1 404 Not Found\r\nContent-Length: 9\r\nConnection: close\r\n\r\nNot found"
                                    s.getOutputStream().write(nf.toByteArray(Charsets.UTF_8))
                                    s.getOutputStream().flush()
                                    return@use
                                }
                                val queryStr = reqPath.substringAfter("?", "")
                                val params = mutableMapOf<String, String>()
                                for (pair in queryStr.split("&")) {
                                    val idx = pair.indexOf("=")
                                    if (idx > 0) {
                                        val k = URLDecoder.decode(pair.substring(0, idx), "UTF-8")
                                        val v = URLDecoder.decode(pair.substring(idx + 1), "UTF-8")
                                        params[k] = v
                                    }
                                }
                                val errParam = params["error"].orEmpty()
                                val gotCode = params["code"].orEmpty()
                                val gotState = params["state"].orEmpty()
                                val stateMatch = gotState.isNotBlank() && MessageDigest.isEqual(
                                    gotState.toByteArray(Charsets.UTF_8),
                                    stateToken.toByteArray(Charsets.UTF_8)
                                )
                                val htmlBody = if (errParam.isNotBlank()) {
                                    wasCanceled = true
                                    errMsg = "Google Sign-In was canceled."
                                    "<!DOCTYPE html><html><body style='margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#070a12;color:#f8fafc;font-family:sans-serif;'><div style='text-align:center;padding:28px;border-radius:20px;background:#111827;'><h2>Google Sign-In Canceled</h2><p>Return to Brief to try again.</p></div></body></html>"
                                } else if (gotCode.isBlank() || !stateMatch) {
                                    errMsg = "Google OAuth state verification failed."
                                    "<!DOCTYPE html><html><body style='margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#070a12;color:#f8fafc;font-family:sans-serif;'><div style='text-align:center;padding:28px;border-radius:20px;background:#111827;'><h2>Verification Failed</h2><p>Return to Brief and try again.</p></div></body></html>"
                                } else {
                                    code = gotCode
                                    """<!DOCTYPE html><html><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'><title>Successfully logged into Brief v2.5.1!</title><style>*{box-sizing:border-box}body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:20px;background:radial-gradient(ellipse 80% 45% at 50% 0%,rgba(37,99,235,0.32),transparent 65%),#060913;color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif}.card{width:100%;max-width:440px;padding:30px 22px;border-radius:26px;background:linear-gradient(180deg,rgba(16,23,41,.95),rgba(9,13,24,.98));border:1px solid rgba(148,163,184,.22);text-align:center;box-shadow:0 28px 72px rgba(0,0,0,.78)}.badge{width:62px;height:62px;margin:0 auto 14px;border-radius:50%;background:rgba(34,197,94,.16);border:2px solid #4ade80;display:flex;align-items:center;justify-content:center;font-size:28px;color:#4ade80}.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:18px 0 20px}.t{padding:11px 6px;border-radius:14px;background:rgba(15,23,42,.88);border:1px solid rgba(255,255,255,.1);font-size:11px;font-weight:700;color:#cbd5e1}.pill{display:inline-block;padding:10px 18px;border-radius:999px;background:linear-gradient(135deg,#2563eb,#4f46e5);color:#fff;font-size:13px;font-weight:700;text-decoration:none}</style></head><body><div class='card'><div class='badge'>✓</div><h1 style='margin:0 0 8px;font-size:23px;'>Successfully logged into Brief v2.5.1!</h1><p style='margin:0;font-size:14px;line-height:1.55;color:#cbd5e1;'>Enjoy the fantastic, work-free, and subscription-free work for as long as you have quota in your API key.</p><div class='grid'><div class='t'>Brief Builder</div><div class='t'>Minecraft Control</div><div class='t'>Brief Vault</div></div><a class='pill' href='com.brief.desktop://oauth2callback?done=1'>Returning you to Brief…</a></div><script>setTimeout(function(){window.location.href='com.brief.desktop://oauth2callback?done=1';},180);</script></body></html>"""
                                }
                                val bodyBytes = htmlBody.toByteArray(Charsets.UTF_8)
                                val hdr = "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nCache-Control: no-store, no-cache, must-revalidate\r\nX-Content-Type-Options: nosniff\r\nX-Frame-Options: DENY\r\nReferrer-Policy: no-referrer\r\nContent-Length: ${bodyBytes.size}\r\nConnection: close\r\n\r\n"
                                val os = s.getOutputStream()
                                os.write(hdr.toByteArray(Charsets.UTF_8) + bodyBytes)
                                os.flush()
                                Thread.sleep(150)
                            }
                            if (code.isNotBlank() || errMsg.isNotBlank()) break
                        }
                    } catch (_: Exception) {
                        if (errMsg.isBlank()) errMsg = "Google Sign-In was canceled or timed out."
                        wasCanceled = true
                    } finally {
                        runCatching { server.close() }
                        if (pendingGoogleLoopbackServer === server) pendingGoogleLoopbackServer = null
                    }

                    if (code.isBlank()) {
                        return@run JSONObject().put("ok", false).put("canceled", wasCanceled).put("error", errMsg.ifBlank { "Google Sign-In failed." })
                    }

                    // Bring Brief back to foreground BEFORE calling Google's token endpoint so
                    // Samsung/Android background network restrictions never block the HTTPS request.
                    runOnUiThread {
                        runCatching {
                            val bringFront = Intent(this@MainActivity, MainActivity::class.java).apply {
                                addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                            }
                            startActivity(bringFront)
                        }
                    }
                    runCatching { Thread.sleep(350) }

                    val form = buildString {
                        append("code=").append(URLEncoder.encode(code, "UTF-8"))
                        append("&client_id=").append(URLEncoder.encode(cid, "UTF-8"))
                        append("&redirect_uri=").append(URLEncoder.encode(redirectUri, "UTF-8"))
                        append("&grant_type=authorization_code")
                        append("&code_verifier=").append(URLEncoder.encode(verifier, "UTF-8"))
                        if (csec.isNotBlank()) {
                            append("&client_secret=").append(URLEncoder.encode(csec, "UTF-8"))
                        }
                    }
                    val tokReq = Request.Builder()
                        .url("https://oauth2.googleapis.com/token")
                        .post(form.toRequestBody("application/x-www-form-urlencoded".toMediaType()))
                        .build()
                    var accessToken = ""
                    var tokErr = ""
                    for (attempt in 1..3) {
                        var gotHttpResponse = false
                        runCatching {
                            fastHttp.newCall(tokReq).execute().use { resp ->
                                gotHttpResponse = true
                                val rawBody = resp.body?.string().orEmpty()
                                val j = runCatching { JSONObject(rawBody) }.getOrNull()
                                if (resp.isSuccessful && j != null) {
                                    accessToken = j.optString("access_token")
                                } else {
                                    val desc = j?.optString("error_description").orEmpty().ifBlank { j?.optString("error").orEmpty() }
                                    tokErr = if (desc.isNotBlank()) "$desc (HTTP ${resp.code})" else "HTTP ${resp.code}"
                                }
                            }
                        }.onFailure { ex ->
                            tokErr = "Network error: ${ex.message ?: ex.javaClass.simpleName}"
                        }
                        if (accessToken.isNotBlank() || gotHttpResponse) break
                        runCatching { Thread.sleep(400L * attempt) }
                    }
                    if (accessToken.isBlank()) {
                        return@run JSONObject().put("ok", false).put("error", tokErr.ifBlank { "Google token exchange failed." })
                    }
                    val infoReq = Request.Builder()
                        .url("https://openidconnect.googleapis.com/v1/userinfo")
                        .header("Authorization", "Bearer $accessToken")
                        .build()
                    var profile: JSONObject? = null
                    for (attempt in 1..2) {
                        runCatching {
                            fastHttp.newCall(infoReq).execute().use { resp ->
                                if (resp.isSuccessful) {
                                    profile = runCatching { JSONObject(resp.body?.string().orEmpty()) }.getOrNull()
                                }
                            }
                        }
                        if (profile != null) break
                        runCatching { Thread.sleep(300) }
                    }
                    val email = profile?.optString("email").orEmpty().trim().lowercase()
                    if (email.isBlank()) {
                        return@run JSONObject().put("ok", false).put("error", "Could not read your Google email profile.")
                    }
                    val rawPic = profile?.optString("picture").orEmpty().trim()
                    var avatarUrlOrData = rawPic
                    if (rawPic.startsWith("https://", ignoreCase = true)) {
                        val hiResPic = rawPic.replace(Regex("=s\\d+-c\\b", RegexOption.IGNORE_CASE), "=s256-c")
                        runCatching {
                            fastHttp.newCall(Request.Builder().url(hiResPic).build()).execute().use { pResp ->
                                val ct = pResp.header("Content-Type").orEmpty().substringBefore(";").trim().lowercase()
                                val bytes = pResp.body?.bytes()
                                if (pResp.isSuccessful && ct.startsWith("image/") && bytes != null && bytes.size in 101..512000) {
                                    avatarUrlOrData = "data:$ct;base64,${Base64.encodeToString(bytes, Base64.NO_WRAP)}"
                                }
                            }
                        }
                    }
                    JSONObject().put("ok", true).put(
                        "profile",
                        JSONObject()
                            .put("email", email)
                            .put("name", profile?.optString("name").orEmpty().ifBlank { email.substringBefore("@") })
                            .put("picture", avatarUrlOrData)
                            .put("sub", profile?.optString("sub").orEmpty())
                    )
                }
                resolveJsCall(callId, out)
            }
        }

        @JavascriptInterface
        fun synthesizeLiveVoiceAsync(callId: String, payloadJson: String) {
            unmuteRecognizerChime()
            val payload = runCatching { JSONObject(payloadJson) }.getOrElse { JSONObject() }
            val text = cleanLiveSpokenText(payload.optString("text")).take(8000)
            val langHint = payload.optString("langHint")
            var rawVoiceId = payload.optString("voiceId").trim()
            if (Regex("^(?:system:)|(?:naayf|zira|david|desktop|espeak|hazel|mark|richard)", RegexOption.IGNORE_CASE).containsMatchIn(rawVoiceId)) {
                rawVoiceId = "gemini:Orus"
            }
            val selProv = if (rawVoiceId.contains(":")) rawVoiceId.substringBefore(":").lowercase() else ""
            val selVoice = if (rawVoiceId.contains(":")) rawVoiceId.substringAfter(":").trim() else rawVoiceId
            if (text.isBlank()) {
                resolveJsCall(callId, JSONObject().put("ok", false).put("error", "Nothing to speak"))
                return
            }
            val isFemaleWanted = Regex("sarah|nova|shimmer|coral|sage|aoede|kore|zephyr|leda|callirrhoe|autonoe|despina|erinome|laomedeia|achernar|gacrux|pulcherrima|vindemiatrix|sulafat|amy|joanna", RegexOption.IGNORE_CASE).containsMatchIn(selVoice)
            val mappedGeminiVoice = when {
                selProv == "gemini" && selVoice.isNotBlank() -> selVoice
                isFemaleWanted -> "Aoede"
                selVoice == "pNInz6obpgDQGcFmaJgB" || selVoice.equals("onyx", true) || selVoice.equals("Russell", true) -> "Algenib"
                selVoice == "nPczCjzI2devNBz1zQrb" -> "Umbriel"
                else -> "Orus"
            }
            val mappedOpenAiVoice = when {
                selProv == "openai" && selVoice.isNotBlank() -> selVoice
                isFemaleWanted -> "nova"
                else -> "ballad"
            }
            val mappedFreeVoice = when {
                selProv == "free" && selVoice.isNotBlank() && !selVoice.equals("Multilingual", true) -> selVoice
                isFemaleWanted -> "Amy"
                else -> "Brian"
            }
            val isShortPreview = text.length <= 160
            val cacheKey = "$rawVoiceId|$text"
            if (isShortPreview) {
                ttsPreviewCache[cacheKey]?.let { cached ->
                    resolveJsCall(callId, JSONObject(cached.toString()))
                    return
                }
            }
            val myTtsSeq = ++liveTtsSeq
            lifecycleScope.launch {
                val resObj = withContext(Dispatchers.IO) {
                    fun cacheAndReturn(obj: JSONObject): JSONObject {
                        if (isShortPreview && obj.optBoolean("ok", false) && obj.optString("audioBase64").isNotBlank()) {
                            ttsPreviewCache[cacheKey] = JSONObject(obj.toString())
                        }
                        return obj
                    }
                    fun splitTtsChunks(raw: String, maxLen: Int): List<String> {
                        val out = mutableListOf<String>()
                        var cur = StringBuilder()
                        for (w in raw.trim().split(Regex("\\s+"))) {
                            if (w.isEmpty()) continue
                            if (cur.length + w.length + 1 > maxLen) {
                                if (cur.isNotEmpty()) out.add(cur.toString().trim())
                                cur = StringBuilder(w.take(maxLen))
                            } else {
                                if (cur.isNotEmpty()) cur.append(' ')
                                cur.append(w)
                            }
                        }
                        if (cur.isNotEmpty()) out.add(cur.toString().trim())
                        return out
                    }
                    fun tryFreeBuiltInTtsAndroid(): JSONObject? {
                        val wantAr = Regex("[\\u0600-\\u06FF]").containsMatchIn(text) || langHint.startsWith("ar", true)
                        val wantHi = Regex("[\\u0900-\\u097F]").containsMatchIn(text) || langHint.startsWith("hi", true)
                        val gLang = when {
                            wantAr -> "ar"
                            wantHi -> "hi"
                            langHint.length >= 2 -> langHint.take(2).lowercase()
                            else -> "en"
                        }
                        val seVoice = when {
                            wantAr || wantHi || gLang != "en" -> ""
                            else -> "Brian"
                        }
                        fun buildFreeVoiceProfileJson(): JSONObject? {
                            if (selProv == "free" && selVoice == "Brian") return null
                            val lowName = selVoice.lowercase()
                            val isFemaleWanted = Regex("(sarah|nova|shimmer|coral|sage|aoede|kore|zephyr|leda|autonoe|despina|erinome|laomedeia|achernar|gacrux|pulcherrima|vindemiatrix|sulafat|callirrhoe|amy|joanna)").containsMatchIn(lowName)
                            val isDeepWanted = Regex("(onyx|algenib|charon|russell|npczcjzi2devnbz1zqrb|pninz6obpgdqgcfmajgb|umbriel|enceladus|ash)").containsMatchIn(lowName)
                            return when {
                                isFemaleWanted -> if (Regex("(amy|aoede|nova|sarah|zephyr|laomedeia)").containsMatchIn(lowName)) {
                                    JSONObject().put("detuneCents", 165).put("lowGainDb", -1.5).put("highGainDb", 2.2)
                                } else {
                                    JSONObject().put("detuneCents", 120).put("lowGainDb", -1.0).put("highGainDb", 1.8)
                                }
                                isDeepWanted -> JSONObject().put("detuneCents", -115).put("lowGainDb", 2.5).put("highGainDb", -0.5)
                                Regex("(matthew|orus|ballad|puck|fenrir|george|daniel|fable|echo|verse)").containsMatchIn(lowName) ->
                                    JSONObject().put("detuneCents", -35).put("lowGainDb", 1.2).put("highGainDb", 0.5)
                                else -> null
                            }
                        }
                        if (seVoice.isNotBlank()) {
                            val seChunks = splitTtsChunks(text, 420)
                            for (voiceTry in listOf(seVoice, "Matthew", "Amy").distinct()) {
                                val baos = java.io.ByteArrayOutputStream()
                                var allOk = seChunks.isNotEmpty()
                                for (ch in seChunks) {
                                    var chunkOk = false
                                    for (attempt in 1..2) {
                                        if (myTtsSeq != liveTtsSeq) return JSONObject().put("ok", false).put("aborted", true)
                                        val url = "https://api.streamelements.com/kappa/v2/speech?voice=${URLEncoder.encode(voiceTry, "UTF-8")}&text=${URLEncoder.encode(ch, "UTF-8")}"
                                        val req = Request.Builder().url(url).header("User-Agent", "Brief/2.3.1").build()
                                        val call = ttsHttp.newCall(req)
                                        liveTtsCall = call
                                        runCatching {
                                            call.execute().use { resp ->
                                                val b = resp.body?.bytes()
                                                if (resp.isSuccessful && b != null && b.size > 160) {
                                                    baos.write(b)
                                                    chunkOk = true
                                                }
                                            }
                                        }
                                        if (chunkOk) break
                                    }
                                    if (!chunkOk) { allOk = false; break }
                                }
                                val combined = baos.toByteArray()
                                if (allOk && combined.size > 200) {
                                    val vp = buildFreeVoiceProfileJson()
                                    val outObj = JSONObject()
                                        .put("ok", true)
                                        .put("audioBase64", Base64.encodeToString(combined, Base64.NO_WRAP))
                                        .put("mimeType", "audio/mpeg")
                                        .put("engine", "brief-free-neural:$voiceTry")
                                    if (vp != null) outObj.put("voiceProfile", vp)
                                    return cacheAndReturn(outObj)
                                }
                            }
                            // Never drop English speech to Google Translate robotic voice (Google Nest)
                            return null
                        }
                        val gChunks = splitTtsChunks(text, 180)
                        val gBaos = java.io.ByteArrayOutputStream()
                        var gAllOk = gChunks.isNotEmpty()
                        for (ch in gChunks) {
                            if (myTtsSeq != liveTtsSeq) return JSONObject().put("ok", false).put("aborted", true)
                            val url = "https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${URLEncoder.encode(gLang, "UTF-8")}&q=${URLEncoder.encode(ch, "UTF-8")}"
                            val req = Request.Builder()
                                .url(url)
                                .header("User-Agent", "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/126.0.0.0 Mobile Safari/537.36")
                                .header("Referer", "https://translate.google.com/")
                                .build()
                            val call = ttsHttp.newCall(req)
                            liveTtsCall = call
                            var gotOk = false
                            runCatching {
                                call.execute().use { resp ->
                                    val b = resp.body?.bytes()
                                    if (resp.isSuccessful && b != null && b.size > 160) {
                                        gBaos.write(b)
                                        gotOk = true
                                    }
                                }
                            }
                            if (!gotOk) { gAllOk = false; break }
                        }
                        val gCombined = gBaos.toByteArray()
                        if (gAllOk && gCombined.size > 200) {
                            return cacheAndReturn(
                                JSONObject()
                                    .put("ok", true)
                                    .put("audioBase64", Base64.encodeToString(gCombined, Base64.NO_WRAP))
                                    .put("mimeType", "audio/mpeg")
                                    .put("engine", "brief-free-multilingual:$gLang")
                            )
                        }
                        return null
                    }
                    if (selProv == "free") {
                        tryFreeBuiltInTtsAndroid()?.let { return@withContext it }
                    }

                    fun tryOpenAiAndroid(): JSONObject? {
                        val openaiKey = vault.getKey(ProviderId.OPENAI)
                        if (openaiKey.isNullOrBlank()) return null
                        val oaiChunks = splitTtsChunks(text, 3400)
                        for ((ttsModel, voiceChoice) in listOf("gpt-4o-mini-tts" to mappedOpenAiVoice, "gpt-4o-mini-tts" to "ballad", "gpt-4o-mini-tts" to "ash", "tts-1" to (if (mappedOpenAiVoice in listOf("alloy", "ash", "coral", "echo", "fable", "onyx", "nova", "sage", "shimmer")) mappedOpenAiVoice else "fable")).distinct()) {
                            if (myTtsSeq != liveTtsSeq) return null
                            val baos = java.io.ByteArrayOutputStream()
                            var allOk = oaiChunks.isNotEmpty()
                            for (ch in oaiChunks) {
                                if (myTtsSeq != liveTtsSeq) return JSONObject().put("ok", false).put("aborted", true)
                                val bodyObj = JSONObject().apply {
                                    put("model", ttsModel)
                                    put("voice", voiceChoice)
                                    put("input", ch)
                                    put("response_format", "mp3")
                                    if (ttsModel == "gpt-4o-mini-tts") {
                                        put("instructions", "Warm, clear, natural conversational cadence in the language of the text.")
                                    }
                                }
                                val req = Request.Builder()
                                    .url("https://api.openai.com/v1/audio/speech")
                                    .header("Authorization", "Bearer $openaiKey")
                                    .post(bodyObj.toString().toRequestBody("application/json; charset=utf-8".toMediaType()))
                                    .build()
                                val call = ttsHttp.newCall(req)
                                liveTtsCall = call
                                var gotChunk = false
                                runCatching {
                                    call.execute().use { resp ->
                                        val bytes = resp.body?.bytes()
                                        if (resp.isSuccessful && bytes != null && bytes.size > 100) {
                                            baos.write(bytes)
                                            gotChunk = true
                                        }
                                    }
                                }
                                if (!gotChunk) { allOk = false; break }
                            }
                            val combined = baos.toByteArray()
                            if (allOk && combined.size > 100) {
                                val note = if (selProv.isNotBlank() && selProv != "openai") "Playing via your active OpenAI neural voice ($voiceChoice)." else ""
                                return cacheAndReturn(
                                    JSONObject()
                                        .put("ok", true)
                                        .put("audioBase64", Base64.encodeToString(combined, Base64.NO_WRAP))
                                        .put("mimeType", "audio/mpeg")
                                        .put("engine", "openai-buttery-tts:$ttsModel:$voiceChoice")
                                        .put("crossProviderNote", note)
                                )
                            }
                        }
                        return null
                    }

                    if (selProv == "openai") {
                        tryOpenAiAndroid()?.let { return@withContext it }
                    }

                    val geminiKey = vault.getKey(ProviderId.GEMINI)
                    if (!geminiKey.isNullOrBlank()) {
                        val trimmedGem = geminiKey.trim()
                        val isVertex = trimmedGem.startsWith("AQ.", ignoreCase = true)
                        val gemVoices = listOf(mappedGeminiVoice, "Orus", "Umbriel", "Enceladus", "Charon").distinct().take(2)
                        for (ttsModel in listOf("gemini-2.5-flash-preview-tts", "gemini-3.1-flash-tts-preview", "gemini-2.5-pro-preview-tts")) {
                            var deadModel = false
                            for (voiceName in gemVoices) {
                                if (myTtsSeq != liveTtsSeq) return@withContext JSONObject().put("ok", false).put("aborted", true)
                                fun runGeminiTtsCall(textToRead: String): Triple<Boolean, Int, String> {
                                    val bodyJson = JSONObject().apply {
                                        put("contents", JSONArray().put(JSONObject().apply {
                                            put("role", "user")
                                            put("parts", JSONArray().put(JSONObject().put("text", textToRead)))
                                        }))
                                        put("generationConfig", JSONObject().apply {
                                            put("responseModalities", JSONArray().put("AUDIO"))
                                            put("speechConfig", JSONObject().put("voiceConfig", JSONObject().put("prebuiltVoiceConfig", JSONObject().put("voiceName", voiceName))))
                                        })
                                    }
                                    val bodyStr = bodyJson.toString()
                                    val primaryUrl = "https://generativelanguage.googleapis.com/v1beta/models/$ttsModel:generateContent"
                                    val req = Request.Builder()
                                        .url(primaryUrl)
                                        .header("x-goog-api-key", trimmedGem)
                                        .post(bodyStr.toRequestBody("application/json; charset=utf-8".toMediaType()))
                                        .build()
                                    val call = ttsHttp.newCall(req)
                                    liveTtsCall = call
                                    var gCode = 0
                                    var gBody = ""
                                    var gOk = false
                                    runCatching {
                                        call.execute().use { resp ->
                                            gCode = resp.code
                                            gBody = resp.body?.string().orEmpty()
                                            gOk = resp.isSuccessful
                                        }
                                    }
                                    if (!gOk && isVertex && (gCode == 403 || gCode == 404 || gCode == 400)) {
                                        val vxUrl = "https://aiplatform.googleapis.com/v1/publishers/google/models/$ttsModel:generateContent"
                                        val vxReq = Request.Builder()
                                            .url(vxUrl)
                                            .header("x-goog-api-key", trimmedGem)
                                            .post(bodyStr.toRequestBody("application/json; charset=utf-8".toMediaType()))
                                            .build()
                                        val vxCall = ttsHttp.newCall(vxReq)
                                        liveTtsCall = vxCall
                                        runCatching {
                                            vxCall.execute().use { vResp ->
                                                if (vResp.isSuccessful) {
                                                    gCode = vResp.code
                                                    gBody = vResp.body?.string().orEmpty()
                                                    gOk = true
                                                }
                                            }
                                        }
                                    }
                                    return Triple(gOk, gCode, gBody)
                                }
                                val gemChunks = splitTtsChunks(text, 900)
                                val gemPcmBaos = java.io.ByteArrayOutputStream()
                                var gemSr = 24000
                                var gemDirectBytes: ByteArray? = null
                                var gemDirectMime = "audio/wav"
                                var gemAllChunksOk = gemChunks.isNotEmpty()
                                for (gCh in gemChunks) {
                                    if (myTtsSeq != liveTtsSeq) return@withContext JSONObject().put("ok", false).put("aborted", true)
                                    var (succeeded, gotCode, gotBody) = runGeminiTtsCall(gCh)
                                    if (!succeeded && gotCode == 400) {
                                        val retryPrompt = runGeminiTtsCall("Say aloud naturally and clearly:\n$gCh")
                                        succeeded = retryPrompt.first
                                        gotCode = retryPrompt.second
                                        gotBody = retryPrompt.third
                                    }
                                    if (!succeeded) {
                                        if (gotCode == 404 || gotCode == 429) deadModel = true
                                        gemAllChunksOk = false
                                        break
                                    }
                                    var j = runCatching { JSONObject(gotBody) }.getOrNull()
                                    var parts = j?.optJSONArray("candidates")?.optJSONObject(0)?.optJSONObject("content")?.optJSONArray("parts")
                                    val hasAudio = parts != null && (0 until parts.length()).any { idx ->
                                        parts.optJSONObject(idx)?.optJSONObject("inlineData")?.optString("data").orEmpty().isNotBlank()
                                    }
                                    if (!hasAudio) {
                                        val retryPrompt2 = runGeminiTtsCall("Say aloud naturally and clearly:\n$gCh")
                                        if (retryPrompt2.first) {
                                            j = runCatching { JSONObject(retryPrompt2.third) }.getOrNull()
                                            parts = j?.optJSONArray("candidates")?.optJSONObject(0)?.optJSONObject("content")?.optJSONArray("parts")
                                        }
                                    }
                                    var chunkGotAudio = false
                                    if (parts != null) {
                                        for (i in 0 until parts.length()) {
                                            val inlineData = parts.optJSONObject(i)?.optJSONObject("inlineData")
                                            val rawB64 = inlineData?.optString("data").orEmpty()
                                            if (rawB64.isNotBlank()) {
                                                val mime = inlineData?.optString("mimeType", "audio/L16").orEmpty().lowercase()
                                                val decoded = Base64.decode(rawB64, Base64.DEFAULT)
                                                if (mime.contains("l16") || mime.contains("pcm")) {
                                                    val rateM = Regex("rate=(\\d+)").find(mime)
                                                    gemSr = rateM?.groupValues?.get(1)?.toIntOrNull()?.coerceAtLeast(8000) ?: 24000
                                                    gemPcmBaos.write(decoded)
                                                } else if (gemChunks.size == 1) {
                                                    gemDirectBytes = decoded
                                                    gemDirectMime = inlineData?.optString("mimeType") ?: "audio/wav"
                                                }
                                                chunkGotAudio = true
                                                break
                                            }
                                        }
                                    }
                                    if (!chunkGotAudio) {
                                        gemAllChunksOk = false
                                        break
                                    }
                                }
                                if (gemAllChunksOk) {
                                    val note = if (selProv.isNotBlank() && selProv != "gemini") "Playing via your active Gemini neural voice ($voiceName)." else ""
                                    val combinedPcm = gemPcmBaos.toByteArray()
                                    if (combinedPcm.size > 200) {
                                        val wavBytes = pcm24kToWavBytes(combinedPcm, gemSr)
                                        return@withContext cacheAndReturn(
                                            JSONObject()
                                                .put("ok", true)
                                                .put("audioBase64", Base64.encodeToString(wavBytes, Base64.NO_WRAP))
                                                .put("mimeType", "audio/wav")
                                                .put("engine", "gemini-buttery-tts:$ttsModel:$voiceName")
                                                .put("crossProviderNote", note)
                                        )
                                    } else if (gemDirectBytes != null && gemDirectBytes!!.size > 200) {
                                        return@withContext cacheAndReturn(
                                            JSONObject()
                                                .put("ok", true)
                                                .put("audioBase64", Base64.encodeToString(gemDirectBytes!!, Base64.NO_WRAP))
                                                .put("mimeType", gemDirectMime)
                                                .put("engine", "gemini-buttery-tts:$ttsModel:$voiceName")
                                                .put("crossProviderNote", note)
                                        )
                                    }
                                }
                            }
                            if (deadModel) continue
                        }
                    }

                    if (selProv != "openai") {
                        tryOpenAiAndroid()?.let { return@withContext it }
                    }

                    val openrouterKey = vault.getKey(ProviderId.OPENROUTER)
                    if (!openrouterKey.isNullOrBlank()) {
                        for (orAudioModel in listOf("openai/gpt-4o-audio-preview", "openai/gpt-4o-mini-audio-preview")) {
                            if (myTtsSeq != liveTtsSeq) return@withContext JSONObject().put("ok", false).put("aborted", true)
                            val bodyObj = JSONObject().apply {
                                put("model", orAudioModel)
                                put("stream", true)
                                put("modalities", JSONArray().put("text").put("audio"))
                                put("audio", JSONObject().put("voice", mappedOpenAiVoice).put("format", "pcm16"))
                                put("messages", JSONArray()
                                    .put(JSONObject().put("role", "system").put("content", "Speak verbatim only the user text in a warm, natural conversational voice."))
                                    .put(JSONObject().put("role", "user").put("content", text)))
                            }
                            val req = Request.Builder()
                                .url("https://openrouter.ai/api/v1/chat/completions")
                                .header("Authorization", "Bearer $openrouterKey")
                                .header("HTTP-Referer", "https://locally.app")
                                .header("X-Title", "Brief")
                                .post(bodyObj.toString().toRequestBody("application/json; charset=utf-8".toMediaType()))
                                .build()
                            val call = ttsHttp.newCall(req)
                            liveTtsCall = call
                            val r = runCatching { call.execute() }.getOrNull()
                            if (r != null) {
                                r.use { resp ->
                                    if (resp.isSuccessful) {
                                        val pcmBaos = java.io.ByteArrayOutputStream()
                                        resp.body?.charStream()?.buffered()?.useLines { lines ->
                                            for (rawLine in lines) {
                                                if (myTtsSeq != liveTtsSeq) break
                                                val line = rawLine.trim()
                                                if (!line.startsWith("data:")) continue
                                                val pStr = line.removePrefix("data:").trim()
                                                if (pStr == "[DONE]") continue
                                                val cObj = runCatching { JSONObject(pStr) }.getOrNull() ?: continue
                                                val ch0 = cObj.optJSONArray("choices")?.optJSONObject(0)
                                                val dAud = ch0?.optJSONObject("delta")?.optJSONObject("audio")?.optString("data")
                                                    ?.ifBlank { ch0.optJSONObject("message")?.optJSONObject("audio")?.optString("data").orEmpty() }
                                                    .orEmpty()
                                                if (dAud.isNotBlank()) {
                                                    pcmBaos.write(Base64.decode(dAud, Base64.DEFAULT))
                                                }
                                            }
                                        }
                                        val pcmBytes = pcmBaos.toByteArray()
                                        if (pcmBytes.size > 200) {
                                            val wavBytes = pcm24kToWavBytes(pcmBytes, 24000)
                                            return@withContext cacheAndReturn(
                                                JSONObject()
                                                    .put("ok", true)
                                                    .put("audioBase64", Base64.encodeToString(wavBytes, Base64.NO_WRAP))
                                                    .put("mimeType", "audio/wav")
                                                    .put("engine", "openrouter-buttery-audio:$orAudioModel")
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }

                    if (selProv != "free") {
                        tryFreeBuiltInTtsAndroid()?.let { return@withContext it }
                    }

                    if (myTtsSeq != liveTtsSeq) {
                        JSONObject().put("ok", false).put("aborted", true)
                    } else {
                        JSONObject().put("ok", false).put("error", "No neural voice could synthesize audio right now (system/Google Nest voice is permanently disabled).")
                    }
                }
                resolveJsCall(callId, resObj)
            }
        }

    private fun sendSmtpEmailTls(
        host: String,
        port: Int,
        user: String,
        pass: String,
        fromAddr: String,
        toEmail: String,
        subject: String,
        bodyText: String
    ) {
        val rawSocket = Socket()
        rawSocket.connect(InetSocketAddress(host, port), 15_000)
        rawSocket.soTimeout = 15_000
        var activeSocket: Socket = if (port == 465) {
            (SSLSocketFactory.getDefault() as SSLSocketFactory).createSocket(rawSocket, host, port, true).also {
                (it as SSLSocket).startHandshake()
            }
        } else {
            rawSocket
        }

        fun makeStreams(sock: Socket): Pair<BufferedReader, BufferedWriter> {
            return BufferedReader(InputStreamReader(sock.getInputStream(), Charsets.UTF_8)) to
                BufferedWriter(OutputStreamWriter(sock.getOutputStream(), Charsets.UTF_8))
        }

        fun readSmtpReply(reader: BufferedReader): Pair<Int, String> {
            val sb = StringBuilder()
            var code = 0
            while (true) {
                val line = reader.readLine() ?: throw RuntimeException("SMTP server closed connection unexpectedly.")
                sb.append(line).append('\n')
                if (line.length >= 3) {
                    code = line.substring(0, 3).toIntOrNull() ?: code
                }
                if (line.length < 4 || line[3] == ' ') break
            }
            return code to sb.toString().trim()
        }

        fun expectCmd(reader: BufferedReader, writer: BufferedWriter, cmd: String?, allowedPrefix: String) {
            if (cmd != null) {
                writer.write(cmd)
                writer.write("\r\n")
                writer.flush()
            }
            val (c, msg) = readSmtpReply(reader)
            if (!c.toString().startsWith(allowedPrefix)) {
                throw RuntimeException("SMTP error ($c): $msg")
            }
        }

        try {
            var (reader, writer) = makeStreams(activeSocket)
            expectCmd(reader, writer, null, "2")
            expectCmd(reader, writer, "EHLO brief.app", "2")
            if (port != 465) {
                expectCmd(reader, writer, "STARTTLS", "2")
                activeSocket = (SSLSocketFactory.getDefault() as SSLSocketFactory).createSocket(activeSocket, host, port, true).also {
                    (it as SSLSocket).startHandshake()
                }
                val upgraded = makeStreams(activeSocket)
                reader = upgraded.first
                writer = upgraded.second
                expectCmd(reader, writer, "EHLO brief.app", "2")
            }
            expectCmd(reader, writer, "AUTH LOGIN", "3")
            expectCmd(reader, writer, Base64.encodeToString(user.toByteArray(Charsets.UTF_8), Base64.NO_WRAP), "3")
            expectCmd(reader, writer, Base64.encodeToString(pass.toByteArray(Charsets.UTF_8), Base64.NO_WRAP), "2")
            val fromMail = Regex("<([^>]+)>").find(fromAddr)?.groupValues?.get(1) ?: fromAddr
            expectCmd(reader, writer, "MAIL FROM:<$fromMail>", "2")
            expectCmd(reader, writer, "RCPT TO:<$toEmail>", "2")
            expectCmd(reader, writer, "DATA", "3")
            val msgPayload = buildString {
                append("From: Brief Security <").append(fromMail).append(">\r\n")
                append("To: <").append(toEmail).append(">\r\n")
                append("Subject: ").append(subject).append("\r\n")
                append("MIME-Version: 1.0\r\n")
                append("Content-Type: text/plain; charset=UTF-8\r\n")
                append("\r\n")
                append(bodyText.replace("\r\n.", "\r\n.."))
                if (!bodyText.endsWith("\r\n")) append("\r\n")
                append(".")
            }
            expectCmd(reader, writer, msgPayload, "2")
            runCatching {
                writer.write("QUIT\r\n")
                writer.flush()
            }
        } finally {
            runCatching { activeSocket.close() }
        }
    }

        @JavascriptInterface
        fun getNetworkStatusJson(): String {
            return readCurrentNetworkStatus().toString()
        }

        @JavascriptInterface
        fun connectMcpHttpAsync(callId: String, payloadJson: String) {
            val payload = runCatching { JSONObject(payloadJson) }.getOrElse { JSONObject() }
            val rawUrl = payload.optString("url").trim()
            if (!rawUrl.startsWith("http://") && !rawUrl.startsWith("https://")) {
                resolveJsCall(callId, JSONObject().put("ok", false).put("error", "Valid http:// or https:// MCP server URL is required."))
                return
            }
            lifecycleScope.launch {
                val res = withContext(Dispatchers.IO) {
                    runCatching {
                        fun mcpRpc(method: String, params: JSONObject, rpcId: Int, sid: String?): Pair<JSONObject, String?> {
                            val reqBody = JSONObject()
                                .put("jsonrpc", "2.0")
                                .put("id", rpcId)
                                .put("method", method)
                                .put("params", params)
                                .toString()
                            val rb = Request.Builder()
                                .url(rawUrl)
                                .header("Content-Type", "application/json")
                                .header("Accept", "application/json, text/event-stream")
                                .post(reqBody.toRequestBody("application/json; charset=utf-8".toMediaType()))
                            if (!sid.isNullOrBlank()) rb.header("Mcp-Session-Id", sid)
                            return fastHttp.newCall(rb.build()).execute().use { resp ->
                                val rawText = resp.body?.string().orEmpty()
                                if (!resp.isSuccessful) throw RuntimeException("MCP HTTP ${resp.code}: ${rawText.take(180)}")
                                val nextSid = resp.header("mcp-session-id") ?: sid
                                val parsed = if (rawText.trimStart().startsWith("data:") || (resp.header("content-type") ?: "").contains("event-stream", true)) {
                                    rawText.lines().filter { it.startsWith("data:") }.mapNotNull { ln ->
                                        runCatching { JSONObject(ln.removePrefix("data:").trim()) }.getOrNull()
                                    }.lastOrNull() ?: throw RuntimeException("Empty SSE MCP response")
                                } else {
                                    JSONObject(rawText)
                                }
                                if (parsed.has("error")) {
                                    val err = parsed.optJSONObject("error")?.optString("message").orEmpty().ifBlank { parsed.optString("error") }
                                    throw RuntimeException(err)
                                }
                                (parsed.optJSONObject("result") ?: JSONObject()) to nextSid
                            }
                        }
                        val (initRes, sid) = mcpRpc(
                            "initialize",
                            JSONObject()
                                .put("protocolVersion", "2024-11-05")
                                .put("capabilities", JSONObject())
                                .put("clientInfo", JSONObject().put("name", "Brief").put("version", "2.3.3")),
                            1,
                            null
                        )
                        val (toolsRes, _) = mcpRpc("tools/list", JSONObject(), 2, sid)
                        val toolsArr = toolsRes.optJSONArray("tools") ?: JSONArray()
                        val serverInfo = initRes.optJSONObject("serverInfo")
                        val srvName = serverInfo?.optString("title").orEmpty()
                            .ifBlank { serverInfo?.optString("name").orEmpty() }
                            .ifBlank { payload.optString("name", "MCP Server") }
                        JSONObject()
                            .put("ok", true)
                            .put("name", srvName)
                            .put("toolsCount", toolsArr.length())
                            .put("tools", toolsArr)
                    }.getOrElse { e ->
                        JSONObject().put("ok", false).put("error", e.message ?: "Could not connect to MCP server")
                    }
                }
                resolveJsCall(callId, res)
            }
        }

        @JavascriptInterface
        fun mcStatusJson(): String {
            val prov = vault.getActiveProvider()
            val detectedPocketVer = runCatching {
                packageManager.getPackageInfo("com.mojang.minecraftpe", 0)?.versionName.orEmpty()
            }.getOrDefault("")
            return JSONObject()
                .put("platform", "android")
                .put("provider", prov.wireId)
                .put("allowedModels", minecraftBridge.getAllowedModelsJson(prov))
                .put("bedrockPort", if (minecraftBridge.wsPort > 0) minecraftBridge.wsPort else 19131)
                .put("bedrockPaired", minecraftBridge.isPaired())
                .put("detectedVersion", detectedPocketVer)
                .put("javaWorlds", JSONArray())
                .put("running", minecraftBridge.running.get())
                .put("phase", minecraftBridge.phase)
                .toString()
        }

        @JavascriptInterface
        fun mcLaunchPocket(): String {
            return runCatching {
                val launchIntent = packageManager.getLaunchIntentForPackage("com.mojang.minecraftpe")
                if (launchIntent != null) {
                    launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    startActivity(launchIntent)
                    JSONObject().put("ok", true).put("message", "Opened Minecraft Pocket! Enter your world and paste /connect 127.0.0.1:${if (minecraftBridge.wsPort > 0) minecraftBridge.wsPort else 19131} in chat.").toString()
                } else {
                    JSONObject().put("ok", false).put("message", "Minecraft Pocket Edition is not installed.").toString()
                }
            }.getOrElse {
                JSONObject().put("ok", false).put("message", "Could not open Minecraft Pocket Edition.").toString()
            }
        }

        @JavascriptInterface
        fun mcPairAsync(callId: String, payloadJson: String) {
            lifecycleScope.launch {
                val resObj = withContext(Dispatchers.IO) {
                    try {
                        val port = minecraftBridge.startServer(19131)
                        val detectedPocketVer = runCatching {
                            packageManager.getPackageInfo("com.mojang.minecraftpe", 0)?.versionName.orEmpty()
                        }.getOrDefault("")
                        val cmdText = "/connect 127.0.0.1:$port"
                        runOnUiThread {
                            runCatching {
                                val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                                cm?.setPrimaryClip(ClipData.newPlainText("Minecraft Connect", cmdText))
                            }
                        }
                        var pairedNow = minecraftBridge.isPaired()
                        if (!pairedNow) {
                            for (attempt in 1..10) {
                                emitJsEvent(
                                    "mc:progress",
                                    JSONObject()
                                        .put("phase", "pairing")
                                        .put("sent", attempt)
                                        .put("total", 10)
                                        .put("failed", 0)
                                        .put("attempt", attempt)
                                        .put("message", "Listening live ($cmdText copied) — paste in Minecraft chat (Cheats ON)…")
                                )
                                delay(1000L)
                                if (minecraftBridge.isPaired()) {
                                    pairedNow = true
                                    break
                                }
                            }
                        }
                        if (pairedNow) {
                            JSONObject()
                                .put("ok", true)
                                .put("paired", true)
                                .put("port", port)
                                .put("detectedVersion", detectedPocketVer)
                                .put("command", cmdText)
                        } else {
                            JSONObject()
                                .put("ok", false)
                                .put("paired", false)
                                .put("listening", true)
                                .put("port", port)
                                .put("detectedVersion", detectedPocketVer)
                                .put("command", cmdText)
                                .put("error", "Listening live on $cmdText (copied!) — switch to Minecraft Pocket, paste in chat, and Brief auto-pairs instantly.")
                        }
                    } catch (e: Exception) {
                        JSONObject().put("ok", false).put("paired", false).put("error", e.message ?: "Pairing failed")
                    }
                }
                resolveJsCall(callId, resObj)
            }
        }

        @JavascriptInterface
        fun bcStatusJson(): String = briefChatBridge.getPublicStatus().toString()

        @JavascriptInterface
        fun bcMarkReadJson(): String = briefChatBridge.markRead().toString()

        @JavascriptInterface
        fun bcDisconnectSourceJson(sourceId: String): String = briefChatBridge.disconnectSource(sourceId).toString()

        @JavascriptInterface
        fun bcDeleteLearningJson(id: String): String = briefChatBridge.deleteLearning(id).toString()

        @JavascriptInterface
        fun bcUpdatePrefsJson(patchJson: String): String {
            val patch = runCatching { JSONObject(patchJson) }.getOrElse { JSONObject() }
            return briefChatBridge.updatePrefs(patch).toString()
        }

        @JavascriptInterface
        fun bcOpenMapsJson(payloadJson: String): String {
            val p = runCatching { JSONObject(payloadJson) }.getOrElse { JSONObject() }
            val dest = p.optString("destination").ifBlank { p.optString("url") }
            return briefChatBridge.openGoogleMapsHidden(dest).toString()
        }

        @JavascriptInterface
        fun bcOpenWhatsAppJson(): String = briefChatBridge.openWhatsAppApp().toString()

        @JavascriptInterface
        fun bcNewSessionJson(): String = briefChatBridge.startNewSession().toString()

        @JavascriptInterface
        fun bcSwitchSessionJson(sessionId: String): String = briefChatBridge.switchSession(sessionId).toString()

        @JavascriptInterface
        fun bcDeleteSessionJson(sessionId: String): String = briefChatBridge.deleteSession(sessionId).toString()

        @JavascriptInterface
        fun bcResolveSubscriptionJson(payloadJson: String): String {
            val p = runCatching { JSONObject(payloadJson) }.getOrElse { JSONObject() }
            return briefChatBridge.resolveSubscriptionDecision(p.optString("id"), p.optString("decision")).toString()
        }

        @JavascriptInterface
        fun bcScanAsync(callId: String, payloadJson: String) {
            lifecycleScope.launch {
                val out = withContext(Dispatchers.IO) { briefChatBridge.scanNow() }
                resolveJsCall(callId, out)
            }
        }

        @JavascriptInterface
        fun bcSendMessageAsync(callId: String, payloadJson: String) {
            val p = runCatching { JSONObject(payloadJson) }.getOrElse { JSONObject() }
            lifecycleScope.launch {
                val out = withContext(Dispatchers.IO) { briefChatBridge.sendMessage(p.optString("text"), p.optJSONArray("attachments")) }
                resolveJsCall(callId, out)
            }
        }

        @JavascriptInterface
        fun bcConfirmAddEventAsync(callId: String, payloadJson: String) {
            val p = runCatching { JSONObject(payloadJson) }.getOrElse { JSONObject() }
            lifecycleScope.launch {
                val out = withContext(Dispatchers.IO) {
                    briefChatBridge.addDeviceCalendarEvent(
                        p.optString("summary"),
                        p.optString("startIso"),
                        p.optString("location"),
                        p.optString("description")
                    )
                }
                resolveJsCall(callId, out)
            }
        }

        @JavascriptInterface
        fun bcSyncToPcAsync(callId: String, payloadJson: String) {
            val p = runCatching { JSONObject(payloadJson) }.getOrElse { JSONObject() }
            lifecycleScope.launch {
                val out = withContext(Dispatchers.IO) {
                    runCatching { briefChatBridge.syncToDesktopPc(p.optString("url"), p.optString("pin")) }
                        .getOrElse { JSONObject().put("ok", false).put("error", it.message ?: "PC sync failed") }
                }
                resolveJsCall(callId, out)
            }
        }

        @JavascriptInterface
        fun bcConnectSourceAsync(callId: String, payloadJson: String) {
            val p = runCatching { JSONObject(payloadJson) }.getOrElse { JSONObject() }
            val source = p.optString("source")
            val mode = p.optString("mode")
            if (source == "gmail" && mode == "imap") {
                lifecycleScope.launch {
                    val out = withContext(Dispatchers.IO) {
                        runCatching { briefChatBridge.connectGmailImap(p.optString("email"), p.optString("appPassword")) }
                            .getOrElse { JSONObject().put("ok", false).put("error", it.message ?: "IMAP connection failed") }
                    }
                    resolveJsCall(callId, out)
                }
                return
            }
            if (source == "googleCalendar" && mode == "ics") {
                lifecycleScope.launch {
                    val out = withContext(Dispatchers.IO) {
                        runCatching { briefChatBridge.connectIcsUrl(p.optString("icsUrl"), p.optString("label")) }
                            .getOrElse { JSONObject().put("ok", false).put("error", it.message ?: "ICS connection failed") }
                    }
                    resolveJsCall(callId, out)
                }
                return
            }
            // Real Google OAuth2 PKCE flow for Gmail & Google Calendar on Android (connect once!)
            val wantsOAuth = (source == "gmail" && mode != "imap") ||
                (source == "googleCalendar" && mode != "ics" && mode != "device")
            if (wantsOAuth) {
                val reused = briefChatBridge.tryReuseGoogleOAuth(source)
                if (reused != null) {
                    resolveJsCall(callId, reused)
                    return
                }
                val cidRes = runCatching { getString(R.string.brief_google_oauth_client_id) }.getOrNull().orEmpty().trim()
                val csecRes = runCatching { getString(R.string.brief_google_oauth_client_secret) }.getOrNull().orEmpty().trim()
                val cid = cidRes.ifBlank { (uiPrefs.getString("google_oauth_client_id", "") ?: "").trim() }
                val csec = csecRes.ifBlank { (uiPrefs.getString("google_oauth_client_secret", "") ?: "").trim() }
                val validCid = Regex("^\\d+-[a-zA-Z0-9_-]+\\.apps\\.googleusercontent\\.com$", RegexOption.IGNORE_CASE).matches(cid)
                if (validCid) {
                    val verifierBytes = ByteArray(32).also { SecureRandom().nextBytes(it) }
                    val verifier = Base64.encodeToString(verifierBytes, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
                    val challengeBytes = MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray(Charsets.US_ASCII))
                    val challenge = Base64.encodeToString(challengeBytes, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
                    val stateToken = Base64.encodeToString(ByteArray(16).also { SecureRandom().nextBytes(it) }, Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
                    val scopes = "openid email profile https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/calendar.events"
                    runCatching { pendingGoogleLoopbackServer?.close() }
                    pendingGoogleLoopbackServer = null
                    CoroutineScope(Dispatchers.IO).launch {
                        val out = run {
                            val server = runCatching { ServerSocket(0, 4, InetAddress.getByName("127.0.0.1")) }.getOrNull()
                                ?: return@run JSONObject().put("ok", false).put("error", "Could not open local OAuth callback listener.")
                            pendingGoogleLoopbackServer = server
                            runCatching { server.soTimeout = 180_000 }
                            val redirectUri = "http://127.0.0.1:${server.localPort}/oauth2/callback"
                            val authUrl = Uri.parse("https://accounts.google.com/o/oauth2/v2/auth").buildUpon()
                                .appendQueryParameter("client_id", cid)
                                .appendQueryParameter("redirect_uri", redirectUri)
                                .appendQueryParameter("response_type", "code")
                                .appendQueryParameter("scope", scopes)
                                .appendQueryParameter("access_type", "offline")
                                .appendQueryParameter("prompt", "consent")
                                .appendQueryParameter("code_challenge", challenge)
                                .appendQueryParameter("code_challenge_method", "S256")
                                .appendQueryParameter("state", stateToken)
                                .build()
                                .toString()
                            runOnUiThread {
                                runCatching {
                                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(authUrl)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                                }.onFailure { runCatching { server.close() } }
                            }
                            var code = ""
                            var errMsg = ""
                            var wasCanceled = false
                            var wasAccessDenied = false
                            try {
                                while (true) {
                                    val sock = server.accept()
                                    sock.use { s ->
                                        val reader = BufferedReader(InputStreamReader(s.getInputStream()))
                                        val reqLine = reader.readLine().orEmpty()
                                        while (true) {
                                            val hLine = reader.readLine()
                                            if (hLine.isNullOrEmpty()) break
                                        }
                                        val reqPath = reqLine.split(" ").getOrNull(1).orEmpty()
                                        if (!reqPath.startsWith("/oauth2/callback")) {
                                            s.getOutputStream().write("HTTP/1.1 404 Not Found\r\nContent-Length: 9\r\nConnection: close\r\n\r\nNot found".toByteArray(Charsets.UTF_8))
                                            s.getOutputStream().flush()
                                            return@use
                                        }
                                        val params = mutableMapOf<String, String>()
                                        for (pair in reqPath.substringAfter("?", "").split("&")) {
                                            val idx = pair.indexOf("=")
                                            if (idx > 0) params[URLDecoder.decode(pair.substring(0, idx), "UTF-8")] = URLDecoder.decode(pair.substring(idx + 1), "UTF-8")
                                        }
                                        val errParam = params["error"].orEmpty()
                                        val gotCode = params["code"].orEmpty()
                                        val gotState = params["state"].orEmpty()
                                        val stateMatch = gotState.isNotBlank() && MessageDigest.isEqual(gotState.toByteArray(Charsets.UTF_8), stateToken.toByteArray(Charsets.UTF_8))
                                        val html = if (errParam == "access_denied") {
                                            wasAccessDenied = true
                                            errMsg = if (source == "googleCalendar") {
                                                "Google OAuth returned 403: access_denied (app is in Testing mode). Add your email to Test users in Google Cloud Console — or paste your private .ics URL below."
                                            } else {
                                                "Google OAuth returned 403: access_denied (app is in Testing mode). Add your email to Test users in Google Cloud Console — or connect instantly below with a 16-char Gmail App Password."
                                            }
                                            "<html><body style='background:#0c0c0e;color:#fff;font-family:sans-serif;padding:40px;text-align:center;line-height:1.55;'><h2>Google blocked access (403: access_denied)</h2><p>Return to Brief to connect instantly with an App Password / .ics URL, or add your email under Test users in Google Cloud Console.</p></body></html>"
                                        } else if (errParam.isNotBlank()) {
                                            wasCanceled = true; errMsg = "Google authorization canceled."
                                            "<html><body style='background:#0c0c0e;color:#fff;font-family:sans-serif;padding:40px;text-align:center;'><h2>Juno AI connection canceled</h2></body></html>"
                                        } else if (gotCode.isBlank() || !stateMatch) {
                                            errMsg = "Google OAuth state verification failed."
                                            "<html><body style='background:#0c0c0e;color:#fff;font-family:sans-serif;padding:40px;text-align:center;'><h2>Verification failed</h2></body></html>"
                                        } else {
                                            code = gotCode
                                            "<html><body style='background:#0c0c0e;color:#fff;font-family:sans-serif;padding:40px;text-align:center;'><h2>Connected to Juno AI!</h2><p>Returning you to Brief…</p><script>setTimeout(function(){window.location.href='com.brief.desktop://oauth2callback?done=1';},180);</script></body></html>"
                                        }
                                        val bodyBytes = html.toByteArray(Charsets.UTF_8)
                                        s.getOutputStream().write(("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nContent-Length: ${bodyBytes.size}\r\nConnection: close\r\n\r\n").toByteArray(Charsets.UTF_8) + bodyBytes)
                                        s.getOutputStream().flush()
                                        Thread.sleep(150)
                                    }
                                    if (code.isNotBlank() || errMsg.isNotBlank()) break
                                }
                            } catch (_: Exception) {
                                if (errMsg.isBlank()) errMsg = "Google authorization timed out or was canceled."
                                wasCanceled = true
                            } finally {
                                runCatching { server.close() }
                                if (pendingGoogleLoopbackServer === server) pendingGoogleLoopbackServer = null
                            }
                            if (code.isBlank()) {
                                return@run JSONObject()
                                    .put("ok", false)
                                    .put("canceled", wasCanceled)
                                    .put("accessDenied", wasAccessDenied)
                                    .put("needsOAuthOrImap", wasAccessDenied)
                                    .put("error", errMsg)
                            }
                            runOnUiThread {
                                runCatching {
                                    startActivity(Intent(this@MainActivity, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or Intent.FLAG_ACTIVITY_SINGLE_TOP))
                                }
                            }
                            runCatching { Thread.sleep(320) }
                            val form = buildString {
                                append("code=").append(URLEncoder.encode(code, "UTF-8"))
                                append("&client_id=").append(URLEncoder.encode(cid, "UTF-8"))
                                append("&redirect_uri=").append(URLEncoder.encode(redirectUri, "UTF-8"))
                                append("&grant_type=authorization_code")
                                append("&code_verifier=").append(URLEncoder.encode(verifier, "UTF-8"))
                                if (csec.isNotBlank()) append("&client_secret=").append(URLEncoder.encode(csec, "UTF-8"))
                            }
                            val tokReq = Request.Builder().url("https://oauth2.googleapis.com/token").post(form.toRequestBody("application/x-www-form-urlencoded".toMediaType())).build()
                            var accessTok = ""; var refreshTok = ""; var expiresIn = 3500L; var tokErr = ""
                            runCatching {
                                fastHttp.newCall(tokReq).execute().use { r ->
                                    val j = JSONObject(r.body?.string().orEmpty())
                                    if (r.isSuccessful) {
                                        accessTok = j.optString("access_token")
                                        refreshTok = j.optString("refresh_token")
                                        expiresIn = j.optLong("expires_in", 3500L)
                                    } else {
                                        tokErr = j.optString("error_description").ifBlank { j.optString("error", "HTTP ${r.code}") }
                                    }
                                }
                            }.onFailure { tokErr = it.message ?: "Token exchange error" }
                            if (accessTok.isBlank()) return@run JSONObject().put("ok", false).put("error", tokErr.ifBlank { "Google token exchange failed." })
                            var email = ""
                            runCatching {
                                val uReq = Request.Builder().url("https://openidconnect.googleapis.com/v1/userinfo").addHeader("Authorization", "Bearer $accessTok").build()
                                fastHttp.newCall(uReq).execute().use { ur ->
                                    if (ur.isSuccessful) email = JSONObject(ur.body?.string().orEmpty()).optString("email")
                                }
                            }
                            briefChatBridge.saveGoogleOAuthTokens(source, accessTok, refreshTok, expiresIn, email, scopes)
                        }
                        resolveJsCall(callId, out)
                    }
                    return
                } else if (source == "gmail") {
                    resolveJsCall(callId, JSONObject().put("ok", false).put("needsOAuthOrImap", true).put("error", "Google OAuth client ID is not configured in this build. Enter your Gmail App Password below."))
                    return
                }
            }
            if (source == "googleCalendar") {
                runOnUiThread {
                    if (briefChatBridge.hasCalendarPermission()) {
                        resolveJsCall(callId, JSONObject().put("ok", true).put("status", briefChatBridge.getPublicStatus()))
                    } else {
                        androidx.core.app.ActivityCompat.requestPermissions(
                            this@MainActivity,
                            arrayOf(android.Manifest.permission.READ_CALENDAR, android.Manifest.permission.WRITE_CALENDAR),
                            1004
                        )
                        resolveJsCall(callId, JSONObject().put("ok", true).put("requested", true).put("status", briefChatBridge.getPublicStatus()))
                    }
                }
                return
            }
            if (source == "sms") {
                runOnUiThread {
                    if (briefChatBridge.hasSmsPermission()) {
                        resolveJsCall(callId, JSONObject().put("ok", true).put("status", briefChatBridge.getPublicStatus()))
                    } else {
                        androidx.core.app.ActivityCompat.requestPermissions(
                            this@MainActivity,
                            arrayOf(android.Manifest.permission.READ_SMS),
                            1005
                        )
                        resolveJsCall(callId, JSONObject().put("ok", true).put("requested", true).put("status", briefChatBridge.getPublicStatus()))
                    }
                }
                return
            }
            if (source == "notifications" || source == "whatsapp") {
                runOnUiThread {
                    if (mode == "open" || briefChatBridge.isNotifListenerEnabled()) {
                        briefChatBridge.openWhatsAppApp()
                        resolveJsCall(callId, JSONObject().put("ok", true).put("openedWhatsApp", true).put("status", briefChatBridge.getPublicStatus()))
                    } else {
                        runCatching {
                            startActivity(Intent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                        }
                        resolveJsCall(callId, JSONObject().put("ok", true).put("openedSettings", true).put("status", briefChatBridge.getPublicStatus()))
                    }
                }
                return
            }
            resolveJsCall(callId, JSONObject().put("ok", false).put("error", "Unsupported Android source: $source"))
        }

        @JavascriptInterface
        fun mcStop(): String {
            minecraftBridge.stop()
            emitJsEvent(
                "mc:progress",
                JSONObject().put("phase", "stopped").put("sent", 0).put("total", 0).put("failed", 0).put("message", "Stopped by user.")
            )
            return JSONObject().put("ok", true).toString()
        }

        @JavascriptInterface
        fun mcBuildAsync(callId: String, payloadJson: String) {
            val payload = runCatching { JSONObject(payloadJson) }.getOrElse { JSONObject() }
            val prompt = payload.optString("prompt").trim()
            val reqModel = payload.optString("model").trim()
            val reqEffort = payload.optString("effort", "low").trim().lowercase()
            val thinkingLvl = when (reqEffort) {
                "medium" -> ThinkingLevel.MEDIUM
                "high" -> ThinkingLevel.HIGH
                "extra" -> ThinkingLevel.EXTRA
                "ultra" -> ThinkingLevel.ULTRA
                else -> ThinkingLevel.LOW
            }
            if (prompt.isEmpty()) {
                resolveJsCall(callId, JSONObject().put("ok", false).put("error", "Enter what you want to build first."))
                return
            }
            if (Regex("^/?(?:connect|wsserver)\\b", RegexOption.IGNORE_CASE).containsMatchIn(prompt)) {
                val port = runCatching { minecraftBridge.startServer(19131) }.getOrDefault(19131)
                val cmdText = "/connect 127.0.0.1:$port"
                runOnUiThread {
                    runCatching {
                        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                        cm?.setPrimaryClip(ClipData.newPlainText("Minecraft Connect", cmdText))
                    }
                }
                resolveJsCall(
                    callId,
                    JSONObject()
                        .put("ok", true)
                        .put("infoOnly", true)
                        .put("message", "No need to type /connect here — Brief copies $cmdText automatically! Just describe what to build (e.g. \"Build the Eiffel Tower\").")
                )
                return
            }
            if (!minecraftBridge.running.compareAndSet(false, true)) {
                resolveJsCall(callId, JSONObject().put("ok", false).put("error", "A build is already running."))
                return
            }
            lifecycleScope.launch {
                val outObj = withContext(Dispatchers.IO) {
                    try {
                        val prov = vault.getActiveProvider()
                        val safeKey = vault.getKey(prov).orEmpty().trim()
                        val port = minecraftBridge.startServer(19131)
                        val detectedPocketVer = runCatching {
                            packageManager.getPackageInfo("com.mojang.minecraftpe", 0)?.versionName.orEmpty()
                        }.getOrDefault("")
                        val cmdText = "/connect 127.0.0.1:$port"
                        if (safeKey.isEmpty()) {
                            JSONObject().put("ok", false).put("error", "Add an API key in Settings before building.")
                        } else {
                            if (!minecraftBridge.isPaired()) {
                                runOnUiThread {
                                    runCatching {
                                        val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                                        cm?.setPrimaryClip(ClipData.newPlainText("Minecraft Connect", cmdText))
                                    }
                                    runCatching {
                                        val mcIntent = packageManager.getLaunchIntentForPackage("com.mojang.minecraftpe")
                                        if (mcIntent != null) startActivity(mcIntent)
                                    }
                                }
                                emitJsEvent(
                                    "mc:progress",
                                    JSONObject().put("phase", "launching").put("sent", 10).put("total", 100).put("failed", 0)
                                        .put("message", "Opening Minecraft Pocket Edition ($cmdText copied to clipboard)…")
                                )
                                for (w in 1..35) {
                                    if (minecraftBridge.isPaired() || !minecraftBridge.running.get()) break
                                    delay(1000L)
                                }
                            }
                            if (!minecraftBridge.isPaired()) {
                                JSONObject().put("ok", false).put("error", "Paste $cmdText (already copied!) into Minecraft Pocket chat with Cheats ON, then tap Build.")
                            } else {
                                val chosenModel = minecraftBridge.resolveBuilderModel(prov, reqModel)
                                emitJsEvent(
                                    "mc:progress",
                                    JSONObject().put("phase", "researching").put("sent", 15).put("total", 100).put("failed", 0)
                                        .put("message", "Searching web & studying reference photos…")
                                )
                                val cleanSubject = minecraftBridge.extractBuildSubject(prompt)
                                val webData = if (cleanSubject.length >= 2) {
                                    runCatching { runMultiSourceLiveSearch(cleanSubject) }.getOrNull()
                                } else null
                                val tutorialData = if (cleanSubject.length >= 2) {
                                    runCatching { runMultiSourceLiveSearch("$cleanSubject minecraft build tutorial") }.getOrNull()
                                } else null
                                var refNotes = ""
                                var refJpegBase64: String? = null
                                val userAtts = payload.optJSONArray("attachments")
                                if (userAtts != null) {
                                    for (ai in 0 until userAtts.length()) {
                                        val ao = userAtts.optJSONObject(ai) ?: continue
                                        val du = ao.optString("dataUrl").trim()
                                        val b64 = ao.optString("base64").trim()
                                        val mime = ao.optString("mime").ifBlank { ao.optString("mimeType") }.trim()
                                        if (du.contains("base64,")) {
                                            refJpegBase64 = du.substringAfter("base64,").trim().ifBlank { null }
                                            break
                                        } else if (b64.isNotEmpty() && (mime.startsWith("image/") || ao.optString("kind") == "image")) {
                                            refJpegBase64 = b64
                                            break
                                        }
                                    }
                                }
                                val notes = mutableListOf<String>()
                                val badResRe = Regex("\\b(?:coffee\\s*machine|espresso|cappuccino|latte|x-?ray|radiograph|mri\\s*scan|skeleton|skull|anatomy|film|movie|novel|amazon\\.com|ebay\\.com|pinterest\\.com)\\b", RegexOption.IGNORE_CASE)
                                val nonWiki = mutableListOf<JSONObject>()
                                val wikiList = mutableListOf<JSONObject>()
                                val proofSources = JSONArray()
                                val proofPhotos = JSONArray()
                                val seenUrls = mutableSetOf<String>()
                                for (bundle in listOfNotNull(webData, tutorialData)) {
                                    val srcArr = bundle.optJSONArray("sources")
                                    if (srcArr != null) {
                                        for (si in 0 until minOf(4, srcArr.length())) {
                                            val item = srcArr.optJSONObject(si) ?: continue
                                            val t = item.optString("title").trim()
                                            val s = item.optString("snippet").trim()
                                            val u = item.optString("url").trim()
                                            val d = item.optString("domain").trim()
                                            if (badResRe.containsMatchIn("$t $s $u") && !badResRe.containsMatchIn(prompt)) continue
                                            if (t.isNotEmpty() || s.isNotEmpty()) notes.add("$t: ${s.take(220)}")
                                            if (u.isNotEmpty() && seenUrls.add(u)) {
                                                val obj = JSONObject().put("title", t.ifEmpty { cleanSubject }).put("url", u).put("domain", d)
                                                if (d.contains("wikipedia.org", ignoreCase = true)) wikiList.add(obj) else nonWiki.add(obj)
                                            }
                                        }
                                    }
                                    val imgArr = bundle.optJSONArray("images")
                                    if (imgArr != null && imgArr.length() > 0) {
                                        val firstImg = imgArr.optString(0)
                                        if (firstImg.contains("base64,")) {
                                            proofPhotos.put(JSONObject().put("url", "").put("dataUrl", firstImg))
                                            if (refJpegBase64 == null) {
                                                refJpegBase64 = firstImg.substringAfter("base64,").trim().ifBlank { null }
                                            }
                                        }
                                    }
                                }
                                val mergedSources = (nonWiki + wikiList.take(1)).take(6)
                                mergedSources.forEach { proofSources.put(it) }
                                emitJsEvent(
                                    "mc:progress",
                                    JSONObject().put("phase", "researching").put("sent", 18).put("total", 100).put("failed", 0)
                                        .put("message", "Researched ${proofSources.length()} guide(s) for \"$cleanSubject\"")
                                        .put("research", JSONObject().put("query", cleanSubject).put("sources", proofSources).put("photoPreviews", proofPhotos))
                                )
                                refNotes = notes.distinct().joinToString("\n").take(1400)
                                emitJsEvent(
                                    "mc:progress",
                                    JSONObject().put("phase", "generating").put("sent", 25).put("total", 100).put("failed", 0)
                                        .put("message", if (refJpegBase64 != null) "Studying reference photo & designing build with $chosenModel…" else "Designing Pocket build with $chosenModel…")
                                )
                                val sysPrompt = minecraftBridge.buildPocketSystemPrompt()
                                val enrichedPrompt = if (refNotes.isNotBlank() || refJpegBase64 != null) {
                                    "$prompt\n\nArchitectural reference:\n$refNotes\nStudy the reference photo carefully and replicate its shape, levels, proportions, interiors, and colors in Minecraft commands."
                                } else prompt
                                val turns = listOf(ConversationTurn(role = "user", text = enrichedPrompt, imageBase64 = refJpegBase64))
                                var genRes = aiClient.generate(prov, safeKey, chosenModel, thinkingLvl, sysPrompt, turns, JSONArray())
                                var cmds = minecraftBridge.validateCommands(genRes.text).toMutableList()
                                var passes = 1
                                if (cmds.isEmpty()) {
                                    val retryTurns = listOf(ConversationTurn(role = "user", text = "Return ONLY executable Bedrock /fill and /setblock lines (no markdown, no explanations) for: $prompt"))
                                    genRes = aiClient.generate(prov, safeKey, chosenModel, ThinkingLevel.LOW, sysPrompt, retryTurns, JSONArray())
                                    cmds = minecraftBridge.validateCommands(genRes.text).toMutableList()
                                }
                                if (cmds.isNotEmpty() && (reqEffort == "high" || reqEffort == "extra" || reqEffort == "ultra")) {
                                    emitJsEvent(
                                        "mc:progress",
                                        JSONObject().put("phase", "generating").put("sent", 55).put("total", 100).put("failed", 0)
                                            .put("message", "Pass 2/2: Furnishing interiors, staircases & lighting details…")
                                    )
                                    val intTurns = listOf(ConversationTurn(role = "user", text = "ADDITIVE INTERIOR & DETAIL PASS for \"$prompt\". Existing commands placed shell:\n${cmds.take(40).joinToString("\n")}\nOutput ONLY additional /setblock and /fill commands adding interior floors, lighting, furniture, staircases, redstone, and trim WITHOUT overwriting walls."))
                                    val intRes = runCatching { aiClient.generate(prov, safeKey, chosenModel, thinkingLvl, sysPrompt, intTurns, JSONArray()) }.getOrNull()
                                    val intCmds = if (intRes != null) minecraftBridge.validateCommands(intRes.text) else emptyList()
                                    if (intCmds.isNotEmpty()) {
                                        cmds.addAll(intCmds)
                                        passes = 2
                                    }
                                }
                                if (cmds.isEmpty()) {
                                    JSONObject().put("ok", false).put("error", "Model returned no valid Minecraft commands.")
                                } else {
                                    emitJsEvent(
                                        "mc:progress",
                                        JSONObject().put("phase", "building").put("sent", 0).put("total", cmds.size).put("failed", 0)
                                            .put("message", "Building ${cmds.size} commands in Minecraft Pocket…")
                                    )
                                    val execRes = minecraftBridge.runCommands(cmds) { done, tot, fail ->
                                        emitJsEvent(
                                            "mc:progress",
                                            JSONObject().put("phase", "building").put("sent", done).put("total", tot).put("failed", fail)
                                                .put("message", "Sent $done / $tot commands ($fail failed)")
                                        )
                                    }
                                    var repaired = 0
                                    if (execRes.failures.isNotEmpty() && minecraftBridge.running.get()) {
                                        emitJsEvent(
                                            "mc:progress",
                                            JSONObject().put("phase", "repairing").put("sent", execRes.completed - execRes.failedCount).put("total", cmds.size).put("failed", execRes.failedCount)
                                                .put("message", "Repairing ${execRes.failures.size} failed command(s)…")
                                        )
                                        val sample = execRes.failures.take(40).joinToString("\n") { "${it.command} # ${it.statusMessage}" }
                                        val fixTurns = listOf(ConversationTurn(role = "user", text = "Fix ONLY these failed Bedrock commands for \"$prompt\":\n$sample"))
                                        val fixRes = runCatching {
                                            aiClient.generate(prov, safeKey, chosenModel, thinkingLvl, sysPrompt, fixTurns, JSONArray())
                                        }.getOrNull()
                                        val fixCmds = if (fixRes != null) minecraftBridge.validateCommands(fixRes.text) else emptyList()
                                        if (fixCmds.isNotEmpty() && minecraftBridge.running.get()) {
                                            val r2 = minecraftBridge.runCommands(fixCmds) { _, _, _ -> }
                                            repaired = r2.completed - r2.failedCount
                                        }
                                    }
                                    val okCount = maxOf(0, (execRes.completed - execRes.failedCount) + repaired)
                                    emitJsEvent(
                                        "mc:progress",
                                        JSONObject().put("phase", "done").put("sent", cmds.size).put("total", cmds.size).put("failed", execRes.failedCount)
                                            .put("message", "Done! Executed $okCount commands in Minecraft Pocket.")
                                    )
                                    JSONObject()
                                        .put("ok", true)
                                        .put("model", chosenModel)
                                        .put("edition", "pocket")
                                        .put("totalCommands", cmds.size)
                                        .put("executed", okCount)
                                        .put("failed", execRes.failedCount)
                                        .put("repaired", repaired)
                                        .put("passes", passes)
                                        .put("photoCount", if (refJpegBase64 != null) 1 else 0)
                                }
                            }
                        }
                    } catch (e: Exception) {
                        val msg = e.message ?: "Pocket build failed"
                        emitJsEvent("mc:progress", JSONObject().put("phase", "error").put("sent", 0).put("total", 0).put("failed", 1).put("message", msg))
                        JSONObject().put("ok", false).put("error", msg)
                    } finally {
                        minecraftBridge.running.set(false)
                    }
                }
                resolveJsCall(callId, outObj)
            }
        }

        @JavascriptInterface
        fun mcPreviewAsync(callId: String, payloadJson: String) {
            val payload = runCatching { JSONObject(payloadJson) }.getOrElse { JSONObject() }
            val prompt = payload.optString("prompt").trim()
            val reqModel = payload.optString("model").trim()
            val reqEffort = payload.optString("effort", "low").trim().lowercase()
            val feedback = payload.optString("feedback").trim()
            val thinkingLvl = when (reqEffort) {
                "medium" -> ThinkingLevel.MEDIUM
                "high", "extra", "ultra" -> ThinkingLevel.HIGH
                else -> ThinkingLevel.LOW
            }
            if (!minecraftBridge.running.compareAndSet(false, true)) {
                resolveJsCall(callId, JSONObject().put("ok", false).put("error", "A build is already running."))
                return
            }
            lifecycleScope.launch {
                val outObj = withContext(Dispatchers.IO) {
                    try {
                        val prov = vault.getActiveProvider()
                        val safeKey = vault.getKey(prov).orEmpty().trim()
                        if (safeKey.isEmpty()) JSONObject().put("ok", false).put("error", "Add an API key in Settings first.")
                        else {
                            val chosenModel = minecraftBridge.resolveBuilderModel(prov, reqModel)
                            val sysPrompt = minecraftBridge.buildPocketSystemPrompt()
                            val cleanSub = minecraftBridge.extractBuildSubject(prompt)
                            val webData = if (cleanSub.length >= 2) runCatching { runMultiSourceLiveSearch(cleanSub) }.getOrNull() else null
                            var refJpeg: String? = null
                            val userAtts = payload.optJSONArray("attachments")
                            if (userAtts != null) {
                                for (ai in 0 until userAtts.length()) {
                                    val ao = userAtts.optJSONObject(ai) ?: continue
                                    val du = ao.optString("dataUrl").trim()
                                    val b64 = ao.optString("base64").trim()
                                    if (du.contains("base64,")) { refJpeg = du.substringAfter("base64,").trim().ifBlank { null }; break }
                                    else if (b64.isNotEmpty() && ao.optString("kind") == "image") { refJpeg = b64; break }
                                }
                            }
                            val webNote = webData?.optJSONArray("sources")?.optJSONObject(0)?.optString("snippet").orEmpty().take(400)
                            val fullPrompt = listOfNotNull(prompt, if (feedback.isNotBlank()) "USER FEEDBACK: $feedback" else null, if (webNote.isNotBlank()) "Architectural Reference: $webNote" else null).joinToString("\n\n")
                            val genRes = aiClient.generate(prov, safeKey, chosenModel, thinkingLvl, sysPrompt, listOf(ConversationTurn(role = "user", text = fullPrompt, imageBase64 = refJpeg)), JSONArray())
                            val cmds = minecraftBridge.validateCommands(genRes.text)
                            if (cmds.isEmpty()) JSONObject().put("ok", false).put("error", "Model returned zero valid build commands.")
                            else {
                                val cmdArr = JSONArray().apply { cmds.forEach { put(it) } }
                                val voxels = minecraftBridge.commandsToVoxelsJson(cmds)
                                val vCount = voxels.optJSONArray("data")?.length() ?: 0
                                val summary = "Built ${cleanSub.ifBlank { "3D Structure" }} ($vCount blocks across ${cmds.size} commands)."
                                JSONObject().put("ok", true).put("model", chosenModel).put("commands", cmdArr).put("voxels", voxels).put("summary", summary).put("passes", 1)
                            }
                        }
                    } catch (e: Exception) {
                        JSONObject().put("ok", false).put("error", e.message ?: "Workspace preview failed")
                    } finally {
                        minecraftBridge.running.set(false)
                    }
                }
                resolveJsCall(callId, outObj)
            }
        }

        @JavascriptInterface
        fun mcExportAsync(callId: String, payloadJson: String) {
            val payload = runCatching { JSONObject(payloadJson) }.getOrElse { JSONObject() }
            val cmdArr = payload.optJSONArray("commands") ?: JSONArray()
            val cmds = (0 until cmdArr.length()).mapNotNull { cmdArr.optString(it).takeIf { s -> s.isNotBlank() } }
            if (cmds.isEmpty()) {
                resolveJsCall(callId, JSONObject().put("ok", false).put("error", "Nothing in Workspace to export."))
                return
            }
            if (!minecraftBridge.running.compareAndSet(false, true)) {
                resolveJsCall(callId, JSONObject().put("ok", false).put("error", "Busy — wait a moment."))
                return
            }
            lifecycleScope.launch {
                val outObj = withContext(Dispatchers.IO) {
                    try {
                        val port = minecraftBridge.startServer(19131)
                        val detectedPocketVer = runCatching {
                            packageManager.getPackageInfo("com.mojang.minecraftpe", 0)?.versionName.orEmpty()
                        }.getOrDefault("")
                        val cmdText = "/connect 127.0.0.1:$port"
                        if (!minecraftBridge.isPaired()) {
                            runOnUiThread {
                                runCatching {
                                    val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                                    cm?.setPrimaryClip(ClipData.newPlainText("Minecraft Connect", cmdText))
                                }
                                runCatching {
                                    val mcIntent = packageManager.getLaunchIntentForPackage("com.mojang.minecraftpe")
                                    if (mcIntent != null) startActivity(mcIntent)
                                }
                            }
                            for (w in 1..30) {
                                if (minecraftBridge.isPaired() || !minecraftBridge.running.get()) break
                                delay(1000L)
                            }
                        }
                        if (!minecraftBridge.isPaired()) JSONObject().put("ok", false).put("error", "Paste $cmdText into Minecraft Pocket chat with Cheats ON, then tap Export.")
                        else {
                            val execRes = minecraftBridge.runCommands(cmds) { done, tot, fail ->
                                emitJsEvent("mc:progress", JSONObject().put("phase", "building").put("sent", done).put("total", tot).put("failed", fail))
                            }
                            val okCount = maxOf(0, execRes.completed - execRes.failedCount)
                            JSONObject().put("ok", true).put("executed", okCount).put("totalCommands", cmds.size).put("failed", execRes.failedCount)
                        }
                    } catch (e: Exception) {
                        JSONObject().put("ok", false).put("error", e.message ?: "Export failed")
                    } finally {
                        minecraftBridge.running.set(false)
                    }
                }
                resolveJsCall(callId, outObj)
            }
        }

        @JavascriptInterface
        fun writeClipboard(text: String): Boolean {
            return runCatching {
                val cm = getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return false
                cm.setPrimaryClip(ClipData.newPlainText("Brief", text))
                true
            }.getOrDefault(false)
        }

        @JavascriptInterface
        fun runLiveTurnAsync(callId: String, payloadJson: String) {
            val payload = runCatching { JSONObject(payloadJson) }.getOrElse { JSONObject() }
            val transcript = payload.optString("transcript").trim()
            val historyArr = payload.optJSONArray("history") ?: JSONArray()
            var frameBase64 = payload.optString("frameBase64")
            val frameMime = payload.optString("frameMime", "image/jpeg")
            val sourceKind = payload.optString("sourceKind", "").lowercase()
            if (transcript.isBlank() && frameBase64.isBlank()) {
                resolveJsCall(callId, JSONObject().put("ok", false).put("error", "Nothing heard yet."))
                return
            }

            lifecycleScope.launch {
                val resObj = withContext(Dispatchers.IO) {
                    if (frameBase64.isBlank() && (sourceKind == "desktop" || sourceKind == "screen")) {
                        val snap = runCatching { BriefAccessibilityService.instance?.captureLiveVisionFrame(settleMaxMs = 240L) }.getOrNull()
                        if (snap != null && snap.calibratedAiBase64.isNotBlank()) {
                            frameBase64 = snap.calibratedAiBase64
                        }
                    }
                    val sysPrompt = buildString {
                        append("You are Brief — a razor-sharp, warm, deeply helpful real-time Live Mode voice and vision companion.\n")
                        append("Give direct, insightful, genuinely useful answers in 1 to 2 crisp spoken sentences unless more detail is explicitly asked. NEVER open with filler like \"Oh, you mean that\", \"Oh, you mean...\", \"Based on my search\", \"According to my search\", \"I am speaking to you right now\", or \"What is on your mind today?\" — jump straight into the real answer. Use ZERO markdown characters (*, #, $, backticks) so text sounds natural out loud.\n")
                        append("Always reply in the EXACT language the user spoke (English, Arabic, Turkish, Spanish, Portuguese, French, Hindi, etc.).\n")
                        if (frameBase64.isNotBlank()) {
                            append("A live camera or screen frame is attached inside Brief. MANDATORY HIGHLIGHT RULE: Whenever the user asks where something is, asks which item/button to use, asks to find/locate/point/highlight/show/spot an object or UI element, or asks what something in view is, you MUST append at the very end using precise 0-1000 grid coordinates (0=top/left, 500=center, 1000=bottom/right):\n")
                            append("[[HIGHLIGHT:{\"label\":\"item name\",\"ymin\":120,\"xmin\":220,\"ymax\":480,\"xmax\":540,\"shape\":\"oval\"}]]\n")
                            append("Use \"shape\":\"rect\" for on-screen buttons, menus, icons, or windows, and \"shape\":\"oval\" for physical camera objects. Center tightly on the exact target so the white highlight cutout illuminates only that target against a faded gray surround.\n")
                        }
                        append("RESEARCH RULE: If the question asks for specific facts you are not 100% certain about (hotline numbers, prices, live events, unknown terms), reply ONLY with [[SEARCH:concise query]] so Brief can research live immediately.\n")
                        append("CONTROL RULE: If the user asks you to control their PC/phone, do work for them, take the lead, navigate/open apps or websites, click/type, or complete a real task (e.g. 'please work', 'can you please take the lead', 'take the lead', 'can you do the work', 'can you control it', 'take over'), give a short warm spoken reply letting them know you are ready once they approve the permission prompt, and append [[CONTROL:concise actionable task description]] at the very end.")
                    }

                    fun executeLiveCall(promptTxt: String): Pair<String, String> {
                        val gemKey = vault.getKey(ProviderId.GEMINI)
                        val activeProv = vault.getActiveProvider()
                        val activeKey = vault.getKey(activeProv)
                        fun callActiveNonGemini(): Pair<String, String>? {
                            val safeActiveKey = activeKey?.trim().orEmpty()
                            if (safeActiveKey.isEmpty() || activeProv == ProviderId.GEMINI) return null
                            val turns = mutableListOf<ConversationTurn>()
                            val startIdx = maxOf(0, historyArr.length() - 10)
                            for (i in startIdx until historyArr.length()) {
                                val h = historyArr.optJSONObject(i) ?: continue
                                val txt = h.optString("text")
                                if (txt.isBlank()) continue
                                turns.add(ConversationTurn(role = if (h.optString("role") == "assistant") "model" else "user", text = txt))
                            }
                            turns.add(ConversationTurn(role = "user", text = promptTxt, imageBase64 = frameBase64.ifBlank { null }))
                            val r = runCatching {
                                aiClient.generate(activeProv, safeActiveKey, vault.getActiveModel(activeProv), ThinkingLevel.LOW, sysPrompt, turns, JSONArray())
                            }.getOrNull()
                            if (r != null && r.text.isNotBlank()) return r.text to vault.getActiveModel(activeProv)
                            return null
                        }
                        // Respect user's selected Claude/OpenAI/OpenRouter provider FIRST when active!
                        if (activeProv != ProviderId.GEMINI) {
                            callActiveNonGemini()?.let { return it }
                        }
                        if (!gemKey.isNullOrBlank()) {
                            val trimmedGem = gemKey.trim()
                            val isVertex = trimmedGem.startsWith("AQ.", ignoreCase = true)
                            val contents = JSONArray()
                            val startIdx = maxOf(0, historyArr.length() - 10)
                            for (i in startIdx until historyArr.length()) {
                                val h = historyArr.optJSONObject(i) ?: continue
                                val txt = h.optString("text")
                                if (txt.isBlank()) continue
                                val role = if (h.optString("role") == "assistant") "model" else "user"
                                contents.put(JSONObject().put("role", role).put("parts", JSONArray().put(JSONObject().put("text", txt.take(1200)))))
                            }
                            val userParts = JSONArray().put(JSONObject().put("text", promptTxt.ifBlank { "What do you see right now?" }))
                            if (frameBase64.isNotBlank()) {
                                userParts.put(JSONObject().put("inlineData", JSONObject().put("mimeType", frameMime).put("data", frameBase64)))
                            }
                            contents.put(JSONObject().put("role", "user").put("parts", userParts))

                            val needsDeepVision = frameBase64.isNotBlank()
                            // Try fast guaranteed live models FIRST (zero wasted 404 round-trips!)
                            for (mId in listOf("gemini-2.5-flash-lite", "gemini-2.5-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite-preview")) {
                                fun postOnce(withThinking: Boolean): Pair<Int, String> {
                                    val genCfg = JSONObject().put("temperature", 0.42).put("maxOutputTokens", if (needsDeepVision) 380 else 200)
                                    if (withThinking) {
                                        if (mId.contains("3.")) {
                                            genCfg.put("thinkingConfig", JSONObject().put("thinkingLevel", "LOW"))
                                        } else if (mId.contains("2.5")) {
                                            genCfg.put("thinkingConfig", JSONObject().put("thinkingBudget", 0))
                                        }
                                    }
                                    val bodyStr = JSONObject()
                                        .put("systemInstruction", JSONObject().put("parts", JSONArray().put(JSONObject().put("text", sysPrompt))))
                                        .put("contents", contents)
                                        .put("generationConfig", genCfg)
                                        .toString()
                                    val primaryUrl = "https://generativelanguage.googleapis.com/v1beta/models/$mId:generateContent"
                                    val req = Request.Builder()
                                        .url(primaryUrl)
                                        .header("x-goog-api-key", trimmedGem)
                                        .post(bodyStr.toRequestBody("application/json; charset=utf-8".toMediaType()))
                                        .build()
                                    val c = fastHttp.newCall(req)
                                    liveActiveCall = c
                                    var code = 0
                                    var bodyTxt = ""
                                    var ok = false
                                    runCatching {
                                        c.execute().use { resp ->
                                            code = resp.code
                                            bodyTxt = resp.body?.string().orEmpty()
                                            ok = resp.isSuccessful
                                        }
                                    }
                                    if (!ok && isVertex && (code == 403 || code == 404 || code == 400)) {
                                        val vxUrl = "https://aiplatform.googleapis.com/v1/publishers/google/models/$mId:generateContent"
                                        val vxReq = Request.Builder()
                                            .url(vxUrl)
                                            .header("x-goog-api-key", trimmedGem)
                                            .post(bodyStr.toRequestBody("application/json; charset=utf-8".toMediaType()))
                                            .build()
                                        runCatching {
                                            updateHttp.newCall(vxReq).execute().use { vResp ->
                                                if (vResp.isSuccessful) {
                                                    code = vResp.code
                                                    bodyTxt = vResp.body?.string().orEmpty()
                                                    ok = true
                                                }
                                            }
                                        }
                                    }
                                    return (if (ok) 200 else code) to bodyTxt
                                }
                                var (code, txtBody) = postOnce(true)
                                if (code == 400 && txtBody.contains("thinking", ignoreCase = true)) {
                                    val retry = postOnce(false)
                                    code = retry.first
                                    txtBody = retry.second
                                }
                                if (code == 200) {
                                    val j = runCatching { JSONObject(txtBody) }.getOrNull()
                                    val parts = j?.optJSONArray("candidates")?.optJSONObject(0)?.optJSONObject("content")?.optJSONArray("parts")
                                    if (parts != null) {
                                        val out = StringBuilder()
                                        for (pi in 0 until parts.length()) {
                                            val po = parts.optJSONObject(pi) ?: continue
                                            if (!po.optBoolean("thought", false)) {
                                                out.append(po.optString("text"))
                                            }
                                        }
                                        return out.toString() to mId
                                    }
                                }
                                if (code == 400 || code == 403 || code == 404) continue
                            }
                        }

                        if (!activeKey.isNullOrBlank()) {
                            val turns = mutableListOf<ConversationTurn>()
                            val startIdx = maxOf(0, historyArr.length() - 10)
                            for (i in startIdx until historyArr.length()) {
                                val h = historyArr.optJSONObject(i) ?: continue
                                val txt = h.optString("text")
                                if (txt.isBlank()) continue
                                turns.add(ConversationTurn(role = if (h.optString("role") == "assistant") "model" else "user", text = txt))
                            }
                            turns.add(ConversationTurn(role = "user", text = promptTxt, imageBase64 = frameBase64.ifBlank { null }))
                            val r = aiClient.generate(activeProv, activeKey, vault.getActiveModel(activeProv), ThinkingLevel.MEDIUM, sysPrompt, turns, JSONArray())
                            return r.text to vault.getActiveModel(activeProv)
                        }
                        throw RuntimeException("Add an API key in Settings to use Live Mode.")
                    }

                    runCatching {
                        var researched = false
                        var searchQuery = ""
                        val sourcesArr = JSONArray()
                        val imagesArr = JSONArray()

                        var (rawReply, usedModel) = executeLiveCall(transcript)
                        val searchM = Regex("\\[\\[SEARCH:\\s*([^\\]]+)\\s*\\]\\]", RegexOption.IGNORE_CASE).find(rawReply)
                        if (searchM != null) {
                            researched = true
                            searchQuery = searchM.groupValues[1].trim().ifEmpty { transcript }
                            emitJsEvent("live:research", JSONObject().put("status", "searching").put("query", searchQuery).put("sources", JSONArray()).put("images", JSONArray()))

                            val searchBundle = runMultiSourceLiveSearch(searchQuery)
                            val foundSources = searchBundle.optJSONArray("sources") ?: JSONArray()
                            val foundImgs = searchBundle.optJSONArray("images") ?: JSONArray()
                            for (i in 0 until foundSources.length()) sourcesArr.put(foundSources.getJSONObject(i))
                            for (i in 0 until foundImgs.length()) imagesArr.put(foundImgs.getString(i))

                            emitJsEvent("live:research", JSONObject().put("status", "results").put("query", searchQuery).put("sources", sourcesArr).put("images", imagesArr))

                            val digest = StringBuilder()
                            for (i in 0 until sourcesArr.length()) {
                                val s = sourcesArr.getJSONObject(i)
                                digest.append("[${i + 1}] (${s.optString("domain")}) ${s.optString("title")}: ${s.optString("snippet")}\n")
                            }
                            val grounded = "Original user question: \"$transcript\"\nLive search query: \"$searchQuery\"\nVerified multi-source web results:\n$digest\nDo NOT say \"Oh, you mean that\", \"Oh yes\", or \"According to my search\". Deliver the verified, direct spoken answer immediately in 1 to 2 crisp natural sentences in the user's language with zero markdown."
                            val pair = executeLiveCall(grounded)
                            rawReply = pair.first
                            usedModel = pair.second
                            emitJsEvent("live:research", JSONObject().put("status", "done").put("query", searchQuery).put("sources", sourcesArr).put("images", imagesArr))
                        }

                        val (cleanTxt, hlObj) = extractLiveHighlight(rawReply)
                        val (finalTxt, controlTask) = extractLiveControlTask(cleanTxt)
                        val spoken = cleanLiveSpokenText(finalTxt)
                        JSONObject().apply {
                            put("ok", true)
                            put("text", finalTxt)
                            put("spokenText", spoken)
                            if (hlObj != null) put("highlight", hlObj)
                            if (controlTask.isNotBlank()) put("controlTask", controlTask)
                            put("researched", researched)
                            put("searchQuery", searchQuery)
                            put("sources", sourcesArr)
                            put("images", imagesArr)
                            put("model", usedModel)
                        }
                    }.getOrElse { err ->
                        JSONObject().put("ok", false).put("error", err.message ?: "Live turn failed")
                    }
                }
                resolveJsCall(callId, resObj)
            }
        }
    }

    private fun pcm24kToWavBytes(pcm: ByteArray, sampleRate: Int): ByteArray {
        val totalAudioLen = pcm.size
        val totalDataLen = totalAudioLen + 36
        val byteRate = sampleRate * 2
        val header = ByteArray(44)
        header[0] = 'R'.code.toByte(); header[1] = 'I'.code.toByte(); header[2] = 'F'.code.toByte(); header[3] = 'F'.code.toByte()
        header[4] = (totalDataLen and 0xff).toByte(); header[5] = ((totalDataLen shr 8) and 0xff).toByte(); header[6] = ((totalDataLen shr 16) and 0xff).toByte(); header[7] = ((totalDataLen shr 24) and 0xff).toByte()
        header[8] = 'W'.code.toByte(); header[9] = 'A'.code.toByte(); header[10] = 'V'.code.toByte(); header[11] = 'E'.code.toByte()
        header[12] = 'f'.code.toByte(); header[13] = 'm'.code.toByte(); header[14] = 't'.code.toByte(); header[15] = ' '.code.toByte()
        header[16] = 16; header[17] = 0; header[18] = 0; header[19] = 0
        header[20] = 1; header[21] = 0; header[22] = 1; header[23] = 0
        header[24] = (sampleRate and 0xff).toByte(); header[25] = ((sampleRate shr 8) and 0xff).toByte(); header[26] = ((sampleRate shr 16) and 0xff).toByte(); header[27] = ((sampleRate shr 24) and 0xff).toByte()
        header[28] = (byteRate and 0xff).toByte(); header[29] = ((byteRate shr 8) and 0xff).toByte(); header[30] = ((byteRate shr 16) and 0xff).toByte(); header[31] = ((byteRate shr 24) and 0xff).toByte()
        header[32] = 2; header[33] = 0; header[34] = 16; header[35] = 0
        header[36] = 'd'.code.toByte(); header[37] = 'a'.code.toByte(); header[38] = 't'.code.toByte(); header[39] = 'a'.code.toByte()
        header[40] = (totalAudioLen and 0xff).toByte(); header[41] = ((totalAudioLen shr 8) and 0xff).toByte(); header[42] = ((totalAudioLen shr 16) and 0xff).toByte(); header[43] = ((totalAudioLen shr 24) and 0xff).toByte()
        return header + pcm
    }

    private fun extractLiveHighlight(raw: String): Pair<String, JSONObject?> {
        val re = Regex("\\[\\[HIGHLIGHT:\\s*(\\{[\\s\\S]*?\\})\\s*\\]\\]", RegexOption.IGNORE_CASE)
        var hl: JSONObject? = null
        for (m in re.findAll(raw)) {
            runCatching {
                val o = JSONObject(m.groupValues[1])
                val ymin = o.optInt("ymin", -1).coerceIn(0, 990)
                val xmin = o.optInt("xmin", -1).coerceIn(0, 990)
                val ymax = o.optInt("ymax", ymin + 60).coerceIn(ymin + 15, 1000)
                val xmax = o.optInt("xmax", xmin + 60).coerceIn(xmin + 15, 1000)
                hl = JSONObject()
                    .put("label", o.optString("label", "Target").take(60))
                    .put("ymin", ymin).put("xmin", xmin).put("ymax", ymax).put("xmax", xmax)
                    .put("shape", if (o.optString("shape") == "rect") "rect" else "oval")
            }
        }
        return re.replace(raw, "").trim() to hl
    }

    private fun extractLiveControlTask(raw: String): Pair<String, String> {
        val re = Regex("\\[\\[CONTROL:\\s*([^\\]]+?)\\s*\\]\\]", RegexOption.IGNORE_CASE)
        var task = ""
        for (m in re.findAll(raw)) {
            val t = m.groupValues[1].trim()
            if (t.isNotBlank()) task = t
        }
        return re.replace(raw, "").trim() to task
    }

    private fun cleanLiveSpokenText(raw: String): String {
        return raw
            .replace(Regex("\\[\\[SEARCH:[\\s\\S]*?\\]\\]", RegexOption.IGNORE_CASE), "")
            .replace(Regex("\\[\\[CONTROL:[\\s\\S]*?\\]\\]", RegexOption.IGNORE_CASE), "")
            .replace(Regex("```[\\s\\S]*?```"), " ")
            .replace(Regex("[*_`#>~]+"), "")
            .replace(Regex("\\s+"), " ")
            .trim()
    }

    private fun runMultiSourceLiveSearch(query: String): JSONObject {
        val sources = JSONArray()
        val imgUrls = mutableListOf<String>()
        val enc = URLEncoder.encode(query, "UTF-8")

        // Wikipedia + thumbnail
        runCatching {
            val wReq = Request.Builder()
                .url("https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=$enc&gsrlimit=3&prop=extracts|pageimages|info&exintro=1&explaintext=1&exchars=240&piprop=thumbnail&pithumbsize=320&inprop=url&format=json")
                .build()
            updateHttp.newCall(wReq).execute().use { r ->
                if (r.isSuccessful) {
                    val pages = JSONObject(r.body?.string().orEmpty()).optJSONObject("query")?.optJSONObject("pages")
                    if (pages != null) {
                        for (k in pages.keys()) {
                            val p = pages.optJSONObject(k) ?: continue
                            val url = p.optString("fullurl")
                            val thumb = p.optJSONObject("thumbnail")?.optString("source").orEmpty()
                            if (thumb.startsWith("http")) imgUrls.add(thumb)
                            sources.put(
                                JSONObject()
                                    .put("title", p.optString("title"))
                                    .put("url", url)
                                    .put("domain", "en.wikipedia.org")
                                    .put("engine", "wikipedia.org")
                                    .put("snippet", p.optString("extract"))
                                    .put("favicon", "https://www.google.com/s2/favicons?sz=32&domain=en.wikipedia.org")
                            )
                        }
                    }
                }
            }
        }

        // Google News RSS multi-domain live search
        runCatching {
            val gReq = Request.Builder()
                .url("https://news.google.com/rss/search?q=$enc&hl=en-US&gl=US&ceid=US:en")
                .header("User-Agent", "Mozilla/5.0")
                .build()
            updateHttp.newCall(gReq).execute().use { r ->
                if (r.isSuccessful) {
                    val xml = r.body?.string().orEmpty()
                    val itemRe = Regex("<item>([\\s\\S]*?)</item>")
                    for (m in itemRe.findAll(xml).take(3)) {
                        val blk = m.groupValues[1]
                        val title = Regex("<title>([\\s\\S]*?)</title>").find(blk)?.groupValues?.get(1)?.replace(Regex("<[^>]+>"), "")?.trim().orEmpty()
                        val rawUrl = Regex("<link>([\\s\\S]*?)</link>").find(blk)?.groupValues?.get(1)?.trim().orEmpty()
                        val srcUrl = Regex("<source[^>]+url=\"(https?://[^\"]+)\"").find(blk)?.groupValues?.get(1).orEmpty()
                        val dom = runCatching { Uri.parse(srcUrl.ifBlank { rawUrl }).host?.removePrefix("www.").orEmpty() }.getOrDefault("google.com")
                        if (title.isNotBlank() && rawUrl.startsWith("http")) {
                            sources.put(
                                JSONObject()
                                    .put("title", title)
                                    .put("url", rawUrl)
                                    .put("domain", dom)
                                    .put("engine", "google.com")
                                    .put("snippet", "")
                                    .put("favicon", "https://www.google.com/s2/favicons?sz=32&domain=$dom")
                            )
                        }
                    }
                }
            }
        }

        // Bing News RSS multi-domain fallback
        runCatching {
            val bReq = Request.Builder()
                .url("https://www.bing.com/news/search?q=$enc&format=rss")
                .header("User-Agent", "Mozilla/5.0")
                .build()
            updateHttp.newCall(bReq).execute().use { r ->
                if (r.isSuccessful) {
                    val xml = r.body?.string().orEmpty()
                    val itemRe = Regex("<item>([\\s\\S]*?)</item>")
                    for (m in itemRe.findAll(xml).take(3)) {
                        val blk = m.groupValues[1]
                        val title = Regex("<title>([\\s\\S]*?)</title>").find(blk)?.groupValues?.get(1)?.replace(Regex("<[^>]+>"), "")?.trim().orEmpty()
                        val rawUrl = Regex("<link>([\\s\\S]*?)</link>").find(blk)?.groupValues?.get(1)?.trim().orEmpty()
                        val snip = Regex("<description>([\\s\\S]*?)</description>").find(blk)?.groupValues?.get(1)?.replace(Regex("<[^>]+>"), "")?.trim().orEmpty()
                        val dom = runCatching { Uri.parse(rawUrl).host?.removePrefix("www.").orEmpty() }.getOrDefault("bing.com")
                        if (title.isNotBlank() && rawUrl.startsWith("http")) {
                            sources.put(
                                JSONObject()
                                    .put("title", title)
                                    .put("url", rawUrl)
                                    .put("domain", dom)
                                    .put("engine", "bing.com")
                                    .put("snippet", snip)
                                    .put("favicon", "https://www.google.com/s2/favicons?sz=32&domain=$dom")
                            )
                        }
                    }
                }
            }
        }

        // Wikimedia Commons image search
        if (imgUrls.size < 3) {
            runCatching {
                val cReq = Request.Builder()
                    .url("https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrsearch=$enc&gsrlimit=3&prop=imageinfo&iiprop=url&iiurlwidth=320&format=json")
                    .build()
                updateHttp.newCall(cReq).execute().use { r ->
                    if (r.isSuccessful) {
                        val pages = JSONObject(r.body?.string().orEmpty()).optJSONObject("query")?.optJSONObject("pages")
                        if (pages != null) {
                            for (k in pages.keys()) {
                                val info = pages.optJSONObject(k)?.optJSONArray("imageinfo")?.optJSONObject(0)
                                val u = info?.optString("thumburl")?.ifBlank { info.optString("url") }.orEmpty()
                                if (u.startsWith("http") && imgUrls.size < 3) imgUrls.add(u)
                            }
                        }
                    }
                }
            }
        }

        val dataUris = JSONArray()
        for (iu in imgUrls.distinct().take(3)) {
            runCatching {
                updateHttp.newCall(Request.Builder().url(iu).build()).execute().use { r ->
                    val ct = r.header("Content-Type").orEmpty().substringBefore(";").trim()
                    val b = r.body?.bytes()
                    if (r.isSuccessful && ct.startsWith("image/") && b != null && b.size in 200..260000) {
                        dataUris.put("data:$ct;base64,${Base64.encodeToString(b, Base64.NO_WRAP)}")
                    }
                }
            }
        }
        return JSONObject().put("sources", sources).put("images", dataUris)
    }

    private suspend fun speakAndroidButteryTts(text: String, langHint: String): Boolean {
        val loc = when {
            Regex("[\\u0600-\\u06FF]").containsMatchIn(text) || langHint.startsWith("ar", true) -> Locale("ar")
            Regex("[\\u0900-\\u097F]").containsMatchIn(text) || langHint.startsWith("hi", true) -> Locale("hi", "IN")
            else -> Locale.UK
        }
        val done = CompletableDeferred<Boolean>()
        liveTtsDone = done
        val uttId = "brief_live_tts_" + System.currentTimeMillis()
        val startSpeak = { tts: TextToSpeech ->
            runCatching {
                tts.language = loc
                runCatching {
                    val voices = tts.voices?.filter { v ->
                        v.locale != null && v.locale.language.equals(loc.language, ignoreCase = true) && !v.name.contains("naayf", ignoreCase = true)
                    }.orEmpty()
                    val best = voices.sortedWith(
                        compareByDescending<android.speech.tts.Voice> { it.quality }
                            .thenBy { it.isNetworkConnectionRequired }
                            .thenByDescending {
                                val n = it.name.lowercase()
                                if (n.contains("iom") || n.contains("rjs") || n.contains("tpf") || n.contains("sfg") || n.contains("male") || n.contains("wavenet") || n.contains("neural") || n.contains("network")) 1 else 0
                            }
                            .thenBy { it.latency }
                    ).firstOrNull()
                    if (best != null) tts.voice = best
                }
                tts.setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build()
                )
                tts.setPitch(0.94f)
                tts.setSpeechRate(1.0f)
                tts.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                    override fun onStart(utteranceId: String?) {}
                    override fun onDone(utteranceId: String?) { done.complete(true) }
                    @Deprecated("Deprecated in Java")
                    override fun onError(utteranceId: String?) { done.complete(false) }
                    override fun onError(utteranceId: String?, errorCode: Int) { done.complete(false) }
                })
                val params = Bundle().apply {
                    putFloat(TextToSpeech.Engine.KEY_PARAM_VOLUME, 1.0f)
                    putInt(TextToSpeech.Engine.KEY_PARAM_STREAM, AudioManager.STREAM_MUSIC)
                }
                val res = tts.speak(text, TextToSpeech.QUEUE_FLUSH, params, uttId)
                if (res == TextToSpeech.ERROR) done.complete(false)
            }.onFailure { done.complete(false) }
        }
        runOnUiThread {
            val existing = androidTts
            if (existing == null) {
                androidTts = TextToSpeech(this@MainActivity) { status ->
                    if (status == TextToSpeech.SUCCESS) {
                        androidTts?.let { startSpeak(it) } ?: done.complete(false)
                    } else {
                        done.complete(false)
                    }
                }
            } else {
                startSpeak(existing)
            }
        }
        val ok = withTimeoutOrNull(45_000L) { done.await() } ?: false
        if (liveTtsDone === done) liveTtsDone = null
        return ok
    }

    private fun refreshSetupDialogUi() {
        val accOk = BriefAccessibilityService.isEnabled(this)
        val permsOk = OemCompatibilityHelper.hasCoreAppPermissions(this)
        val isAr = OemCompatibilityHelper.isArabicLocale()
        val needsUnGray = OemCompatibilityHelper.needsAndroid13RestrictedUnlock()
        setupDialog?.let { dlg ->
            dlg.findViewById<View>(R.id.rowSamsungAutoBlocker)?.visibility =
                if (OemCompatibilityHelper.isSamsung() && !accOk) View.VISIBLE else View.GONE
            dlg.findViewById<View>(R.id.rowStep2TriggerGray)?.visibility =
                if (needsUnGray) View.VISIBLE else View.GONE
            dlg.findViewById<View>(R.id.rowStep3UnlockDots)?.visibility =
                if (needsUnGray) View.VISIBLE else View.GONE

            if (isAr) {
                dlg.findViewById<TextView>(R.id.txtSetupHeaderTitle)?.text = "إعداد أذونات وتحكم Brief لأجهزة أندرويد"
                dlg.findViewById<TextView>(R.id.txtSetupHeaderSub)?.text = "يعمل على أجهزة Honor MagicOS وسامسونج وجميع هواتف وأجهزة أندرويد اللوحية."
                dlg.findViewById<TextView>(R.id.titleSamsungAutoBlocker)?.text = "خطوة سامسونج: إيقاف الحظر التلقائي (Auto Blocker)"
                dlg.findViewById<TextView>(R.id.titleStep1Perms)?.text = "١. منح أذونات التطبيق والعمل بالخلفية"
                dlg.findViewById<TextView>(R.id.titleStep2Trigger)?.text = "٢. اضغط الزر الرمادي مرة واحدة أولاً!"
                dlg.findViewById<TextView>(R.id.titleStep3Unlock)?.text = "٣. فك القفل من قائمة التطبيقات (⋮ أعلى اليسار)"
                dlg.findViewById<TextView>(R.id.titleStep4Enable)?.text = "٤. تفعيل تحكم Brief Assistant"
            }

            dlg.findViewById<TextView>(R.id.txtOverlayStatus)?.text = when {
                permsOk -> if (isAr) "تم منح الأذونات ✓ الإشعارات والعمل بالخلفية مفعّلة" else "Granted ✓ Notifications & Always-Run-In-Background active"
                isAr -> "يفتح نافذة أندرويد الرسمية للسماح بالإشعارات والعمل في الخلفية"
                else -> "Pops up official Android Notifications & Always-Run-In-Background permissions"
            }
            dlg.findViewById<TextView>(R.id.btnGrantOverlay)?.text = when {
                permsOk -> if (isAr) "تم ✓" else "Granted ✓"
                isAr -> "سماح"
                else -> "Allow"
            }

            dlg.findViewById<TextView>(R.id.txtTriggerGrayStatus)?.text = when {
                accOk -> if (isAr) "تم التجاوز ✓" else "Done ✓"
                isAr -> "افتح Brief Assistant ← اضغط الزر الرمادي مرة واحدة حتى تظهر (تم منع التطبيق من الوصول) ثم اضغط (إغلاق) وارجع هنا!"
                else -> "Tap Brief Assistant → tap the gray switch ONCE until 'App was denied access' pops up → tap Close & come back!"
            }
            dlg.findViewById<TextView>(R.id.btnTriggerGraySwitch)?.text = when {
                accOk -> "✓"
                isAr -> "اضغط ١×"
                else -> "Tap 1x"
            }

            dlg.findViewById<TextView>(R.id.txtScreenCapStatus)?.text = when {
                accOk -> if (isAr) "تم فك القفل الرمادي ✓" else "Unlocked ✓ Gray switch restriction cleared"
                isAr -> "اختر Brief من قائمة التطبيقات ← اضغط النقاط الثلاث (⋮) أعلى اليسار ← (السماح بالإعدادات المقيدة)!"
                else -> "Tap 'Brief' in Apps list → tap top corner ⋮ (or bottom on Xiaomi) → 'Allow restricted settings'!"
            }
            dlg.findViewById<TextView>(R.id.btnGrantScreenCap)?.text = when {
                accOk -> "✓"
                isAr -> "فك القفل ⋮"
                else -> "Unlock ⋮"
            }

            dlg.findViewById<TextView>(R.id.txtAccessibilityStatus)?.text = when {
                accOk -> if (isAr) "مفعّل ✓ المؤشرات واللمس والتحكم الكامل جاهز!" else "Active ✓ Floating cursors, touch & screen control enabled!"
                isAr -> "الآن الزر لم يعد رمادياً! افتح وفعّل Brief Assistant (ON)"
                else -> "Switch is now UN-GRAYED! Tap here & toggle Brief Assistant ON"
            }
            dlg.findViewById<TextView>(R.id.btnGrantAccessibility)?.text = when {
                accOk -> if (isAr) "مفعّل ✓" else "Active ✓"
                isAr -> "تفعيل"
                else -> "Turn ON"
            }
        }
    }

    private fun showNativePhoneSetupDialog() {
        if (setupDialog?.isShowing == true) return
        val view = LayoutInflater.from(this).inflate(R.layout.dialog_setup, null)
        val dlg = AlertDialog.Builder(this)
            .setView(view)
            .create()
        setupDialog = dlg

        var selectedProv = vault.getActiveProvider()
        val tabs = mapOf(
            ProviderId.GEMINI to view.findViewById<TextView>(R.id.tabProvGemini),
            ProviderId.OPENAI to view.findViewById<TextView>(R.id.tabProvOpenAi),
            ProviderId.ANTHROPIC to view.findViewById<TextView>(R.id.tabProvClaude),
            ProviderId.OPENROUTER to view.findViewById<TextView>(R.id.tabProvOpenRouter)
        )
        val txtKeyStatus = view.findViewById<TextView>(R.id.txtKeyStatus)
        val inputApiKey = view.findViewById<EditText>(R.id.inputApiKey)

        fun paintTabs() {
            for ((p, tv) in tabs) {
                val active = (p == selectedProv)
                tv.background = GradientDrawable().apply {
                    setColor(if (active) p.accentColorHex.toInt() else 0xFF191F30.toInt())
                    cornerRadius = 999f
                }
                val savedMark = if (vault.hasKey(p)) " ✓" else ""
                tv.text = p.displayName + savedMark
                tv.setTextColor(if (active) 0xFFFFFFFF.toInt() else 0xFF94A3B8.toInt())
            }
            txtKeyStatus.text = if (vault.hasKey(selectedProv)) {
                "Encrypted key saved for ${selectedProv.displayName}."
            } else {
                "Paste your ${selectedProv.displayName} API key above."
            }
        }
        paintTabs()

        for ((p, tv) in tabs) {
            tv.setOnClickListener {
                selectedProv = p
                if (vault.hasKey(p)) {
                    vault.setActiveProvider(p)
                }
                paintTabs()
            }
        }

        view.findViewById<TextView>(R.id.btnVerifySaveKey).setOnClickListener {
            val rawKey = inputApiKey.text.toString().trim()
            if (rawKey.isEmpty()) {
                txtKeyStatus.text = "Please paste an API key first."
                return@setOnClickListener
            }
            val detected = ProviderId.detectFromKey(rawKey)
            selectedProv = detected
            paintTabs()
            txtKeyStatus.text = "Verifying ${detected.displayName} key…"
            lifecycleScope.launch {
                val (ok, msg) = withContext(Dispatchers.IO) { aiClient.validateAndSetup(detected, rawKey) }
                if (ok) {
                    vault.saveKey(detected, rawKey)
                    inputApiKey.setText("")
                    paintTabs()
                    txtKeyStatus.text = msg
                    emitJsEvent("models:updated", buildBundleObject())
                } else {
                    txtKeyStatus.text = msg
                }
            }
        }

        view.findViewById<TextView>(R.id.btnSaveNameOnly).setOnClickListener {
            vault.clearKey(selectedProv)
            paintTabs()
            txtKeyStatus.text = "Cleared ${selectedProv.displayName} key."
        }

        view.findViewById<TextView>(R.id.btnSamsungAutoBlocker)?.setOnClickListener {
            OemCompatibilityHelper.openOemStep1SettingsSafe(this)
        }

        view.findViewById<TextView>(R.id.btnGrantOverlay).setOnClickListener {
            OemCompatibilityHelper.requestNativeControlPermissions(this)
        }

        view.findViewById<TextView>(R.id.btnTriggerGraySwitch)?.setOnClickListener {
            OemCompatibilityHelper.openAccessibilityTriggerStep(this)
        }

        view.findViewById<TextView>(R.id.btnGrantScreenCap).setOnClickListener {
            OemCompatibilityHelper.openAppsListForRestrictedUnlock(this)
        }

        view.findViewById<TextView>(R.id.btnGrantAccessibility).setOnClickListener {
            OemCompatibilityHelper.openAccessibilitySettingsSafe(this)
        }

        view.findViewById<TextView>(R.id.txtSamsungHelp).apply {
            text = OemCompatibilityHelper.getZeroRootSetupGuide(this@MainActivity)
            setOnClickListener {
                OemCompatibilityHelper.openAppsListForRestrictedUnlock(this@MainActivity)
            }
        }

        view.findViewById<TextView>(R.id.btnCloseSetup).setOnClickListener {
            dlg.dismiss()
        }

        dlg.setOnDismissListener {
            if (setupDialog === dlg) setupDialog = null
        }
        dlg.show()
        refreshSetupDialogUi()
    }
}
