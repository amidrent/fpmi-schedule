package io.github.amidrent.fpmi.widget

import android.content.res.Configuration
import android.graphics.drawable.BitmapDrawable
import android.os.Parcel
import android.view.View
import android.widget.Chronometer
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.RemoteViews
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import io.github.amidrent.fpmi.R
import io.github.amidrent.fpmi.state.SelectedLesson
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.time.Instant

/** Exercise the real RemoteViews allowlist and parcel boundary, including API 24.
 * This does not replace a launcher resize/tap and accessibility pass. */
@RunWith(AndroidJUnit4::class)
class WidgetDeviceTest {
    @Test fun roundTripBothSizesAndScaledTextWithoutAnActivity() {
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        val app = instrumentation.targetContext
        val lesson = SelectedLesson(mapOf(
            "id" to "000000000001", "discipline" to "Математический анализ", "building" to "ФМО",
            "rooms" to listOf("ФМО 1008"), "roomNumber" to "1008", "phase" to "every", "weekday" to 1L,
            "start" to "08:15", "end" to "09:40", "bounds" to emptyMap<String, Any?>(),
            "explicitDates" to emptyList<String>(), "ambiguities" to emptyList<String>(),
        ))
        val deadline = Instant.now().plusSeconds(600)
        val frame = WidgetModel(Metric.LIVE, "Идёт пара, осталось 10 мин", deadline, WidgetLesson(lesson),
            summary = daySummary(listOf(lesson)), progress = .5, countdownTo = deadline)
        for (scale in listOf(1f, 1.5f, 2f)) {
            val context = app.createConfigurationContext(Configuration(app.resources.configuration).apply { fontScale = scale })
            val colors = WidgetPalette.resolve("twilight", "system", scale > 1f)
            val renderer = WidgetRenderer(context, colors)
            for (size in listOf(WidgetBounds.from(110, 40), WidgetBounds.from(250, 110), WidgetBounds.from(600, 360))) {
                renderer.render(size, frame) { views ->
                    val parcel = Parcel.obtain()
                    try {
                        views.writeToParcel(parcel, 0)
                        assertTrue(parcel.dataSize() < 1024 * 1024)
                        parcel.setDataPosition(0)
                        val copy = RemoteViews.CREATOR.createFromParcel(parcel)
                        instrumentation.runOnMainSync {
                            val root = copy.apply(context, FrameLayout(context))
                            assertTrue(root.hasOnClickListeners())
                            assertEquals(frame.description(size.rich), root.contentDescription.toString())
                            assertEquals(colors.level, root.findViewById<ImageView>(R.id.widget_surface).drawable.level)
                            val image = root.findViewById<ImageView>(R.id.widget_content).drawable as BitmapDrawable
                            assertTrue(image.bitmap.allocationByteCount <= 768 * 1024)
                            val clock = root.findViewById<Chronometer>(R.id.widget_countdown)
                            assertEquals(if (size.rich) View.VISIBLE else View.GONE, clock.visibility)
                            if (size.rich) assertTrue(clock.isCountDown)
                        }
                    } finally {
                        parcel.recycle()
                    }
                }
            }
        }
    }
}
