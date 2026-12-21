package io.github.amidrent.fpmi

import android.annotation.SuppressLint
import android.content.Intent
import android.os.Bundle
import android.os.SystemClock
import android.view.Gravity
import android.webkit.WebSettings
import android.webkit.WebView
import android.widget.FrameLayout
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.getcapacitor.BridgeActivity
import com.getcapacitor.CapConfig
import com.getcapacitor.Plugin
import com.getcapacitor.annotation.CapacitorPlugin
import io.github.amidrent.fpmi.ota.AssetClient
import io.github.amidrent.fpmi.ota.BootSession
import io.github.amidrent.fpmi.ota.BundleMeta
import io.github.amidrent.fpmi.ota.Download
import io.github.amidrent.fpmi.ota.Endpoints
import io.github.amidrent.fpmi.ota.SlotStore
import io.github.amidrent.fpmi.ota.SlotWebView
import io.github.amidrent.fpmi.ota.syncDirectory
import io.github.amidrent.fpmi.reminders.ReminderRuntime
import io.github.amidrent.fpmi.widget.WidgetUpdates
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import com.getcapacitor.android.R as CapR

// Replace Capacitor's JS-settable asset and file roots, including persistServerBasePath.
@CapacitorPlugin(name = "WebView")
class LockedWebViewPlugin : Plugin()

class MainActivity : BridgeActivity() {
    private companion object {
        val io = Executors.newSingleThreadScheduledExecutor()
        val downloads = Executors.newSingleThreadExecutor()
    }

    @Volatile internal var session: BootSession? = null
        private set
    @Volatile private var foreground = false
    private var rescued = false
    private val today = AtomicBoolean()

    // The target is the only accepted launcher input. No URLs, extras or
    // arbitrary preference overrides reach Capacitor, even on a warm launch.
    private fun targetsToday(source: Intent) = runCatching {
        source.getStringExtra("fpmi_target") == "today"
    }.getOrDefault(false)

    internal fun hasToday() = today.get()
    internal fun takeToday() = today.getAndSet(false)

    override fun setContentView(layoutResID: Int) {
        if (layoutResID != CapR.layout.capacitor_bridge_layout_main) return super.setContentView(layoutResID)
        super.setContentView(FrameLayout(this).apply {
            addView(SlotWebView(this@MainActivity).apply {
                id = CapR.id.webview
                isSaveFromParentEnabled = false
            })
        })
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        today.set(targetsToday(intent) || savedInstanceState?.getBoolean("pending-today") == true)
        ReminderRuntime.observe(applicationContext)
        intent = Intent(this, MainActivity::class.java)
        config = CapConfig.loadDefault(this)
        rescued = savedInstanceState?.getBoolean("ota-rescued") == true
        super.onCreate(savedInstanceState)
        if (bridge == null) diagnostic(getString(R.string.webview_required, config.minWebViewVersion))
    }

    override fun onSaveInstanceState(outState: Bundle) {
        outState.putBoolean("ota-rescued", rescued)
        outState.putBoolean("pending-today", today.get())
        super.onSaveInstanceState(outState)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(Intent(this, MainActivity::class.java))
        if (!targetsToday(intent)) return
        today.set(true)
        // Wake an existing listener. If hydration hasn't finished, takeTarget
        // will still consume the pending target on the first subscription.
        bridge?.triggerWindowJSEvent("fpmi-target")
    }

    private fun diagnostic(message: String = "Не удалось открыть локальное расписание. Переустановите приложение.") {
        setContentView(TextView(this).apply {
            text = message
            textSize = 18f
            gravity = Gravity.CENTER
            val inset = (32 * resources.displayMetrics.density).toInt()
            setPadding(inset, inset, inset, inset)
        })
    }

    @SuppressLint("DiscouragedApi") // The optional resource is intentionally absent in unsigned/disabled builds.
    private fun pinnedKey(): ByteArray? {
        val id = resources.getIdentifier("ota_public_key", "raw", packageName)
        return if (id == 0) null else resources.openRawResource(id).use { it.readBytes() }
    }

