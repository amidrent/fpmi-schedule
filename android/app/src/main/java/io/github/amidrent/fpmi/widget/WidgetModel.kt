package io.github.amidrent.fpmi.widget

import io.github.amidrent.fpmi.state.NativeStateSnapshot
import io.github.amidrent.fpmi.state.SelectedLesson
import io.github.amidrent.fpmi.state.TimeAndProjection.minsk
import java.time.DayOfWeek
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime

internal data class Gap(val start: LocalTime, val minutes: Int, val beforeId: String)

internal data class DaySummary(val count: Int, val end: LocalTime?, val gaps: List<Gap>) {
    val longest = gaps.maxByOrNull { it.minutes }
    val label: String get() {
        if (count == 0) return "Нет пар"
        val noun = when {
            count % 100 in 11..14 -> "пар"
            count % 10 == 1 -> "пара"
            count % 10 in 2..4 -> "пары"
            else -> "пар"
        }
        return "$count $noun" + (end?.let { ", до $it" } ?: "")
    }
}

private val LocalTime.minuteOfDay get() = hour * 60 + minute

// T3 has already sorted the verified selection by effective start and tie breakers.
internal fun daySummary(day: List<SelectedLesson>): DaySummary {
    var end: LocalTime? = null
    val gaps = mutableListOf<Gap>()
    for (lesson in day) {
        val interval = lesson.interval
        if (!interval.timed) continue
        val start = requireNotNull(interval.start)
        val finish = requireNotNull(interval.end)
        if (end != null) {
            val minutes = start.minuteOfDay - end.minuteOfDay
            if (minutes >= 20) gaps.add(Gap(end, minutes, lesson.id))
        }
        if (end == null || finish > end) end = finish
    }
    return DaySummary(day.size, end, gaps)
}

internal fun followingLesson(current: SelectedLesson, day: List<SelectedLesson>): SelectedLesson? {
    val end = current.interval.end ?: return null
    return day.firstOrNull { it.interval.timed && requireNotNull(it.interval.start) >= end }
}

// Keep untrusted publication strings bounded even in the accessibility description.
private fun clean(value: String) = value.take(200).dropLastWhile { it.isHighSurrogate() }
    .replace(Regex("[\\s\\p{Cc}\\p{Cf}\\u00b7\\u2192]+"), " ").trim()

internal class WidgetLesson(lesson: SelectedLesson) {
    val id = lesson.id
    val title = clean(lesson.title)
    val room = clean(lesson.room.replace("ГК", "")).ifEmpty { "Аудитория не указана" }
    val start = requireNotNull(lesson.interval.start).toString()
    val range = "$start–${requireNotNull(lesson.interval.end)}"
    val uncertainWeek = lesson.phase == "conflict"
    val description = listOfNotNull(title, range, room, if (uncertainWeek) "Уточнить неделю" else null).joinToString(", ")
}

internal enum class Metric { LIVE, BREAK, NEXT, UNTIMED, UNCONFIGURED, UNAVAILABLE }

/** A single coherent frame for all widget instances, never the browsing or demo clock. */
internal data class WidgetModel(
    val kind: Metric,
    val label: String,
    val nextTransition: Instant? = null,
    val primary: WidgetLesson? = null,
    val following: WidgetLesson? = null,
    val summary: DaySummary? = null,
    val preview: LocalDate? = null,
    val progress: Double = 0.0,
    val countdownTo: Instant? = null,
    val breakMinutes: Int? = null,
) {
    val dateLabel = preview?.let { "${it.dayOfMonth.toString().padStart(2, '0')}.${it.monthValue.toString().padStart(2, '0')}" }

    fun description(rich: Boolean) = listOfNotNull(
        label, dateLabel, primary?.description,
        if (rich) following?.let { "Дальше: ${it.description}" } else null,
        if (rich && summary != null && summary.count > 0) summary.label else null,
        if (rich) summary?.longest?.let { "Перерыв ${it.minutes} мин с ${it.start}" } else null,
    ).joinToString(". ")

    companion object {
        fun project(state: NativeStateSnapshot?, instant: Instant): WidgetModel {
            if (state == null) return WidgetModel(Metric.UNAVAILABLE, "Откройте расписание")
            if (!state.hasActive) return WidgetModel(Metric.UNCONFIGURED, "Выберите профиль")
            val now = instant.atZone(minsk)
            val date = now.toLocalDate()
            val tomorrow = date.plusDays(1)
            val term = state.semester
            fun onDay(day: LocalDate) = state.lessons.filter { it.occurs(day, term, state.week) }
            fun at(time: LocalTime) = date.atTime(time).atZone(minsk).toInstant()
            val today = onDay(date)
            val timed = today.filter { it.interval.timed }
            // An overlapping class can start/end before the displayed class ends.
            // It changes the projection, not the host countdown's deadline.
            val transition = timed.asSequence().flatMap { sequenceOf(it.interval.start, it.interval.end) }
                .filterNotNull().filter { it > now.toLocalTime() }.minOrNull()?.let(::at)
                ?: tomorrow.atStartOfDay(minsk).toInstant()
            if (today.isNotEmpty() && timed.isEmpty()) {
                return WidgetModel(Metric.UNTIMED, "Время уточняется", transition, summary = daySummary(today))
            }

            val minute = now.toLocalTime().minuteOfDay
            val current = timed.firstOrNull { requireNotNull(it.interval.end).minuteOfDay > minute }
            if (current != null) {
                val start = requireNotNull(current.interval.start)
                val end = requireNotNull(current.interval.end)
                val base = WidgetModel(Metric.NEXT, "Следующая пара", transition, WidgetLesson(current),
                    followingLesson(current, today)?.let(::WidgetLesson), daySummary(today))
                if (start.minuteOfDay <= minute) {
                    val remaining = end.minuteOfDay - minute
                    return base.copy(kind = Metric.LIVE, label = "Идёт пара, осталось $remaining мин",
                        progress = (minute - start.minuteOfDay).toDouble() / (end.minuteOfDay - start.minuteOfDay),
                        countdownTo = at(end))
                }
                val previousEnd = timed.mapNotNull { it.interval.end }.filter { it.minuteOfDay <= minute }.maxOrNull()
                    ?: return base
                val remaining = start.minuteOfDay - minute
                val length = start.minuteOfDay - previousEnd.minuteOfDay
                return base.copy(kind = Metric.BREAK, label = "Перерыв $remaining мин", breakMinutes = length,
                    progress = remaining.toDouble() / length, countdownTo = at(start))
            }

            val label = when {
                date !in term.start..term.end -> "Сегодня вне семестра"
                today.isNotEmpty() -> "Пары на сегодня закончились"
                date.dayOfWeek == DayOfWeek.SUNDAY -> "Сегодня выходной"
                else -> "Сегодня без пар"
            }
            // Skip excluded weeks and days with only partial intervals. A future
            // preview never changes today's status, countdown or midnight tick.
            val candidates = state.lessons.filter { it.interval.timed }
            var day = maxOf(term.start, tomorrow)
            while (candidates.isNotEmpty() && day <= term.end) {
                val first = candidates.firstOrNull { it.occurs(day, term, state.week) }
                if (first != null) {
                    val lessons = onDay(day)
                    return WidgetModel(Metric.NEXT, label, transition, WidgetLesson(first),
                        followingLesson(first, lessons)?.let(::WidgetLesson), daySummary(lessons), day)
                }
                day = day.plusDays(1)
            }
            return WidgetModel(Metric.NEXT, label, transition, summary = daySummary(today))
        }
    }
}
