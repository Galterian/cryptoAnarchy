package net.cryptoanarchy.webview

// Godot 4 Android plugin: overlays an Android WebView on the Godot activity so
// the phone shows the same web UI as the desktop (web/index.html + app.js)
// served by the embedded cryptoAnarchy node at http://127.0.0.1:<port>/.
// Adapted from chaosD6's WebViewHud plugin (own package and singleton).
//
// GDScript surface:
//   CaWebView.showFullScreen(url: String) — attach a full-screen WebView over
//     the Godot view and load `url`. A second call reuses the view and reloads.
//   CaWebView.hide()                     — detach and destroy it.
//   CaWebView.setBackgroundTransparent(flag: Boolean)
//
// Signals: page_loaded(url:String), load_error(code:int, description:String)

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.webkit.GeolocationPermissions
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.graphics.Color
import android.util.Log
import android.view.ViewGroup
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import org.godotengine.godot.Godot
import org.godotengine.godot.plugin.GodotPlugin
import org.godotengine.godot.plugin.SignalInfo
import org.godotengine.godot.plugin.UsedByGodot

class CaWebViewPlugin(godot: Godot) : GodotPlugin(godot) {
    companion object {
        private const val TAG = "CaWebView"
    }

    override fun getPluginName() = "CaWebView"

    override fun getPluginSignals(): MutableSet<SignalInfo> = mutableSetOf(
        SignalInfo("page_loaded", String::class.java),
        SignalInfo("load_error", Integer::class.java, String::class.java),
    )

    private var webView: WebView? = null
    // the page asked for the camera (scanning a QR, user 2026-12-11: "camera: permission denied") before Android granted it
    private var pendingCamera: PermissionRequest? = null
    private val CAMERA_REQ = 7461
    // the page asked where the phone is (the first start, user 2026-12-14: "allow the location service to get his region")
    private var pendingGeo: Pair<String?, GeolocationPermissions.Callback?>? = null
    private val GEO_REQ = 7462
    private var lastUrl: String? = null   // reloaded into a fresh WebView if the renderer dies

