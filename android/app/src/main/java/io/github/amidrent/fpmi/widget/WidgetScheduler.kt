package io.github.amidrent.fpmi.widget

import io.github.amidrent.fpmi.state.StateObservers
import java.time.Instant

/** The app's one transition slot. T6 owns the other 49, never one per widget. */
internal object WidgetScheduler {
    const val ACTION = "io.github.amidrent.fpmi.WIDGET_TRANSITION"
    private const val APP_LIMIT = 50
    const val REMINDER_LIMIT = APP_LIMIT - 1 // one shared widget PendingIntent

    // WorkManager 2.10.5 uses an additional force-stop sentinel alarm below API 30.
    fun reminderLimit(api: Int) = REMINDER_LIMIT - if (api < 30) 1 else 0

    interface Alarm {
        fun cancel()
        fun exactIfAllowed(at: Instant): Boolean
        fun inexact(at: Instant)
    }

    // Enqueue only: the worker reads the latest durable generation, even if
    // several commits or a launcher resize raced with this notification.
    fun subscribe(refresh: () -> Unit) = StateObservers.subscribe { refresh() }

    fun reconcile(instances: Int, transition: Instant?, alarm: Alarm) {
        if (instances == 0 || transition == null) return alarm.cancel()
        schedule(transition, alarm)
    }

    /** Returns whether the operation was installed exactly. */
    fun schedule(at: Instant, alarm: Alarm): Boolean {
        try {
            if (alarm.exactIfAllowed(at)) return true
        } catch (_: SecurityException) {
            // Access may also be revoked between the API 31+ check and set.
        }
        alarm.inexact(at)
        return false
    }
}
