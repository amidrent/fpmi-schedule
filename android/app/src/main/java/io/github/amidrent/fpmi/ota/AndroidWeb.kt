package io.github.amidrent.fpmi.ota

import android.content.Context
import android.system.Os
import android.system.OsConstants
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import com.getcapacitor.Bridge
import com.getcapacitor.BridgeWebViewClient
import com.getcapacitor.CapacitorWebView
import java.io.File
import java.io.IOException
import java.util.concurrent.atomic.AtomicBoolean

private const val ENTRY = "https://localhost/"

// Bridge constructs its default client and calls loadUrl *inside* create().
// Suppress that initial navigation, not just subsequent requests. Capacitor's
// document-start script still runs in the one HTTPS document we allow.
internal class SlotWebView(context: Context) : CapacitorWebView(context, null) {
    override fun loadUrl(url: String) = Unit
    fun navigate() = super.loadUrl(ENTRY)
}

internal fun syncDirectory(directory: File) {
    // O_DIRECTORY is hidden in the public Android SDK stubs; verify via fstat after O_NOFOLLOW.
    val fd = Os.open(directory.path, OsConstants.O_RDONLY or OsConstants.O_NOFOLLOW, 0)
    try {
        check(OsConstants.S_ISDIR(Os.fstat(fd).st_mode)) { "Expected directory" }
        Os.fsync(fd)
    } finally { Os.close(fd) }
}

internal class AssetClient(
    bridge: Bridge,
    private val tree: WebTree?,
    private val endpoints: Endpoints,
    private val reload: () -> Unit,
    private val rendererGone: () -> Unit,
) : BridgeWebViewClient(bridge) {
    private val assets = bridge.context.assets
    private val opened = AtomicBoolean()
    private val headers = mapOf(
        "Content-Security-Policy" to endpoints.csp, "Cache-Control" to "no-store, max-age=0",
        "X-Content-Type-Options" to "nosniff", "Referrer-Policy" to "no-referrer",
    )
    private val data = Regex("""data/(?:version\.json\?t=[0-9]+|(?:schedule|diff)\.json\?v=[0-9a-f]{64})""")
    private fun deny() = WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden", headers, null)

    // Links go through the explicit native allowlist only. Never call
    // Capacitor's HTTP proxy, SPA fallback, _capacitor_file_ or content route.
    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true

    override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
        if (request.method != "GET") return deny()
        val raw = request.url.toString()
        if (!raw.startsWith(ENTRY)) {
            if (!request.isForMainFrame && endpoints.dataBases.any { raw.startsWith(it) && data.matches(raw.drop(it.length)) }) {
                return null // exact public data GET; JS additionally enforces redirect:error and omit credentials
            }
            return deny()
        }
        val name = if (request.isForMainFrame) {
            if (raw != ENTRY) return deny()
            if (!opened.compareAndSet(false, true)) {
                // A local repair action needs a fresh instance, never a second
                // document inheriting this WebView's confirmation capability.
                reload()
                return deny()
            }
            "index.html"
        } else raw.removePrefix(ENTRY)
        if (!webAsset(name) || (!request.isForMainFrame && name == "index.html")) return deny()
        val mime = when (name.substringAfterLast('.')) {
            "html" -> "text/html"
            "js" -> "application/javascript"
            "css" -> "text/css"
            "woff2" -> "font/woff2"
            "png" -> "image/png"
            "svg" -> "image/svg+xml"
            "webp" -> "image/webp"
            "json" -> "application/json"
            else -> "text/plain"
        }
        return try {
            val body = if (tree == null) assets.open("public/$name") else {
                if (name !in tree.files) return deny()
                File(tree.root, name).inputStream()
            }
            WebResourceResponse(mime, if (mime.startsWith("text/")) "UTF-8" else null, 200, "OK", headers, body)
        } catch (_: IOException) { deny() }
    }

    override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
        (view.parent as? android.view.ViewGroup)?.removeView(view)
        rendererGone()
        return true
    }
}
