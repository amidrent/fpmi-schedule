package io.github.amidrent.fpmi.reminders

import android.app.AlarmManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import androidx.core.content.ContextCompat
import io.github.amidrent.fpmi.state.NativeStateSnapshot
import io.github.amidrent.fpmi.state.StateObservers
import io.github.amidrent.fpmi.state.StateStore
import io.github.amidrent.fpmi.widget.WidgetUpdates
import java.time.Instant
import java.util.concurrent.atomic.AtomicBoolean

/** The application has one writer (the bridge), and all entry points share its IO executor. */
internal object ReminderRuntime {
    private val observing = AtomicBoolean()
    @Volatile var stopping = false
        private set

    fun observe(app: Context) {
        if (!observing.compareAndSet(false, true)) return
        StateObservers.subscribe { committed -> apply(app, committed, committed = true) }
        // USER_UNLOCKED is sent to registered receivers only. BOOT_COMPLETED also
        // wakes a cold, credential-encrypted process after the first unlock.
        val filter = IntentFilter(Intent.ACTION_USER_UNLOCKED).apply { addAction(Intent.ACTION_DATE_CHANGED) }
        ContextCompat.registerReceiver(app, ReminderReceiver(), filter, ContextCompat.RECEIVER_NOT_EXPORTED)
    }

    fun resume(app: Context) {
        StateStore.io.execute { runCatching { refresh(app) } }
    }

    fun beginOptOut() { stopping = true }

    fun cancel(app: Context) {
        val journal = ReminderJournal(app.filesDir)
        try { journal.suspendDelivery() }
        finally { ReminderReconciler(journal, AndroidReminders(app)).stop() }
    }

    fun refresh(app: Context, fired: Instant? = null, restore: Boolean = false): ReminderStatus {
        val state = StateStore(app.filesDir) { error("Committed state only") }.read()
        return apply(app, state, fired, restore)
    }

    private fun apply(app: Context, state: NativeStateSnapshot?, fired: Instant? = null,
                      restore: Boolean = false, committed: Boolean = false): ReminderStatus {
        val journal = ReminderJournal(app.filesDir)
        val platform = AndroidReminders(app)
        val reconciler = ReminderReconciler(journal, platform)
        if (state != null && !state.enabled && (committed || !stopping)) {
            journal.confirmDisabled()
            stopping = false
        }
        if (stopping) return reconciler.stop(state?.revision ?: 0)
        if (state?.enabled == true && !journal.suspended) platform.ensureChannel()
        return reconciler.reconcile(state, fired, restore)
    }
}

class ReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val exactGrant = Build.VERSION.SDK_INT >= 31 &&
            intent.action == AlarmManager.ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED
        val fired = when (intent.action) {
            AndroidReminders.ACTION -> {
                val millis = intent.data?.lastPathSegment?.toLongOrNull() ?: return
                val at = Instant.ofEpochMilli(millis)
                if (intent.data != AndroidReminders.uri(at)) return
                at
            }
            Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_USER_UNLOCKED, Intent.ACTION_MY_PACKAGE_REPLACED,
            Intent.ACTION_TIME_CHANGED, Intent.ACTION_TIMEZONE_CHANGED, Intent.ACTION_DATE_CHANGED -> null
            else -> if (exactGrant) null else return
        }
        // Android can kill the process and discard exact alarms on revocation.
        // A later grant may be the first evidence, even if the ledger still says exact.
        val restore = exactGrant || intent.action == Intent.ACTION_BOOT_COMPLETED || intent.action == Intent.ACTION_MY_PACKAGE_REPLACED
        val app = context.applicationContext
        val result = goAsync()
        try {
            StateStore.io.execute {
                try {
                    runCatching { ReminderRuntime.refresh(app, fired, restore) }
                    if (fired != null || exactGrant) WidgetUpdates.update(app)
                } finally { result.finish() }
            }
        } catch (error: RuntimeException) {
            result.finish()
            throw error
        }
    }
}
