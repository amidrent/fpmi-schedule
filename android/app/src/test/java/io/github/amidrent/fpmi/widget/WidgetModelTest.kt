package io.github.amidrent.fpmi.widget

import io.github.amidrent.fpmi.state.Fixtures
import io.github.amidrent.fpmi.state.JsonObject
import io.github.amidrent.fpmi.state.NativeStateSnapshot
import io.github.amidrent.fpmi.state.SelectedLesson
import io.github.amidrent.fpmi.state.SnapshotVerifier
import io.github.amidrent.fpmi.state.StateVerifier
import io.github.amidrent.fpmi.state.TimeAndProjection
import io.github.amidrent.fpmi.state.array
import io.github.amidrent.fpmi.state.number
import io.github.amidrent.fpmi.state.obj
import io.github.amidrent.fpmi.state.objects
import io.github.amidrent.fpmi.state.strings
import io.github.amidrent.fpmi.state.text
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

class WidgetModelTest {
    private val vectors = Fixtures.load("widget").obj()
    private val term = SnapshotVerifier.verify(Fixtures.snapshot)

    private fun project(vector: JsonObject): WidgetModel {
        val now = Instant.parse(vector.text("instant"))
        if (vector["kind"] == "UNAVAILABLE") return WidgetModel.project(null, now)
        val active = if (vector["selected"] == null) null else Fixtures.faculty + ("p" to (vector["week"] ?: "all"))
        val slots = if (active == null) emptyList() else vector.strings("selected").map { id ->
            Fixtures.slots.first() + vectors.obj("base") + vectors.obj("lessons").obj(id) + ("id" to id)
        }
        val state = NativeStateSnapshot(Fixtures.initial + ("active" to active), term, TimeAndProjection.project(slots, active))
        return WidgetModel.project(state, now)
    }

    @Test fun sharedAgendaVectors() {
        for (vector in vectors.objects("cases")) {
            val name = vector.text("case")
            val model = project(vector)
            fun expect(key: String, value: Any?) = assertEquals("$name: $key", vector[key], value)
            expect("kind", model.kind.name)
            expect("label", model.label)
            expect("transition", model.nextTransition?.toString())
            expect("countdown", model.countdownTo?.toString())
            expect("current", model.primary?.id)
            expect("range", model.primary?.range)
            expect("room", model.primary?.room)
            expect("following", model.following?.id)
            expect("date", model.preview?.toString())
            expect("dateLabel", model.dateLabel)
            expect("summary", model.summary?.label)
            val gaps = vector["gaps"]?.array().orEmpty().map { it.obj() }
            val actual = model.summary?.gaps.orEmpty()
            assertEquals(name, gaps.size, actual.size)
            for ((expected, gap) in gaps.zip(actual)) {
                assertEquals(name, expected.text("start"), gap.start.toString())
                assertEquals(name, expected.number("minutes").toInt(), gap.minutes)
                assertEquals(name, expected.text("beforeId"), gap.beforeId)
            }
            assertEquals(name, gaps.maxOfOrNull { it.number("minutes").toInt() }, model.summary?.longest?.minutes)
            val progress = vector["progress"]?.array()?.map { (it as Long).toDouble() }
            assertEquals(name, if (progress == null) 0.0 else progress[0] / progress[1], model.progress, 1e-9)
            if (model.kind == Metric.BREAK) assertEquals(name, progress!![1].toInt(), model.breakMinutes)
            for (rich in listOf(false, true)) {
                val copy = model.description(rich)
                assertTrue(name, model.label in copy)
                assertFalse(name, listOf("ГК", "T2", "\u00b7", "\u2192").any { it in copy })
                model.dateLabel?.let { assertTrue(name, it in copy) }
                model.primary?.let { assertTrue(name, it.range in copy && it.room in copy) }
            }
        }
    }

    @Test fun rawRoomAndTitleRemainBoundedAndFreeOfMainBuildingAndSeparators() {
        val source = Fixtures.slots.first() + mapOf("discipline" to "Курс\u00b7А\u2192Б\n" + "Я".repeat(500),
            "roomRaw" to "ГК 438 / 440 ГК", "teachers" to listOf("Private"))
        val lesson = WidgetLesson(SelectedLesson(source))
        assertEquals("438 / 440", lesson.room)
        assertTrue(lesson.title.startsWith("Курс А Б "))
        assertTrue(lesson.title.length <= 200)
        assertFalse("Private" in lesson.description)
    }

