package io.github.amidrent.fpmi

import android.Manifest
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.activity.result.ActivityResultLauncher
import androidx.activity.result.contract.ActivityResultContracts
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import io.github.amidrent.fpmi.reminders.AndroidReminders
import io.github.amidrent.fpmi.reminders.ReminderRuntime
import io.github.amidrent.fpmi.state.NewerSchema
import io.github.amidrent.fpmi.state.RevisionConflict
import io.github.amidrent.fpmi.state.SnapshotVerifier
import io.github.amidrent.fpmi.state.StateStore
import io.github.amidrent.fpmi.state.StrictJson
import org.json.JSONArray
import org.json.JSONObject

@CapacitorPlugin(name = "FpmiBridge")
class FpmiBridgePlugin : Plugin() {
    // The allowlist belongs to the APK, never a downloaded timetable or web slot.
    private val fixedLinks by lazy {
        val links = JSONArray(asset("native-links.json", 16 * 1024))
        (0 until links.length()).map { links.getString(it) }.toSet()
    }
    private lateinit var createDocument: ActivityResultLauncher<String>
    private var pendingExport: PluginCall? = null
    private lateinit var requestPost: ActivityResultLauncher<String>
    private var pendingPost: PluginCall? = null
    private val reminders by lazy { AndroidReminders(context.applicationContext) }

    private fun asset(path: String, limit: Int): String = context.assets.open("public/$path").use {
        StrictJson.read(it, limit)
    }

    private val seed by lazy {
        mapOf(
            "version" to asset("data/version.json", StrictJson.VERSION),
            "schedule" to asset("data/schedule.json", StrictJson.SCHEDULE),
            "diff" to asset("data/diff.json", StrictJson.DIFF),
        )
    }
    private fun embedded() = seed.mapValues { StrictJson.parse(it.value) }
    private val store by lazy { StateStore(context.filesDir, ::embedded) }
    private val owner get() = activity as MainActivity
    private val boot get() = checkNotNull(owner.session)

    @PluginMethod
    fun takeTarget(call: PluginCall) {
        if (call.data.length() != 0) return call.reject("Unexpected target arguments")
        call.resolve(JSObject().apply { if (owner.takeToday()) put("view", "today") })
    }

    @PluginMethod
    fun bootInfo(call: PluginCall) = stateCall(call) {
        require(call.data.length() == 0)
        val session = boot
        JSObject().apply {
            put("versionName", session.embedded.minNativeVersion)
            put("versionCode", session.embedded.floor / 1000L)
            put("bundleVersion", session.meta.bundleVersion)
        }
    }

    @PluginMethod
    fun confirmBoot(call: PluginCall) = stateCall(call) {
        require(call.data.length() == 1)
        val version = when (val raw = call.data.opt("bundleVersion")) {
            is Int -> raw.toLong()
            is Long -> raw
            else -> throw IllegalArgumentException("Expected an integer bundle version")
        }
        val session = boot
        session.confirm(version)
        owner.confirmed(session)
        JSObject()
    }

    @PluginMethod
    fun checkOta(call: PluginCall) {
        val session = owner.session
        if (call.data.length() != 0 || session == null || !session.canWrite()) {
            call.reject("Unconfirmed boot")
            return
        }
        owner.checkUpdates(session, manual = true) { status ->
            if (owner.session === session && session.canWrite()) call.resolve(JSObject().put("status", status))
        }
    }

    @PluginMethod
    fun readEmbeddedSnapshot(call: PluginCall) {
        StateStore.io.execute {
            try {
                require(call.data.length() == 0)
                SnapshotVerifier.verify(embedded())
                boot.snapshotVerified()
                // Keep the original spellings for the independent JS decoder.
                call.resolve(JSObject().apply { seed.forEach { (name, text) -> put(name, text) } })
            } catch (_: Exception) {
                call.reject("Embedded timetable unavailable")
            }
        }
    }

