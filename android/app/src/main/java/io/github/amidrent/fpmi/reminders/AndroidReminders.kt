package io.github.amidrent.fpmi.reminders

import android.Manifest
import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import io.github.amidrent.fpmi.R
import io.github.amidrent.fpmi.widget.WidgetScheduler
import io.github.amidrent.fpmi.widget.todayIntent
import java.time.Instant

internal class AndroidReminders(private val app: Context) : ReminderPlatform {
    companion object {
        const val CHANNEL = "lesson-reminders-v1"
        const val ACTION = "io.github.amidrent.fpmi.REMINDER"
        private const val TAG = "lesson:"
        fun uri(at: Instant): Uri = Uri.parse("fpmi-reminder://trigger/${at.toEpochMilli()}")
    }

    private val alarms = checkNotNull(app.getSystemService(AlarmManager::class.java))
    private val notifications = checkNotNull(app.getSystemService(NotificationManager::class.java))
    private val prompts get() = app.getSharedPreferences("reminder-access", Context.MODE_PRIVATE)
    override val limit = WidgetScheduler.reminderLimit(Build.VERSION.SDK_INT)
    override fun now(): Instant = Instant.now()

    fun ensureChannel() {
        if (Build.VERSION.SDK_INT >= 26 && notifications.getNotificationChannel(CHANNEL) == null) {
            notifications.createNotificationChannel(NotificationChannel(CHANNEL,
                app.getString(R.string.reminder_channel), NotificationManager.IMPORTANCE_LOW).apply {
                setSound(null, null)
                enableVibration(false)
                setLockscreenVisibility(Notification.VISIBILITY_PRIVATE)
            })
        }
    }

    private fun channelBlocked() = Build.VERSION.SDK_INT >= 26 &&
        notifications.getNotificationChannel(CHANNEL)?.importance == NotificationManager.IMPORTANCE_NONE

    fun postAccess(): String {
        if (channelBlocked()) return "blocked"
        if (Build.VERSION.SDK_INT >= 33 && app.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED) return if (prompts.getBoolean("asked", false)) "denied" else "prompt"
        return if (notifications.areNotificationsEnabled()) "granted" else "blocked"
    }

    fun markRequested() { prompts.edit().putBoolean("asked", true).apply() }

    override fun canPost() = !ReminderRuntime.stopping && postAccess() == "granted"

    override fun exactAllowed() = try {
        Build.VERSION.SDK_INT < 31 || alarms.canScheduleExactAlarms()
    } catch (_: SecurityException) { false }

    override fun alarm(at: Instant) = object : WidgetScheduler.Alarm {
        private val operation = PendingIntent.getBroadcast(app, 0,
            Intent(app, ReminderReceiver::class.java).setAction(ACTION).setData(uri(at)),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

        override fun cancel() = alarms.cancel(operation)

        override fun exactIfAllowed(at: Instant): Boolean {
            if (Build.VERSION.SDK_INT >= 31 && !alarms.canScheduleExactAlarms()) return false
            alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at.toEpochMilli(), operation)
            return true
        }

        override fun inexact(at: Instant) = alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at.toEpochMilli(), operation)
    }

    override fun refill(enabled: Boolean) = ReminderRefillWorker.schedule(app, enabled)

    override fun clear() {
        for (shown in notifications.activeNotifications) {
            if (shown.tag?.startsWith(TAG) == true) notifications.cancel(shown.tag, shown.id)
        }
    }

    @Suppress("DEPRECATION") // The channel-less builder and priority are required on API 24–25.
    internal fun notification(reminder: Reminder): Notification {
        val builder = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(app, CHANNEL)
        else Notification.Builder(app).setPriority(Notification.PRIORITY_LOW).setDefaults(0)
        val lesson = reminder.lesson
        return builder.setSmallIcon(R.drawable.ic_reminder)
            .setContentTitle(lesson.title.ifEmpty { app.getString(R.string.reminder_lesson) })
            .setContentText(app.getString(R.string.reminder_details, lesson.start, lesson.room))
            .setContentIntent(todayIntent(app))
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .setAutoCancel(true)
            .build()
    }

    override fun post(reminder: Reminder) {
        if (Build.VERSION.SDK_INT >= 33 && app.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED) return
        try {
            if (canPost() && now() < reminder.start) notifications.notify(TAG + reminder.key, 1, notification(reminder))
        } catch (_: SecurityException) {
            // Revocation raced the permission check. Never replay an already claimed key.
        }
    }

    fun settings(panel: String): Intent {
        val uri = Uri.parse("package:${app.packageName}")
        return when (panel) {
            "exact" -> if (Build.VERSION.SDK_INT >= 31) Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, uri)
                else throw IllegalArgumentException("Exact alarm access is not configurable")
            "notifications" -> if (Build.VERSION.SDK_INT < 26) Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, uri)
            else if (notifications.areNotificationsEnabled() && channelBlocked()) {
                Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, app.packageName)
                    .putExtra(Settings.EXTRA_CHANNEL_ID, CHANNEL)
            } else Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, app.packageName)
            else -> throw IllegalArgumentException("Unknown panel")
        }
    }
}