    @Test fun trackedPublicationNeverFallsBackToUnselectedFacultyLessons() {
        val initial = StateVerifier.initial(Fixtures.tracked())
        val state = StateVerifier.verify(initial.document + mapOf(
            "active" to (Fixtures.faculty + ("c" to listOf("99"))),
            "profiles" to listOf(mapOf("name" to "Private", "filters" to Fixtures.faculty)),
        ))
        val empty = WidgetModel.project(state, Instant.parse("2026-09-07T06:00:00Z"))
        assertNull(empty.primary)
        assertEquals("Сегодня без пар", empty.description(true))
        val all = TimeAndProjection.project(initial.document.obj("snapshot").obj("schedule").objects("slots"), Fixtures.faculty)
        val faculty = StateVerifier.verify(state.document + mapOf("active" to Fixtures.faculty, "selection" to all.map { it.entry() }))
        val frame = WidgetModel.project(faculty, Instant.parse("2026-09-07T06:00:00Z"))
        assertTrue(frame.primary != null)
        assertFalse("Private" in frame.description(true))
    }

    @Test fun hostBoundsSelectLayoutAndBoundEveryRaster() {
        assertEquals(WidgetBounds.from(250, 110), WidgetBounds.from(0, 0))
        assertTrue(WidgetBounds.from(250, 110).rich)
        assertFalse(WidgetBounds.from(110, 40).rich)
        assertFalse(WidgetBounds.from(110, 180).rich)
        assertFalse(WidgetBounds.from(320, 60).rich)
        for (width in listOf(0, 110, 220, 250, 387, Int.MAX_VALUE)) {
            for (height in listOf(0, 40, 100, 156, 280, Int.MAX_VALUE)) {
                for (density in listOf(.75f, 1f, 2.75f, 4f, 8f)) for (clock in listOf(true, false)) {
                    val raster = WidgetBounds.from(width, height).raster(density, clock)
                    assertTrue(raster.width * raster.height * 4 in 1..(768 * 1024))
                }
            }
        }
    }

    @Test fun longSubjectGivesWayToRoomAndTimeAtLargerFontScales() {
        val long = requireNotNull(project(vectors.objects("cases").first { it["current"] == "long" }).primary)
        for (scale in listOf(1f, 1.3f, 2f)) {
            val measure = { text: String -> text.length * 5f * scale }
            val row = LessonRow(long.range, long.title, long.room).fit(240f, 6f, measure)
            assertEquals("08:15–11:00", row.time)
            assertEquals("1008 ФМО", row.room)
            assertTrue(row.title.endsWith('…'))
            assertTrue(measure(row.time + row.title + row.room) + 12f <= 240f)
            assertEquals("МА", fitTitle("МА", 32f, measure))
            assertEquals("", fitTitle("МА", 0f, measure))
        }
        assertEquals("А…", fitTitle("А\uD83D\uDCD5АБ", 3f) { it.length.toFloat() })
    }

    @Test fun allEightPalettesAndSystemNightChanges() {
        val surfaces = mapOf(
            "graphite" to listOf(0xFFFFFFFF, 0xFF161618), "onyx" to listOf(0xFFF5F5F7, 0xFF111113),
            "stone" to listOf(0xFFF7F8FA, 0xFF21242A), "twilight" to listOf(0xFFF7F9FE, 0xFF37416E),
        )
        val levels = mutableSetOf<Int>()
        for ((name, colors) in surfaces) for ((index, mode) in listOf("light", "dark").withIndex()) {
            val palette = WidgetPalette.resolve(name, mode, index == 0)
            assertEquals(colors[index].toInt(), palette.surface)
            assertEquals(palette, WidgetPalette.resolve(name, "system", index == 1))
            assertTrue(levels.add(palette.level))
        }
        assertEquals((0..7).toSet(), levels)
    }
}
