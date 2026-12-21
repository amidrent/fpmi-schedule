package io.github.amidrent.fpmi.reminders

import io.github.amidrent.fpmi.state.NativeStateSnapshot
import io.github.amidrent.fpmi.state.TimeAndProjection.minsk
import io.github.amidrent.fpmi.widget.WidgetLesson
import io.github.amidrent.fpmi.widget.WidgetScheduler
import java.time.Instant
import java.time.LocalDate

internal data class Reminder(val key: String, val start: Instant, val lesson: WidgetLesson)

/** One alarm per instant. Keys are Minsk occurrence dates and full, verified slot IDs. */
internal object ReminderPlanner {
    fun plan(state: NativeStateSnapshot, now: Instant, delivered: Set<String> = emptySet(),
             limit: Int = WidgetScheduler.REMINDER_LIMIT): Map<Instant, List<String>> {
        require(limit in 0..WidgetScheduler.REMINDER_LIMIT)
        if (!state.enabled || !state.hasActive || limit == 0) return emptyMap()
        val today = now.atZone(minsk).toLocalDate()
        val plan = linkedMapOf<Instant, List<String>>()
        for (offset in 0L..13L) {
            val date = today.plusDays(offset)
            if (date > state.semester.end) break
            if (date < state.semester.start) continue
            val day = sortedMapOf<Instant, MutableSet<String>>()
            for (lesson in state.lessons) {
                val at = lesson.reminderAt(date, state.semester, state.week, state.leadMinutes) ?: continue
                val key = "$date/${lesson.id}"
                if (at > now && key !in delivered) day.getOrPut(at) { sortedSetOf() }.add(key)
            }
            for ((at, keys) in day) {
                plan[at] = keys.toList()
                if (plan.size == limit) return plan
            }
        }
        return plan
    }

    /** Only the ledger can nominate keys. Resolve their content again from the current selection. */
    fun due(state: NativeStateSnapshot, ledger: ReminderLedger, at: Instant, now: Instant): List<Reminder> {
        if (!state.enabled || !state.hasActive || state.leadMinutes != ledger.lead || now < at) return emptyList()
        val start = at.plusSeconds(state.leadMinutes * 60L)
        if (now >= start) return emptyList()
        val keys = ledger.pending[at] ?: return emptyList()
        val date = start.atZone(minsk).toLocalDate()
        val selected = state.lessons.associateBy { "$date/${it.id}" }
        return keys.mapNotNull { key ->
            val lesson = selected[key] ?: return@mapNotNull null
            if (key in ledger.delivered || lesson.reminderAt(date, state.semester, state.week, state.leadMinutes) != at) null
            else Reminder(key, start, WidgetLesson(lesson))
        }
    }

    // Keep yesterday too: a small wall-clock correction across midnight must not replay a claim.
    fun retained(keys: Set<String>, today: LocalDate): Set<String> {
        val oldest = today.minusDays(1).toString()
        return keys.filterTo(mutableSetOf()) { it >= oldest }
    }
}
