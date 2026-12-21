package io.github.amidrent.fpmi.widget

import io.github.amidrent.fpmi.state.StateObservers
import java.time.Instant

/** The app's one transition slot. T6 owns the other 49, never one per widget. */
internal object WidgetScheduler {
    const val ACTION = "io.github.amidrent.fpmi.WIDGET_TRANSITION"
    const val REMINDER_LIMIT = 49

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
        try {
            if (alarm.exactIfAllowed(transition)) return
        } catch (_: SecurityException) {
            // Access may also be revoked between the API 31+ check and set.
        }
        alarm.inexact(transition)
    }
}
