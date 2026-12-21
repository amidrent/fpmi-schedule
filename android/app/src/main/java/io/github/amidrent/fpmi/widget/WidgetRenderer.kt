package io.github.amidrent.fpmi.widget

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.os.SystemClock
import android.util.TypedValue
import android.view.View
import android.widget.RemoteViews
import androidx.core.content.res.ResourcesCompat
import io.github.amidrent.fpmi.MainActivity
import io.github.amidrent.fpmi.R

internal fun todayIntent(context: Context): PendingIntent = PendingIntent.getActivity(context, 0,
    Intent(context, MainActivity::class.java).putExtra("fpmi_target", "today"),
    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

/** Only the text layer is rasterized. The surface and running countdown belong
 * to the host; there is no timer in the app and no wakeup per minute. */
internal class WidgetRenderer(private val context: Context, private val colors: WidgetPalette) {
    private val metrics = context.resources.displayMetrics
    private val medium = ResourcesCompat.getFont(context, R.font.onest_500)
    private val semibold = ResourcesCompat.getFont(context, R.font.onest_600)
    private val tap = todayIntent(context)
    private val paint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG).apply {
        fontFeatureSettings = "'pnum' 1"
    }

    // Measure in dp. applyDimension also handles Android 14's nonlinear sp scale.
    private fun sp(value: Float) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, value, metrics) / metrics.density

    fun render(bounds: WidgetBounds, model: WidgetModel, publish: (RemoteViews) -> Unit) {
        val deadline = model.countdownTo?.takeIf { bounds.rich }
        val raster = bounds.raster(metrics.density, deadline != null)
        val bitmap = Bitmap.createBitmap(raster.width, raster.height, Bitmap.Config.ARGB_8888)
        try {
            val canvas = Canvas(bitmap)
            canvas.scale(raster.width.toFloat() / bounds.width, raster.height.toFloat() / raster.bodyDp)
            Card(canvas, bounds.width.toFloat(), raster.bodyDp.toFloat(), bounds.rich).draw(model)
            val views = RemoteViews(context.packageName, R.layout.fpmi_widget).apply {
                setInt(R.id.widget_surface, "setImageLevel", colors.level)
                setImageViewBitmap(R.id.widget_content, bitmap)
                setContentDescription(R.id.widget_root, model.description(bounds.rich))
                setOnClickPendingIntent(R.id.widget_root, tap)
                val clock = R.id.widget_countdown
                setViewVisibility(clock, if (deadline != null) View.VISIBLE else View.GONE)
                if (deadline != null) {
                    val base = SystemClock.elapsedRealtime() + (deadline.toEpochMilli() - System.currentTimeMillis())
                    setTextViewTextSize(clock, TypedValue.COMPLEX_UNIT_DIP, sp(13f).coerceAtMost(17f))
                    setTextColor(clock, colors.inkPrimary)
                    setChronometerCountDown(clock, true)
                    setChronometer(clock, base, if (model.kind == Metric.LIVE) "До конца пары %s" else "До начала пары %s", true)
                } else setChronometer(clock, 0, null, false)
            }
            publish(views)
        } finally {
            // Do not recycle until the synchronous RemoteViews transfer returns.
            bitmap.recycle()
        }
    }

    private inner class Card(val canvas: Canvas, width: Float, val height: Float, val rich: Boolean) {
        private val left = if (rich) 16f else minOf(12f, width * .08f)
        private val right = width - left
        private val available = right - left
        private val gap = if (rich) 7f else 4f

        private fun font(size: Float, line: Float, bold: Boolean = false) {
            paint.typeface = if (bold) semibold else medium
            paint.letterSpacing = if (bold) -.015f else 0f
            paint.textSize = minOf(sp(size), line * .8f)
        }

        private fun text(value: String, x: Float, y: Float, color: Int = colors.inkPrimary) {
            paint.color = color
            canvas.drawText(value, x, y - (paint.ascent() + paint.descent()) / 2, paint)
        }

        private fun fitWidth(value: String, width: Float = available) {
            val measured = paint.measureText(value)
            if (measured > width) paint.textSize *= width / measured
        }

        private fun status(model: WidgetModel) {
            val summary = model.summary?.takeIf { rich && it.count > 0 }?.label
            val line = minOf(30f, height / if (summary == null) 2.2f else 3.4f)
            val center = (height - if (summary != null) line else 0f) / 2
            font(if (rich) 20f else 15f, line, true)
            val words = model.label.split(' ')
            if (paint.measureText(model.label) > available && words.size > 1) {
                val split = (1 until words.size).minBy { index ->
                    maxOf(paint.measureText(words.take(index).joinToString(" ")), paint.measureText(words.drop(index).joinToString(" ")))
                }
                val first = words.take(split).joinToString(" ")
                val second = words.drop(split).joinToString(" ")
                fitWidth(first); fitWidth(second)
                text(first, left, center - line / 2)
                text(second, left, center + line / 2)
            } else text(model.label, left, center)
            if (summary != null) {
                font(14f, line)
                text(summary, left, center + line * 1.2f, colors.inkSecondary)
            }
        }

        private fun lessonRow(row: LessonRow, y: Float, pill: Boolean = false) {
            val pad = if (pill) 7f else 0f
            val width = available - 2 * pad
            // Shrink the time/room pair only if it would not fit even without
            // the entire discipline. Very long free-form addresses may elide.
            val fixed = paint.measureText(row.time) + paint.measureText(row.room)
            if (fixed > width - gap) {
                val scale = (width - gap - 1) / fixed
                paint.textSize *= if (row.room.length <= 10) scale else maxOf(.72f, scale)
            }
            fitWidth(row.time, width - gap)
            val fitted = row.fit(width, gap, paint::measureText)
            val roomWidth = paint.measureText(fitted.room)
            if (pill && roomWidth > 0) {
                val radius = paint.textSize * .68f
                paint.color = colors.surfaceElevated
                canvas.drawRoundRect(right - roomWidth - 2 * pad, y - radius, right, y + radius, radius, radius, paint)
            }
            text(fitted.time, left, y)
            val offset = if (row.time.isEmpty()) 0f else paint.measureText(row.time) + gap
            text(fitted.title, left + offset, y, if (row.time.isEmpty()) colors.inkPrimary else colors.inkSecondary)
            text(fitted.room, right - pad - roomWidth, y)
        }

        fun draw(model: WidgetModel) {
            val lesson = model.primary ?: return status(model)
            val live = model.kind == Metric.LIVE
            val heading = when (model.kind) {
                Metric.LIVE -> "Идёт пара"
                Metric.BREAK -> "Перерыв ${model.breakMinutes} мин"
                else -> model.label
            }
            val note = if (lesson.uncertainWeek) "Уточнить неделю" else null
            val following = model.following?.takeIf { rich }
            val showHeader = rich || height >= 62f
            val summary = model.summary?.label?.takeIf { rich }
            val date = model.dateLabel
            val window = model.summary?.longest?.takeIf { rich && height >= 130f }
            val rows = 2 + (if (showHeader) 1 else 0) + (if (following != null) 1 else 0) +
                (if (rich && date != null) 1 else 0) + (if (window != null) 1 else 0)
            val line = minOf(if (rich) 32f else 24f, (height - if (rich) 10f else 4f) / rows)
            var y = (height - line * (rows - 1)) / 2
            if (showHeader) {
                font(13f, line * .9f)
                val label = if (!rich && date != null) date else note ?: heading
                val tail = if (date == null) summary else null
                val start = left + if (live) 11f else 0f
                if (live) {
                    paint.color = colors.statusLive
                    canvas.drawCircle(left + 3, y, 3f, paint)
                }
                fitWidth(label + tail.orEmpty(), right - start - gap)
                text(label, start, y, colors.inkSecondary)
                if (tail != null) text(tail, right - paint.measureText(tail), y, colors.inkSecondary)
                y += line
            }
            if (rich && date != null) {
                font(13f, line)
                lessonRow(LessonRow(date, "", summary.orEmpty()), y)
                y += line
            }
            font(if (rich) 19f else 15f, line * 1.12f, true)
            lessonRow(LessonRow("", lesson.title, if (showHeader) "" else date.orEmpty()), y)
            y += line
            font(if (rich) 15f else 13f, line * .94f)
            lessonRow(LessonRow(lesson.range, "", lesson.room), y, pill = rich)
            if (rich && model.countdownTo != null) {
                val top = y + line * .52f
                paint.color = colors.ringTrack
                canvas.drawRoundRect(left, top, right, top + 2, 1f, 1f, paint)
                paint.color = if (live) colors.statusLive else colors.statusBreak
                canvas.drawRoundRect(left, top, left + available * model.progress.toFloat(), top + 2, 1f, 1f, paint)
            }
            if (following != null) {
                y += line
                font(13f, line * .87f)
                lessonRow(LessonRow(following.start, following.title, following.room), y)
            }
            if (window != null) {
                font(13f, line)
                val label = "Перерыв ${window.minutes} мин с ${window.start}"
                fitWidth(label)
                text(label, left, y + line, colors.inkSecondary)
            }
        }
    }
}
