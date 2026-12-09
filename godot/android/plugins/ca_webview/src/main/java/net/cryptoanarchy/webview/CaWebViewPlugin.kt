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

import android.content.Context
import android.content.Intent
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
                // Attach to the activity's root content view so it floats over
                // the Godot GLSurfaceView. decorView's content frame is reliable
                // across Godot editor templates.
                val root = act.findViewById<ViewGroup>(android.R.id.content)
                root.addView(wv)
                webView = wv
                Log.i(TAG, "WebView attached, loading $url")
            }
            lastUrl = url
            webView?.loadUrl(url)
        }
        return true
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
