package io.github.amidrent.fpmi.widget

import android.app.AlarmManager
import android.app.Application
import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.os.Build
import android.os.Bundle
import io.github.amidrent.fpmi.state.StateStore
import java.time.Instant
import java.util.concurrent.atomic.AtomicBoolean

/** Process-wide subscription, independent of any Activity or bridge lifetime. */
class WidgetApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        WidgetScheduler.subscribe { WidgetUpdates.request(this) }
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        WidgetUpdates.request(this) // Includes night mode, density and font scale.
    }
}

class FpmiWidgetProvider : AppWidgetProvider() {
    override fun onReceive(context: Context, intent: Intent) {
        when (intent.action) {
            WidgetScheduler.ACTION, Intent.ACTION_TIME_CHANGED, Intent.ACTION_TIMEZONE_CHANGED,
            Intent.ACTION_DATE_CHANGED, Intent.ACTION_BOOT_COMPLETED, Intent.ACTION_USER_UNLOCKED,
            Intent.ACTION_MY_PACKAGE_REPLACED -> refresh(context)
            else -> super.onReceive(context, intent)
        }
    }

    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) = refresh(context)

    override fun onAppWidgetOptionsChanged(context: Context, manager: AppWidgetManager, id: Int, options: Bundle) =
        refresh(context)

    override fun onDisabled(context: Context) = refresh(context, disabled = true)

    private fun refresh(context: Context, disabled: Boolean = false) {
        val app = context.applicationContext
        val result = goAsync()
        try {
            StateStore.io.execute {
                try {
                    if (disabled) WidgetScheduler.reconcile(0, null, TransitionAlarm(app))
                    else WidgetUpdates.update(app)
                } finally {
                    result.finish()
                }
            }
        } catch (error: RuntimeException) {
            result.finish()
            throw error
        }
    }
}

internal object WidgetUpdates {
    private val queued = AtomicBoolean()

    fun request(context: Context) {
        val app = context.applicationContext
        if (queued.compareAndSet(false, true)) StateStore.io.execute {
            queued.set(false)
            update(app)
        }
    }

    // Always called on StateStore.io. Load at most one selection regardless of
    // the number of instances. Never seed or write state from a receiver.
    fun update(app: Context) {
        val manager = AppWidgetManager.getInstance(app)
        val ids = manager.getAppWidgetIds(ComponentName(app, FpmiWidgetProvider::class.java))
        val alarm = TransitionAlarm(app)
        if (ids.isEmpty()) return WidgetScheduler.reconcile(0, null, alarm)
        val state = try {
            StateStore(app.filesDir) { error("Committed state only") }.read()
        } catch (_: Exception) { null }
        val model = WidgetModel.project(state, Instant.now())
        WidgetScheduler.reconcile(ids.size, model.nextTransition, alarm)
        val night = (app.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        val colors = WidgetPalette.resolve(state?.palette ?: "graphite", state?.mode ?: "system", night)
        val renderer = WidgetRenderer(app, colors)
        for (id in ids) {
            try {
                val options = manager.getAppWidgetOptions(id)
                val bounds = WidgetBounds.from(options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH),
                    options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT))
                renderer.render(bounds, model) { manager.updateAppWidget(id, it) }
            } catch (_: IllegalArgumentException) {
                // A host may delete one instance between enumeration and delivery.
            }
        }
    }
}

// Every reconciliation replaces the same explicit, immutable operation.
private class TransitionAlarm(context: Context) : WidgetScheduler.Alarm {
    private val manager = checkNotNull(context.getSystemService(AlarmManager::class.java))
    private val operation = PendingIntent.getBroadcast(context, 0,
        Intent(context, FpmiWidgetProvider::class.java).setAction(WidgetScheduler.ACTION),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

    override fun cancel() = manager.cancel(operation)

    override fun exactIfAllowed(at: Instant): Boolean {
        if (Build.VERSION.SDK_INT >= 31 && !manager.canScheduleExactAlarms()) return false
        manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at.toEpochMilli(), operation)
        return true
    }

    override fun inexact(at: Instant) = manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at.toEpochMilli(), operation)
}
