package io.github.amidrent.fpmi

import android.content.Intent
import android.os.Bundle
import android.view.Gravity
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.webkit.WebViewCompat
import com.getcapacitor.BridgeActivity
import com.getcapacitor.BridgeWebViewClient
import com.getcapacitor.CapConfig
import com.getcapacitor.Plugin
import com.getcapacitor.annotation.CapacitorPlugin

// Capacitor 8 registers the built-in WebView plugin before app plugins. Replace
// its JS-settable asset and file roots; this APK only serves packaged assets.
@CapacitorPlugin(name = "WebView")
class LockedWebViewPlugin : Plugin()

class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        // No deep links or Cordova preference overrides from launcher extras.
        intent = Intent(this, MainActivity::class.java)
        config = CapConfig.loadDefault(this)
        super.onCreate(savedInstanceState)
        // Also covers WebView inflation failure (missing/disabled provider).
        if (bridge == null) {
            setContentView(TextView(this).apply {
                text = getString(R.string.webview_required, config.minWebViewVersion)
                textSize = 18f
                gravity = Gravity.CENTER
                val inset = (32 * resources.displayMetrics.density).toInt()
                setPadding(inset, inset, inset, inset)
            })
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(Intent(this, MainActivity::class.java))
    }

    override fun load() {
        val version = runCatching { WebViewCompat.getCurrentWebViewPackage(this)?.versionName }.getOrNull()
        if (!supportsWebView(version, config.minWebViewVersion)) return
        registerPlugin(LockedWebViewPlugin::class.java)
        // Capacitor's verbose dispatch log includes all method arguments. Fail
        // closed if a build accidentally enables it, even on a debug device.
        if (!config.isLoggingEnabled) registerPlugin(FpmiBridgePlugin::class.java)
        super.load()
        bridge.webView.settings.apply {
            allowFileAccess = false
            allowContentAccess = false
            javaScriptCanOpenWindowsAutomatically = false
        }
        bridge.setWebViewClient(object : BridgeWebViewClient(bridge) {
            // External links go through the explicit, allowlisted plugin only.
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) =
                request.url.toString() != "https://localhost/"

            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                if (request.url.path?.startsWith("/_capacitor_") == true) {
                    return WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden", emptyMap(), null)
                }
                return super.shouldInterceptRequest(view, request)
            }
        })
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                bridge.eval("window.dispatchEvent(new Event('fpmi-back', {cancelable:true}))") { unhandled ->
                    if (unhandled != "false" && !isDestroyed) {
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                        isEnabled = true
                    }
                }
            }
        })
    }
}
