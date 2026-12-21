package io.github.amidrent.fpmi.state

import java.net.URLEncoder
import java.text.Collator
import java.text.RuleBasedCollator
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.temporal.ChronoUnit
import java.util.Locale

internal data class Semester(val start: LocalDate, val end: LocalDate, val evenWeekStart: LocalDate) {
    fun parity(date: LocalDate): String {
        val days = ChronoUnit.DAYS.between(evenWeekStart, date)
        return if (Math.floorDiv(days, 7L) % 2L == 0L) "even" else "odd"
    }
}

internal data class Interval(val start: LocalTime?, val end: LocalTime?) {
    val timed: Boolean get() = start != null && end != null && start < end
    fun contains(time: LocalTime) = timed && time >= start && time < end
}

/** Only the verified, ordered selection is exposed to the OS, not teacher/profile data. */
internal class SelectedLesson(slot: JsonObject) {
    val id = slot.text("id")
    val title = TimeAndProjection.widgetSubject(slot.text("discipline"))
    val room = TimeAndProjection.roomLabel(slot)
    val interval = TimeAndProjection.effective(slot)
    val phase = slot.text("phase")
    private val weekday = slot.number("weekday").toInt()
    private val from = slot.obj("bounds")["from"]?.let { LocalDate.parse(it.text()) }
    private val to = slot.obj("bounds")["to"]?.let { LocalDate.parse(it.text()) }
    private val dates = slot.strings("explicitDates").map { LocalDate.parse(it) }.toSet()
    private val ambiguous = slot.strings("ambiguities").any { it == "dates-ambiguous" || it == "bounds-ambiguous" }

    fun entry() = mapOf("id" to id, "title" to title, "room" to room)

    fun occurs(date: LocalDate, semester: Semester, week: String): Boolean {
        if (date < semester.start || date > semester.end || (from != null && date < from) || (to != null && date > to)) return false
        val parity = semester.parity(date)
        if ((week != "all" && week != parity) || !TimeAndProjection.matchesPhase(phase, parity)) return false
        return if (dates.isEmpty()) date.dayOfWeek.value == weekday else date in dates
    }

    fun reminderAt(date: LocalDate, semester: Semester, week: String, leadMinutes: Int): Instant? {
        if (!interval.timed || ambiguous || phase == "conflict" || !occurs(date, semester, week)) return null
        return date.atTime(interval.start).atZone(TimeAndProjection.minsk).toInstant().minusSeconds(leadMinutes * 60L)
    }
}

internal object TimeAndProjection {
    val minsk: ZoneId = ZoneId.of("Europe/Minsk")
    val kinds = mapOf("lecture" to "Лекция", "practice" to "Практика", "lab" to "Лабораторная", "ksr" to "КСР", "other" to "Другое")
    val facets = listOf("c", "s", "g", "sg", "d", "t", "a", "k", "b", "r")
    private val subjects = mapOf(
        "МА" to "Математический анализ", "АГ" to "Аналитическая геометрия", "АиТЧ" to "Алгебра и теория чисел",
        "ДМиМЛ" to "Дискретная математика и логика", "ОиМП" to "Основы и методологии программирования",
        "Англ. Яз" to "Английский язык", "Англ.Яз" to "Английский язык", "ИБГ" to "История белорусской государственности",
        "АиСД" to "Алгоритмы и структуры данных", "ДУ" to "Дифференциальные уравнения", "МВ" to "Методы вычислений",
        "ОС" to "Операционные системы", "ЧМ" to "Численные методы", "ФА" to "Функциональный анализ",
    )

    fun widgetSubject(name: String) = (subjects[name] ?: name)
        .replaceFirst("математика и математическая логика", "математика и логика")

    fun roomLabel(slot: JsonObject): String {
        val number = slot["roomNumber"] as? String
        if (slot["rooms"].array().size == 1 && !number.isNullOrEmpty()) {
            val building = slot.text("building")
            return if (building == "ГК" || building == "Другое" || building.isEmpty()) number else "$number $building"
        }
        return (slot["roomRaw"] as? String).orEmpty().ifEmpty { "Аудитория не указана" }
    }

    // Select the whole alternative, including a missing end, never individual endpoints.
    private fun source(slot: JsonObject) = slot["altTime"]?.obj() ?: slot
    fun effective(slot: JsonObject): Interval = source(slot).let { time ->
        Interval(time["start"]?.let { LocalTime.parse(it.text()) }, time["end"]?.let { LocalTime.parse(it.text()) })
    }

