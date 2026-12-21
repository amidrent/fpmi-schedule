package io.github.amidrent.fpmi.reminders

import io.github.amidrent.fpmi.state.Fixtures
import io.github.amidrent.fpmi.state.JsonObject
import io.github.amidrent.fpmi.state.NativeStateSnapshot
import io.github.amidrent.fpmi.state.SnapshotVerifier
import io.github.amidrent.fpmi.state.StateVerifier
import io.github.amidrent.fpmi.state.TimeAndProjection
import io.github.amidrent.fpmi.state.number
import io.github.amidrent.fpmi.state.obj
import io.github.amidrent.fpmi.state.objects
import io.github.amidrent.fpmi.state.strings
import io.github.amidrent.fpmi.state.text
import io.github.amidrent.fpmi.widget.WidgetScheduler
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant
import java.time.LocalTime

internal val vectors = Fixtures.load("reminders").obj()
internal val now = Instant.parse(vectors.text("now"))
internal val at = Instant.parse(vectors.objects("offsets").first().text("at"))
internal const val ID = "000000000001"
internal val simultaneous = listOf("$ID#2", ID)
private val semester = SnapshotVerifier.verify(Fixtures.snapshot)

internal fun slot(id: String) = Fixtures.slots.first() + vectors.obj("base") + vectors.obj("lessons").obj(id) + ("id" to id)

internal fun state(ids: List<String> = simultaneous, lead: Int = 5, enabled: Boolean = true,
                   revision: Long = 2, filters: JsonObject = emptyMap(), slots: List<JsonObject> = ids.map(::slot)): NativeStateSnapshot {
    val active = Fixtures.faculty + filters
    return NativeStateSnapshot(Fixtures.initial + mapOf("revision" to revision, "active" to active,
        "notifications" to mapOf("enabled" to enabled, "leadMinutes" to lead.toLong())),
        semester, TimeAndProjection.project(slots, active))
}

internal fun busyDay(offset: Long = 0): NativeStateSnapshot {
    val count = vectors.obj("budget").number("groups")
    return state(slots = (0L until count).map { index ->
        val start = LocalTime.parse("09:00").plusMinutes(offset + index)
        slot(ID) + mapOf("id" to index.toString().padStart(12, '0'), "start" to start.toString(),
            "end" to start.plusMinutes(30).toString(), "explicitDates" to listOf("2026-09-01"))
    })
}

class ReminderPlannerTest {
    @Test fun defaultsAndAllOffsets() {
        val initial = StateVerifier.initial(Fixtures.snapshot)
        assertEquals(vectors.obj("defaults"), initial.document.obj("notifications"))
        assertTrue(ReminderPlanner.plan(initial, now).isEmpty())
        assertTrue(ReminderPlanner.plan(StateVerifier.verify(Fixtures.selected), now).isEmpty())
        for (offset in vectors.objects("offsets")) {
            val start = ReminderPlanner.plan(state(lead = offset.number("minutes").toInt()), now).keys.first()
            assertEquals(offset.text("at"), start.toString())
            assertEquals(offset.text("minsk"), start.atZone(TimeAndProjection.minsk).toLocalTime().toString())
        }
    }

    @Test fun minskWindowsUncertaintyGroupingAndSuffixes() {
        for (vector in vectors.objects("cases")) {
            val planned = ReminderPlanner.plan(state(vector.strings("selected")), Instant.parse(vector.text("now")))
            val actual = planned.map { (trigger, keys) -> mapOf("at" to trigger.toString(), "keys" to keys) }
            assertEquals(vector.text("case"), vector.objects("groups"), actual)
        }
    }

    @Test fun verifiedSelectionOnlyAndRealWeekNotTheDeviceZone() {
        val document = Fixtures.replace(Fixtures.selected, "notifications.enabled", true)
        val verified = StateVerifier.verify(document)
        val planned = ReminderPlanner.plan(verified, now)
        assertTrue(planned.isNotEmpty())
        assertTrue(planned.values.flatten().all { key -> verified.lessons.any { key.endsWith("/${it.id}") } })
        assertEquals(listOf(at.plusSeconds(7 * 86400)),
            ReminderPlanner.plan(state(filters = mapOf("p" to "even")), now).keys.toList())
        for ((facet, values) in mapOf("sg" to listOf("А"), "c" to listOf("2"), "a" to listOf("АГ"))) {
            assertTrue(ReminderPlanner.plan(state(filters = mapOf(facet to values)), now).isEmpty())
        }
    }

    @Test fun earliestWakeupsShareTheWidgetBudget() {
        val budget = vectors.obj("budget")
        val planned = ReminderPlanner.plan(busyDay(), now)
        assertEquals(budget.number("reminders"), planned.size.toLong())
        assertEquals(budget.number("total"), planned.size + budget.number("widget"))
        assertEquals(Instant.parse("2026-09-01T05:55:00Z"), planned.keys.first())
        assertEquals(planned.keys.first().plusSeconds(48 * 60), planned.keys.last())
        assertEquals(48, WidgetScheduler.reminderLimit(24))
        assertEquals(49, WidgetScheduler.reminderLimit(30))
    }
}
