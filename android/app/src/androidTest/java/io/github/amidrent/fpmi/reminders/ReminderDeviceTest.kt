package io.github.amidrent.fpmi.reminders

import android.app.Notification
import android.app.NotificationManager
import android.os.Build
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import io.github.amidrent.fpmi.state.SelectedLesson
import io.github.amidrent.fpmi.widget.WidgetLesson
import io.github.amidrent.fpmi.widget.todayIntent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.time.Instant

/** Clean install: inspect the real channel and built notification without requesting or posting. */
@RunWith(AndroidJUnit4::class)
class ReminderDeviceTest {
    @Suppress("DEPRECATION")
    @Test fun quietPrivateContentAndDirectTodayTap() {
        val app = InstrumentationRegistry.getInstrumentation().targetContext
        val platform = AndroidReminders(app)
        platform.ensureChannel()
        val lesson = SelectedLesson(mapOf(
            "id" to "000000000001#2", "discipline" to "МА", "roomRaw" to "ГК 438", "rooms" to emptyList<String>(),
            "phase" to "every", "weekday" to 2L, "bounds" to emptyMap<String, Any?>(), "teachers" to listOf("Private"),
            "altTime" to mapOf("start" to "14:30", "end" to "15:50"),
            "explicitDates" to emptyList<String>(), "ambiguities" to emptyList<String>(),
        ))
        val notice = platform.notification(Reminder("2026-09-01/${lesson.id}", Instant.parse("2026-09-01T11:30:00Z"), WidgetLesson(lesson)))
        assertEquals(Notification.VISIBILITY_PRIVATE, notice.visibility)
        assertEquals("Математический анализ", notice.extras.getCharSequence(Notification.EXTRA_TITLE).toString())
        assertEquals("Начало в 14:30, 438", notice.extras.getCharSequence(Notification.EXTRA_TEXT).toString())
        assertEquals(todayIntent(app), notice.contentIntent)
        if (Build.VERSION.SDK_INT >= 31) {
            assertTrue(notice.contentIntent.isActivity)
            assertTrue(notice.contentIntent.isImmutable)
        }
        if (Build.VERSION.SDK_INT >= 26) {
            assertEquals(AndroidReminders.CHANNEL, notice.channelId)
            val manager = checkNotNull(app.getSystemService(NotificationManager::class.java))
            val channel = checkNotNull(manager.getNotificationChannel(AndroidReminders.CHANNEL))
            assertEquals(NotificationManager.IMPORTANCE_LOW, channel.importance)
            assertNull(channel.sound)
            assertFalse(channel.shouldVibrate())
        } else {
            assertEquals(Notification.PRIORITY_LOW, notice.priority)
            assertNull(notice.sound)
            assertNull(notice.vibrate)
        }
    }
}