    fun matchesPhase(phase: String, week: String) = week == "all" || phase == "every" || phase == "conflict" || phase == week

    fun profileKey(filters: JsonObject): String {
        // JS URLSearchParams uses application/x-www-form-urlencoded and UTF-16 sort order.
        val params = mutableListOf<String>()
        fun add(key: String, value: String) { params.add("$key=" + URLEncoder.encode(value, "UTF-8")) }
        for (facet in facets) filters.strings(facet).sorted().forEach { add(facet, it) }
        if (filters["p"] != "all") add("p", filters.text("p"))
        if (filters.text("q").isNotEmpty()) add("q", filters.text("q"))
        return params.joinToString("&", "?")
    }

    // ECMAScript whitespace, including no-break space and BOM.
    private val separators = Regex("[.\\t-\\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff-]+")
    private fun textKey(s: String) = s.lowercase(Locale.ROOT).replace('ё', 'е').replace(separators, "")

    private class Matcher(filters: JsonObject) {
        private val values = facets.associateWith { filters.strings(it).toSet() }
        private val phase = filters.text("p")
        private val query = textKey(filters.text("q"))
        private fun accepts(key: String, value: Any?): Boolean {
            val set = values.getValue(key)
            return set.isEmpty() || (value is String && value.isNotEmpty() && value in set)
        }

        fun matches(s: JsonObject): Boolean {
            if (!accepts("c", s["course"].toString()) || !matchesPhase(s.text("phase"), phase) ||
                !accepts("k", s["kind"]) || !accepts("a", s["discipline"])) return false
            val teachers = s.strings("teachers")
            val wanted = values.getValue("t")
            if (wanted.isNotEmpty() && teachers.none { it in wanted }) return false
            val groups = s.objects("groups")
            if (groups.none { g ->
                accepts("g", g["group"]) && ((g["subgroup"] as? String).isNullOrEmpty() || accepts("sg", g["subgroup"])) &&
                    accepts("s", g["stream"]) && accepts("d", g["department"])
            }) return false

            val rooms = s.strings("rooms")
            val requested = values.getValue("r")
            if (requested.isNotEmpty()) {
                if (rooms.isEmpty()) {
                    val raw = s["roomRaw"] as? String
                    if (raw.isNullOrEmpty() || raw !in requested || !accepts("b", s["building"])) return false
                } else if (rooms.none { it in requested && accepts("b", it.substringBefore(' ')) }) return false
            }
            if (!accepts("b", s["building"]) && rooms.none { accepts("b", it.substringBefore(' ')) }) return false
            if (query.isEmpty()) return true
            val terms = buildList {
                add(s.text("discipline")); addAll(teachers); add(s["roomRaw"] as? String ?: "")
                add(s.text("building")); addAll(rooms); add(kinds.getValue(s.text("kind"))); addAll(s.strings("groupKeys"))
                for (group in groups) {
                    add(group["stream"] as? String ?: ""); add(group["department"] as? String ?: "")
                    add("группа ${group["group"]}${group["subgroup"] ?: ""}")
                }
            }
            return textKey(terms.joinToString("|")).contains(query)
        }
    }

    // Android and WebView use ICU. OpenJDK's Russian collation instead puts
    // Latin first and ignores spaces/hyphens at primary strength. Tailor only
    // that provider so JVM readers validate the very same byTime projection.
    private val russianOrder: Collator by lazy {
        val ru = Collator.getInstance(Locale.forLanguageTag("ru"))
        if (ru is RuleBasedCollator && ru.compare("Я", "A") > 0) {
            val latin = ('a'..'z').joinToString("") { "<$it,${it.uppercaseChar()}" }
            RuleBasedCollator(ru.rules + "&'_' < ' ' < '-' & Я" + latin)
        } else ru
    }

    fun project(slots: List<JsonObject>, active: JsonObject?): List<SelectedLesson> {
        if (active == null) return emptyList()
        val matcher = Matcher(active)
        val russian = russianOrder.clone() as Collator
        val byTime = compareBy<JsonObject> { source(it)["start"] as? String ?: "99" }
            .thenBy { it.number("course") }
            .thenComparator { a, b -> russian.compare(a["discipline"], b["discipline"]) }
            .thenBy { it.text("id") }
        return slots.filter(matcher::matches).sortedWith(byTime).map(::SelectedLesson)
    }
}