    @UsedByGodot
    fun showFullScreen(url: String): Boolean {
        val act = activity ?: return false
        act.runOnUiThread {
            if (webView == null) {
                val wv = WebView(act).apply {
                    layoutParams = ViewGroup.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT,
                    )
                    settings.apply {
                        javaScriptEnabled = true
                        domStorageEnabled = true
                        // Needed so the browser UI's XHR/fetch to /status, /data/*,
                        // and WebSocket upgrade to ws://127.0.0.1:<port>/ succeed.
                        allowFileAccess = true
                        allowContentAccess = true
                        // The UI scrolls a lot (market, wallet, chains) — keep
                        // overview mode off so the layout isn't zoomed out.
                        useWideViewPort = false
                        loadWithOverviewMode = false
                        mediaPlaybackRequiresUserGesture = false
                        setGeolocationEnabled(true)
                        cacheMode = WebSettings.LOAD_DEFAULT
                        // Mixed-content allowed for 127.0.0.1 (never used for
                        // remote hosts — see network_security_config).
                        mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
                    }
                    // Report page loads and errors back to GDScript so autoloads
                    // can decide what to show while the node is still booting.
                    webViewClient = object : WebViewClient() {
                        // The UI is the embedded node's page (127.0.0.1). A top-level jump anywhere else (the ↗
                        // Radicle Explorer links) opens in the phone's browser; framing other sites crashed the
                        // WebView renderer in chaosD6 (SIGTRAP in Compositor).
                        override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                            val u = request?.url ?: return false
                            if (request.isForMainFrame != true) return false
                            val host = u.host ?: ""
                            if ((u.scheme != "http" && u.scheme != "https") || host == "127.0.0.1" || host == "localhost") return false
                            try {
                                act.startActivity(Intent(Intent.ACTION_VIEW, u).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                            } catch (e: Exception) {
                                Log.w(TAG, "no browser for $u: ${e.message}")
                            }
                            return true
                        }
                        override fun onPageFinished(view: WebView?, loadedUrl: String?) {
                            emitSignal("page_loaded", loadedUrl ?: "")
                        }
                        override fun onReceivedError(view: WebView?, request: WebResourceRequest?, error: WebResourceError?) {
                            val code = error?.errorCode ?: -1
                            val desc = error?.description?.toString() ?: ""
                            // Only surface the main-frame failure; subresources are noisy.
                            if (request?.isForMainFrame == true) {
                                emitSignal("load_error", code, desc)
                            }
                        }
                        // The WebView renderer died (chaosD6 saw it OOM-killed on a Redmi).
                        // Unhandled, Chromium aborts the whole app ("Render process's crash wasn't
                        // handled by all associated webviews"), taking Godot and the embedded node
                        // with it. Drop the dead view and attach a fresh one on the same URL; the
                        // node keeps running and the page reloads from it.
                        override fun onRenderProcessGone(view: WebView?, detail: android.webkit.RenderProcessGoneDetail?): Boolean {
                            Log.w(TAG, "WebView renderer gone (crashed=${detail?.didCrash()}, priority=${detail?.rendererPriorityAtExit()}); recreating")
                            if (view != null && view === webView) {
                                (view.parent as? ViewGroup)?.removeView(view)
                                view.destroy()
                                webView = null
                                val again = lastUrl
                                if (again != null) act.window.decorView.postDelayed({ if (webView == null) showFullScreen(again) }, 1000)
                            }
                            return true
                        }
                    }
                }
                // Keep the page clear of the status and navigation bars (user 2026-12-11: the bottom navigation was
                // hidden until scrolled): the WebView is inset by them, so the page's fixed bottom bar is on screen.
                wv.setOnApplyWindowInsetsListener { v, insets ->
                    val (top, bottom) = if (Build.VERSION.SDK_INT >= 30) {
                        val b = insets.getInsets(android.view.WindowInsets.Type.systemBars() or android.view.WindowInsets.Type.ime())
                        b.top to b.bottom
                    } else {
                        @Suppress("DEPRECATION") (insets.systemWindowInsetTop to insets.systemWindowInsetBottom)
                    }
                    val lp = v.layoutParams as? ViewGroup.MarginLayoutParams
                    if (lp != null && (lp.topMargin != top || lp.bottomMargin != bottom)) { lp.setMargins(0, top, 0, bottom); v.layoutParams = lp }
                    insets
                }
                // The camera for the page's QR scanner (getUserMedia): granted here once Android has granted it to the app.
                wv.webChromeClient = object : WebChromeClient() {
                    override fun onPermissionRequest(request: PermissionRequest) {
                        act.runOnUiThread {
                            if (!request.resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) { request.deny(); return@runOnUiThread }
                            if (act.checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                                request.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))
                            } else {
                                pendingCamera?.deny()
                                pendingCamera = request
                                act.requestPermissions(arrayOf(Manifest.permission.CAMERA), CAMERA_REQ)
                            }
                        }
                    }
                    override fun onPermissionRequestCanceled(request: PermissionRequest) {
                        if (pendingCamera === request) pendingCamera = null
                    }
                    // navigator.geolocation: allowed for the page once Android allows the app (coarse is enough for a region)
                    override fun onGeolocationPermissionsShowPrompt(origin: String?, callback: GeolocationPermissions.Callback?) {
                        act.runOnUiThread {
                            val has = act.checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
                                act.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                            if (has) { callback?.invoke(origin, true, false); return@runOnUiThread }
                            pendingGeo?.let { (o, c) -> c?.invoke(o, false, false) }
                            pendingGeo = origin to callback
                            act.requestPermissions(arrayOf(Manifest.permission.ACCESS_COARSE_LOCATION, Manifest.permission.ACCESS_FINE_LOCATION), GEO_REQ)
                        }
                    }
                }
                // Attach to the activity's root content view so it floats over
                // the Godot GLSurfaceView. decorView's content frame is reliable
                // across Godot editor templates.
                val root = act.findViewById<ViewGroup>(android.R.id.content)
                root.addView(wv)
                wv.requestApplyInsets()
                webView = wv
                Log.i(TAG, "WebView attached, loading $url")
            }
            lastUrl = url
            webView?.loadUrl(url)
        }
        return true
    }

    // Android's answer to the camera request: grant or deny what the page asked for
    override fun onMainRequestPermissionsResult(requestCode: Int, permissions: Array<String?>?, grantResults: IntArray?) {
        if (requestCode == GEO_REQ) {
            val (origin, cb) = pendingGeo ?: return
            pendingGeo = null
            val ok = grantResults?.any { it == PackageManager.PERMISSION_GRANTED } == true
            activity?.runOnUiThread { cb?.invoke(origin, ok, false) }
            return
        }
        if (requestCode != CAMERA_REQ) return
        val req = pendingCamera ?: return
        pendingCamera = null
        val ok = grantResults?.isNotEmpty() == true && grantResults[0] == PackageManager.PERMISSION_GRANTED
        activity?.runOnUiThread { if (ok) req.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) else req.deny() }
    }

    @UsedByGodot
    fun hide(): Boolean {
        val act = activity ?: return false
        act.runOnUiThread {
            val wv = webView
            if (wv != null) {
                (wv.parent as? ViewGroup)?.removeView(wv)
                wv.destroy()
                webView = null
            }
        }
        return true
    }

    @UsedByGodot
    fun setBackgroundTransparent(flag: Boolean) {
        val act = activity ?: return
        act.runOnUiThread {
            webView?.setBackgroundColor(if (flag) Color.TRANSPARENT else Color.WHITE)
        }
    }

    @UsedByGodot
    fun reload() {
        val act = activity ?: return
        act.runOnUiThread { webView?.reload() }
    }

    @UsedByGodot
    fun isAttached(): Boolean = webView != null
}
