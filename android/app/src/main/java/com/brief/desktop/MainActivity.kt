package com.brief.desktop

import android.annotation.SuppressLint
import android.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.print.PrintAttributes
import android.print.PrintManager
import android.provider.Settings
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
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
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.ByteArrayInputStream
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
    private var pendingWebAudioRequest: PermissionRequest? = null
    private val updateHttp: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(120, TimeUnit.SECONDS)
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
                textZoom = 86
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
                        if (appOrigin && request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) {
                            if (ContextCompat.checkSelfPermission(this@MainActivity, android.Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                                request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
                            } else {
                                pendingWebAudioRequest = request
                                androidx.core.app.ActivityCompat.requestPermissions(
                                    this@MainActivity,
                                    arrayOf(android.Manifest.permission.RECORD_AUDIO),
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
                        host == "api.github.com" -> (path == "/repos/albrhe1466-dotcom/Brief/releases/tags/v2.1.9-beta" || path == "/repos/albrhe1466-dotcom/Brief/releases/latest")
                        host == "fonts.googleapis.com" || host == "fonts.gstatic.com" -> true
                        host == "www.google.com" || host == "icons.duckduckgo.com" || host.endsWith(".gstatic.com") -> true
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
        setContentView(webView)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = false
            isAppearanceLightNavigationBars = false
        }
        ViewCompat.setOnApplyWindowInsetsListener(webView) { v, windowInsets ->
            val barsAndCutout = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            val ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime())
            val bottomInset = maxOf(barsAndCutout.bottom, ime.bottom)
            v.setPadding(barsAndCutout.left, barsAndCutout.top, barsAndCutout.right, bottomInset)
            WindowInsetsCompat.CONSUMED
        }
        ViewCompat.requestApplyInsets(webView)
        webView.clearCache(true)
        webView.loadUrl("https://appassets.androidplatform.net/assets/app.html?v=235")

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
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == 1002) {
            val granted = grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED
            pendingWebAudioRequest?.let { req ->
                pendingWebAudioRequest = null
                if (granted) req.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) else req.deny()
            }
            emitJsEvent("voice:permission", JSONObject().put("granted", granted))
        }
        refreshSetupDialogUi()
        emitJsEvent("models:updated", buildBundleObject())
    }

    override fun onDestroy() {
        runCatching { speechRecognizer?.destroy() }
        speechRecognizer = null
        super.onDestroy()
    }

    override fun onResume() {
        super.onResume()
        refreshSetupDialogUi()
        emitJsEvent("models:updated", buildBundleObject())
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
        val actualVersionName = pkgInfo?.versionName ?: "2.1.9-beta"
        val actualBuildCode = if (pkgInfo != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            pkgInfo.longVersionCode.toInt()
        } else {
            @Suppress("DEPRECATION")
            pkgInfo?.versionCode ?: 235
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
        fun switchKeySlotJson(providerWire: String): String {
            val p = ProviderId.fromWire(providerWire)
            vault.setActiveProvider(p)
            return buildBundleObject().toString()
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
                            .url("https://api.github.com/repos/albrhe1466-dotcom/Brief/releases/tags/v2.1.9-beta")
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
            val safeVer = versionTag.replace(Regex("[^a-zA-Z0-9._-]"), "").removePrefix("v").ifEmpty { "2.1.9-beta" }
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

                    // A new cycle gets its own id. Late callbacks from the recognizer we just
                    // replaced must never stop a newer live dictation session.
                    fun startRecognizerCycle() {
                        if (!voiceMemoKeepListening) return
                        val cycle = ++voiceMemoCycle
                        try {
                            speechRecognizer?.destroy()
                            val rec = SpeechRecognizer.createSpeechRecognizer(this@MainActivity)
                            speechRecognizer = rec
                            rec.setRecognitionListener(object : RecognitionListener {
                                override fun onReadyForSpeech(params: Bundle?) {
                                    if (cycle != voiceMemoCycle || !voiceMemoKeepListening) return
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
                                        // stopListening can finish with an error instead of onResults;
                                        // notify the web UI so it does not discard already-live words.
                                        emitJsEvent("voice:result", JSONObject().put("ok", false).put("errorCode", error).put("stopped", true))
                                        return
                                    }

                                    val naturalPause = error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT ||
                                        error == SpeechRecognizer.ERROR_NO_MATCH
                                    val transientFailure = error == SpeechRecognizer.ERROR_AUDIO ||
                                        error == SpeechRecognizer.ERROR_NETWORK ||
                                        error == SpeechRecognizer.ERROR_NETWORK_TIMEOUT ||
                                        error == SpeechRecognizer.ERROR_SERVER ||
                                        error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY ||
                                        error == SpeechRecognizer.ERROR_CLIENT
                                    if (naturalPause || (transientFailure && transientRetryCount < 4)) {
                                        if (transientFailure) transientRetryCount += 1 else transientRetryCount = 0
                                        val delayMs = if (naturalPause) 40L else (220L * transientRetryCount)
                                        emitJsEvent("voice:state", JSONObject()
                                            .put("state", if (naturalPause) "listening" else "reconnecting")
                                            .put("retry", transientRetryCount))
                                        webView.postDelayed({ startRecognizerCycle() }, delayMs)
                                        return
                                    }

                                    voiceMemoKeepListening = false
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
                                        webView.postDelayed({ startRecognizerCycle() }, 35L)
                                    } else {
                                        emitJsEvent("voice:result", JSONObject().put("ok", txt.isNotEmpty()).put("text", txt))
                                    }
                                }
                                override fun onEvent(eventType: Int, params: Bundle?) {}
                            })
                            val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                                putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                                val speechLanguage = languageTag.trim().takeIf { it.matches(Regex("[A-Za-z]{2,3}([-_][A-Za-z0-9]{2,8})*")) } ?: "en-US"
                                putExtra(RecognizerIntent.EXTRA_LANGUAGE, speechLanguage.replace('_', '-'))
                                putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, speechLanguage.replace('_', '-'))
                                putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                                putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 3)
                                putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 4500L)
                                putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 3200L)
                            }
                            rec.startListening(intent)
                        } catch (e: Exception) {
                            voiceMemoKeepListening = false
                            emitJsEvent("voice:result", JSONObject().put("ok", false).put("error", e.message ?: "Recognizer error"))
                        }
                    }
                    startRecognizerCycle()
                } catch (e: Exception) {
                    voiceMemoKeepListening = false
                    emitJsEvent("voice:result", JSONObject().put("ok", false).put("error", e.message ?: "Recognizer error"))
                }
            }
            return JSONObject().put("ok", true).toString()
        }

        @JavascriptInterface
        fun stopNativeVoiceMemoJson(cancel: Boolean): String {
            voiceMemoKeepListening = false
            runOnUiThread {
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
                    agent.runUserMessage(
                        prompt = lastPrompt,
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