    @Suppress("DEPRECATION") // versionCode is bounded to 999999999; works on API 24.
    private fun prepare() {
        try {
            val apk = packageManager.getPackageInfo(packageName, 0)
            val embedded = assets.open("public/bundle-meta.json").use(BundleMeta::read)
            require(embedded.minNativeVersion == apk.versionName && embedded.bundleVersion == apk.versionCode * 1000L)
            val endpoints = assets.open("public/native-endpoints.json").use(Endpoints::read)
            val boot = try {
                val store = SlotStore.open(filesDir, embedded, endpoints.manifests, pinnedKey(), ::syncDirectory)
                BootSession(embedded, store, rescued, SystemClock::elapsedRealtime)
            } catch (_: Exception) {
                // Missing/corrupt trust material or unreadable journal: APK only,
                // never reconstruct a high-water mark by enumerating slots.
                BootSession(embedded, null, true, SystemClock::elapsedRealtime)
            }
            runOnUiThread {
                if (isDestroyed || isFinishing) return@runOnUiThread
                session = boot
                bridge.setWebViewClient(AssetClient(bridge, boot.tree, endpoints, reload = { recover(boot, reload = true) }) {
                    io.execute { if (boot.crash()) recover(boot) }
                })
                boot.navigate()
                io.schedule({ if (boot.timeout()) recover(boot) }, BootSession.WATCHDOG_MS, TimeUnit.MILLISECONDS)
                (bridge.webView as SlotWebView).navigate()
            }
        } catch (_: Exception) {
            runOnUiThread { if (!isDestroyed) diagnostic() }
        }
    }

    private fun recover(boot: BootSession, reload: Boolean = false) = runOnUiThread {
        if (session !== boot || isDestroyed || isFinishing) return@runOnUiThread
        session = null
        // A reload is not proof of a healthy foreground. Leave any trial or
        // early-crash marker for the replacement instance to reconcile.
        if (reload) io.execute { boot.close() }
        if (rescued || (!reload && boot.tree == null)) diagnostic() else {
            rescued = true
            recreate() // A fresh Bridge, WebView and plugin. No same-launch retry.
        }
    }

    internal fun confirmed(boot: BootSession) {
        io.schedule({ runCatching { boot.markHealthy() } }, BootSession.HEALTHY_MS, TimeUnit.MILLISECONDS)
        if (!foreground) io.execute { runCatching { boot.markHealthy(background = true) } }
        checkUpdates(boot, manual = false) {}
    }

    internal fun checkUpdates(boot: BootSession, manual: Boolean, reply: (String) -> Unit) {
        io.execute {
            try { boot.checkUpdates(manual, System.currentTimeMillis(), downloads, Download(), reply) }
            catch (_: Exception) { reply("error") }
        }
    }

    override fun onStart() {
        super.onStart()
        foreground = true
        WidgetUpdates.request(this)
        session?.let { boot -> io.execute {
            if (boot.timeout()) recover(boot)
            else if (boot.canWrite()) checkUpdates(boot, manual = false) {}
        } }
    }

    override fun onResume() {
        super.onResume()
        ReminderRuntime.resume(applicationContext)
        bridge?.triggerWindowJSEvent("fpmi-resume")
    }

    override fun onStop() {
        foreground = false
        session?.let { boot -> io.execute { runCatching { boot.markHealthy(background = true) } } }
        super.onStop()
    }

    override fun onDestroy() {
        session?.let { boot -> io.execute { boot.close() } }
        session = null
        super.onDestroy()
    }

    override fun load() {
        val version = runCatching { WebViewCompat.getCurrentWebViewPackage(this)?.versionName }.getOrNull()
        if (!supportsWebView(version, config.minWebViewVersion) || config.isLoggingEnabled || config.isUsingLegacyBridge ||
            !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT) ||
            !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return
        registerPlugin(LockedWebViewPlugin::class.java)
        registerPlugin(FpmiBridgePlugin::class.java)
        super.load()
        if (bridge.allowedOriginRules != setOf("https://localhost")) return diagnostic()
        WebView.setWebContentsDebuggingEnabled(false)
        // No Java-interface fallback if Capacitor couldn't register the
        // origin-bound, main-frame-only WebMessageListener.
        bridge.webView.removeJavascriptInterface("androidBridge")
        bridge.webView.settings.apply {
            allowFileAccess = false
            allowContentAccess = false
            javaScriptCanOpenWindowsAutomatically = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            cacheMode = WebSettings.LOAD_NO_CACHE
        }
        io.execute { prepare() }
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (session == null) {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                    return
                }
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