    private fun stateCall(call: PluginCall, action: () -> JSObject) {
        StateStore.io.execute {
            try {
                call.resolve(action())
            } catch (_: RevisionConflict) {
                call.reject("State revision changed", "CONFLICT")
            } catch (_: NewerSchema) {
                call.reject("State requires a newer app", "READ_ONLY")
            } catch (_: IllegalArgumentException) {
                call.reject("Invalid state", "INVALID_STATE")
            } catch (_: Exception) {
                call.reject("State storage unavailable", "IO_ERROR")
            }
        }
    }

    @PluginMethod
    fun readState(call: PluginCall) = stateCall(call) {
        require(call.data.length() == 0)
        val state = store.read()
        if (state != null) boot.snapshotVerified()
        JSObject().apply {
            put("state", state?.encode() ?: JSONObject.NULL)
            // A non-consuming hint: the widget must not apply a different pinned
            // profile before the hydrated dashboard can subscribe to onTarget.
            if (owner.hasToday()) put("target", "today")
        }
    }

    @PluginMethod
    fun commitState(call: PluginCall) = stateCall(call) {
        // JSONObject uses Integer for small numbers, Long for larger revisions.
        // State itself is transported as text so JSONObject cannot discard duplicate keys.
        check(boot.canWrite())
        require(call.data.length() == 2)
        val expected = when (val number = call.data.opt("expectedRevision")) {
            is Int -> number.toLong()
            is Long -> number
            else -> throw IllegalArgumentException("Invalid revision")
        }
        val state = requireNotNull(call.getString("state"))
        require(state.length <= StrictJson.STATE)
        JSObject().put("revision", store.commit(expected, state))
    }

    private fun resolveAccess(call: PluginCall) {
        call.resolve(JSObject().apply {
            put("post", reminders.postAccess())
            put("exact", if (reminders.exactAllowed()) "granted" else "denied")
        })
    }

    @PluginMethod
    fun notificationAccess(call: PluginCall) {
        val request = call.data.opt("requestPost")
        if (call.data.length() != 1 || request !is Boolean) return call.reject("Expected requestPost")
        bridge.executeOnMainThread {
            try {
                if (request) {
                    check(boot.canWrite() && pendingPost == null)
                    reminders.ensureChannel()
                    if (Build.VERSION.SDK_INT >= 33 && reminders.postAccess() == "prompt") {
                        pendingPost = call
                        reminders.markRequested()
                        requestPost.launch(Manifest.permission.POST_NOTIFICATIONS)
                        return@executeOnMainThread
                    }
                }
                resolveAccess(call)
            } catch (_: RuntimeException) {
                if (pendingPost === call) pendingPost = null
                call.reject("Cannot check notification access")
            }
        }
    }

    @PluginMethod
    fun reminderStatus(call: PluginCall) = stateCall(call) {
        require(call.data.length() == 0)
        val status = ReminderRuntime.refresh(context.applicationContext)
        JSObject().apply {
            put("reason", status.reason)
            put("nextAt", status.nextAt?.toString() ?: JSONObject.NULL)
            put("approximate", status.approximate)
        }
    }

    // A separate veto must reach the OS even when the JS save queue or the next CAS fails.
    @PluginMethod
    fun cancelReminders(call: PluginCall) {
        if (call.data.length() != 0 || owner.session?.canWrite() != true) return call.reject("Invalid opt-out")
        ReminderRuntime.beginOptOut()
        stateCall(call) {
            ReminderRuntime.cancel(context.applicationContext)
            JSObject()
        }
    }

    @PluginMethod
    fun openSystemSettings(call: PluginCall) {
        val panel = call.getString("panel")
        if (panel == null || call.data.length() != 1) return call.reject("Expected settings panel")
        bridge.executeOnMainThread {
            try {
                activity.startActivity(reminders.settings(panel))
                call.resolve()
            } catch (_: RuntimeException) { call.reject("Cannot open system settings") }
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
        requestPost = bridge.registerForActivityResult(ActivityResultContracts.RequestPermission()) {
            val call = pendingPost ?: return@registerForActivityResult
            pendingPost = null
            resolveAccess(call) // Permission and channel may have changed while the dialog was open.
        }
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
