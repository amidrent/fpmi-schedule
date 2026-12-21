package io.github.amidrent.fpmi

import android.content.Intent
import android.net.Uri
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import org.json.JSONArray

@CapacitorPlugin(name = "FpmiBridge")
class FpmiBridgePlugin : Plugin() {
    // The allowlist belongs to the APK, never a downloaded timetable or web slot.
    private val fixedLinks by lazy {
        val links = JSONArray(asset("native-links.json", 16 * 1024))
        (0 until links.length()).map { links.getString(it) }.toSet()
    }
    private lateinit var createDocument: ActivityResultLauncher<String>
    private var pendingExport: PluginCall? = null

    private fun asset(path: String, limit: Int): String = context.assets.open("public/$path").use {
        require(it.available() <= limit)
        it.readBytes().decodeToString(throwOnInvalidSequence = true)
    }

    @PluginMethod
    fun readEmbeddedSnapshot(call: PluginCall) {
        // Capacitor calls plugins on its worker thread. Pass the original JSON
        // text to the strict decoder so duplicate keys cannot be silently lost.
        try {
            call.resolve(JSObject().apply {
                put("version", asset("data/version.json", 16 * 1024))
                put("schedule", asset("data/schedule.json", 2 * 1024 * 1024))
                put("diff", asset("data/diff.json", 4 * 1024 * 1024))
            })
        } catch (_: Exception) {
            call.reject("Embedded timetable unavailable")
        }
    }

    @PluginMethod
    fun openExternal(call: PluginCall) {
        val url = call.getString("url")
        if (url == null || !runCatching { approvedLink(url, fixedLinks) }.getOrDefault(false)) {
            call.reject("Unapproved destination")
            return
        }
        bridge.executeOnMainThread {
            try {
                activity.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE))
                call.resolve()
            } catch (_: RuntimeException) {
                call.reject("Cannot open link")
            }
        }
    }

    override fun load() {
        // Only a user-selected content URI is writable. Keep the calendar out of
        // Intent extras and saved instance state, even across process death.
        createDocument = bridge.registerForActivityResult(ActivityResultContracts.CreateDocument("text/calendar")) { uri ->
            val call = pendingExport ?: return@registerForActivityResult
            pendingExport = null
            if (uri == null) {
                call.reject("Export cancelled", "CANCELLED")
            } else {
                bridge.execute {
                    try {
                        require(uri.scheme == "content")
                        val stream = requireNotNull(context.contentResolver.openOutputStream(uri, "w"))
                        stream.use { it.write(requireNotNull(call.getString("ics")).toByteArray()) }
                        call.resolve()
                    } catch (_: Exception) {
                        call.reject("Cannot write calendar")
                    }
                }
            }
        }
    }

    @PluginMethod
    fun saveCalendar(call: PluginCall) {
        val ics = call.getString("ics")
        if (ics == null || !ics.startsWith("BEGIN:VCALENDAR\r\n") || !ics.endsWith("END:VCALENDAR\r\n") ||
            ics.toByteArray().size > 4 * 1024 * 1024) {
            call.reject("Invalid calendar")
            return
        }
        bridge.executeOnMainThread {
            if (pendingExport != null) {
                call.reject("Export already in progress")
            } else {
                pendingExport = call
                try {
                    createDocument.launch("fpmi.ics")
                } catch (_: RuntimeException) {
                    pendingExport = null
                    call.reject("No document picker")
                }
            }
        }
    }
}
