package io.github.amidrent.fpmi.widget

import kotlin.math.sqrt

/** AppWidget options are dp, not launcher cell counts or physical pixels. */
@ConsistentCopyVisibility
internal data class WidgetBounds private constructor(val width: Int, val height: Int) {
    val rich = width >= 220 && height >= 100

    companion object {
        fun from(minWidth: Int, minHeight: Int) = WidgetBounds(
            (if (minWidth > 0) minWidth else 250).coerceIn(110, 600),
            (if (minHeight > 0) minHeight else 110).coerceIn(40, 360),
        )
    }

    fun raster(density: Float, countdown: Boolean): Raster {
        val body = height - if (rich && countdown) 24 else 0
        // One ARGB_8888 image per binder call, at most 768 KiB. Scale both
        // axes together even for very large or high-density launcher grids.
        val scale = minOf(density, sqrt((768 * 1024 / 4f) / (width * body)))
        return Raster((width * scale).toInt().coerceAtLeast(1), (body * scale).toInt().coerceAtLeast(1), body)
    }
}

internal data class Raster(val width: Int, val height: Int, val bodyDp: Int)

/** Never ellipsize a clock to fit a subject. Measure with the actual Onest
 * face (including font scale), not a guessed number of Cyrillic characters. */
internal fun fitTitle(title: String, available: Float, measure: (String) -> Float): String {
    if (available <= 0) return ""
    if (measure(title) <= available) return title
    if (measure("…") > available) return ""
    var low = 0
    var high = title.codePointCount(0, title.length)
    while (high - low > 1) {
        val mid = (low + high) / 2
        val sample = title.substring(0, title.offsetByCodePoints(0, mid)).trimEnd() + "…"
        if (measure(sample) <= available) low = mid else high = mid
    }
    return title.substring(0, title.offsetByCodePoints(0, low)).trimEnd() + "…"
}

internal data class LessonRow(val time: String, val title: String, val room: String) {
    fun fit(width: Float, gap: Float, measure: (String) -> Float): LessonRow {
        val left = if (time.isEmpty()) 0f else measure(time) + gap
        val location = fitTitle(room, width - left, measure)
        val right = if (location.isEmpty()) 0f else measure(location) + gap
        return LessonRow(time, fitTitle(title, width - left - right, measure), location)
    }
}
