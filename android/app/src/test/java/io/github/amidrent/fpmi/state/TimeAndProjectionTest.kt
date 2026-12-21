package io.github.amidrent.fpmi.state

import io.github.amidrent.fpmi.state.Fixtures.faculty
import io.github.amidrent.fpmi.state.Fixtures.slots
import io.github.amidrent.fpmi.state.Fixtures.vectors
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime

class TimeAndProjectionTest {
    private val term = SnapshotVerifier.verify(Fixtures.snapshot)
    private val lessons = TimeAndProjection.project(slots, faculty)

    @Test fun sharedProjectionFiltersAndRooms() {
        assertEquals(vectors("projection"), lessons.map { it.entry() })
        assertTrue(TimeAndProjection.project(slots, null).isEmpty())
        for (vector in vectors("filters")) {
            val filtered = TimeAndProjection.project(slots, faculty + vector.obj("filters"))
            assertEquals(vector.text("case"), vector.strings("ids"), filtered.map { it.id })
        }
        for (vector in vectors("rooms")) assertEquals(vector.text("label"), lessons.single { it.id == vector["id"] }.room)
        val f = faculty + mapOf("c" to listOf("2", "1"), "sg" to listOf("А"), "p" to "odd", "q" to "A +~*")
        assertEquals("?c=1&c=2&sg=%D0%90&p=odd&q=A+%2B%7E*", TimeAndProjection.profileKey(f))
    }

    @Test fun minskRolloverWeekFilterAndInclusiveBounds() {
        for (vector in vectors("dates")) {
            val local = Instant.parse(vector.text("instant")).atZone(TimeAndProjection.minsk)
            val date = local.toLocalDate()
            assertEquals(vector.text("date"), date.toString())
            assertEquals(vector.text("time"), local.toLocalTime().toString())
            assertEquals(vector.text("parity"), term.parity(date))
            assertEquals(vector.strings("ids"), lessons.filter { it.occurs(date, term, vector.text("week")) }.map { it.id })
        }
        assertEquals("odd", term.parity(LocalDate.parse("2026-09-01")))
        assertEquals("even", term.parity(LocalDate.parse("2026-09-07")))
        val explicit = SelectedLesson(slots[3] + ("weekday" to 2L))
        assertTrue(explicit.occurs(LocalDate.parse("2026-09-07"), term, "all"))
        assertFalse(explicit.occurs(LocalDate.parse("2026-09-08"), term, "all"))
        val conflict = SelectedLesson(slots.last() + mapOf("start" to "09:00", "end" to "10:00"))
        assertTrue(conflict.occurs(term.evenWeekStart, term, "even"))
        assertNull(conflict.reminderAt(term.evenWeekStart, term, "even", 5))
    }

    @Test fun effectiveIntervalsAreWholeHalfOpenAndNeverInventAnEnd() {
        for (vector in vectors("intervals")) {
            val lesson = lessons.single { it.id == vector["id"] }
            val interval = lesson.interval
            assertEquals(vector["start"], interval.start?.toString())
            assertEquals(vector["end"], interval.end?.toString())
            assertEquals(vector.bool("timed"), interval.timed)
            val day = listOf(term.start, term.evenWeekStart).first { lesson.occurs(it, term, "all") }
            val alarm = lesson.reminderAt(day, term, "all", vector.number("leadMinutes").toInt())
            assertEquals(vector["alarm"], alarm?.atZone(TimeAndProjection.minsk)?.toLocalTime()?.toString())
            if (interval.timed) {
                assertTrue(interval.contains(requireNotNull(interval.start)))
                assertFalse(interval.contains(requireNotNull(interval.end)))
            }
        }
        val partial = lessons.single { it.interval.start == LocalTime.parse("14:50") }
        assertNull(partial.interval.end)
        assertFalse(partial.interval.contains(LocalTime.parse("14:51")))
        val inferred = lessons.single { it.interval.start == LocalTime.parse("14:30") }
        assertEquals(Instant.parse("2026-09-01T11:20:00Z"), inferred.reminderAt(term.start, term, "all", 10))
        assertNull(inferred.reminderAt(term.start, term, "even", 10))
    }
}
