package io.github.amidrent.fpmi.state

import java.security.MessageDigest
import java.time.DateTimeException
import java.time.DayOfWeek
import java.time.LocalDate

internal object SnapshotVerifier {
    private val hash = Regex("[0-9a-f]{64}")
    private val id = Regex("[0-9a-f]{12}(?:#(?:[2-9]|[1-9][0-9]+))?")
    private val clock = Regex("(?:[01][0-9]|2[0-3]):[0-5][0-9]")
    private val civil = Regex("[0-9]{4}-[0-9]{2}-[0-9]{2}")
    private val stamp = Regex("[0-9]{4}-[0-9]{2}-[0-9]{2}T(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](?:\\.[0-9]+)?Z")
    private val groupNumber = Regex("[0-9]+")
    private val mutable = setOf("start", "end", "altTime", "roomRaw", "building", "teachers")
    private val folder = Regex("https://([a-z0-9.-]+)(?::443)?(/[a-zA-Z0-9._~/-]*)?")
    private val label = Regex("[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?")
    private val topLevel = Regex("[a-z]{2,63}")

    fun contentHash(schedule: JsonObject): String {
        val payload = listOf("semesterConfig", "books", "slots").associateWith { schedule[it] }
        val ascii = StrictJson.encode(payload, canonical = true)
        return MessageDigest.getInstance("SHA-256").digest(ascii.toByteArray())
            .joinToString("") { (it.toInt() and 255).toString(16).padStart(2, '0') }
    }

    private fun date(value: String): LocalDate {
        require(civil.matches(value) && !value.startsWith("0000-"))
        return try { LocalDate.parse(value) } catch (_: DateTimeException) {
            throw IllegalArgumentException("Invalid civil date")
        }
    }

    private fun stampKey(value: String): String {
        require(stamp.matches(value))
        date(value.take(10))
        // Keep precision beyond milliseconds. .1Z and .100Z denote the same instant.
        return value.take(19) + value.substringAfter('.', "").removeSuffix("Z").trimEnd('0')
    }

    fun requireFresh(next: JsonObject, current: JsonObject) {
        val a = next.obj("version")
        val b = current.obj("version")
        if (a["contentHash"] == b["contentHash"]) {
            // Preserve the last meaningful diff, bells and publication timestamp too.
            require(next == current)
        } else {
            require(stampKey(a.text("generatedAt")) > stampKey(b.text("generatedAt")))
        }
    }

    fun verify(snapshot: JsonObject): Semester {
        snapshot.closed("version", "schedule", "diff")
        val version = snapshot.obj("version")
        val schedule = snapshot.obj("schedule")
        val diff = snapshot.obj("diff")
        StrictJson.bounded(StrictJson.encode(version), StrictJson.VERSION)
        StrictJson.bounded(StrictJson.encode(schedule), StrictJson.SCHEDULE)
        StrictJson.bounded(StrictJson.encode(diff), StrictJson.DIFF)
        version.closed("schemaVersion", "contentHash", "generatedAt", "slotCount", "diffCount")
        schedule.closed("schemaVersion", "contentHash", "generatedAt", "semesterConfig", "books", "syncWarnings", "slots", "bells", "facets")
        diff.closed("generatedAt", "previousHash", "currentHash", "added", "removed", "changed")
        require(version["schemaVersion"] == 1L && schedule["schemaVersion"] == 1L)
        val generatedAt = version.text("generatedAt")
        stampKey(generatedAt)
        require(schedule["generatedAt"] == generatedAt && diff["generatedAt"] == generatedAt)
        val digest = version.text("contentHash")
        require(hash.matches(digest) && schedule["contentHash"] == digest && diff["currentHash"] == digest)
        diff["previousHash"]?.let { require(hash.matches(it.text())) }
        val term = semester(schedule.obj("semesterConfig"))
        val books = schedule.objects("books")
        require(books.size == 4)
        for (book in books) {
            book.closed("id", "name", "course", "semester")
            book.text("id"); book.text("name")
            book.number("course", 1, 4); book.number("semester", 1, 8)
        }
        schedule.strings("syncWarnings")
        val slots = schedule.objects("slots")
        require(version.number("slotCount", 1) == slots.size.toLong())
        val index = HashMap<String, JsonObject>()
        for (slot in slots) require(index.put(verifySlot(slot), slot) == null)
        verifyBells(schedule.objects("bells"))
        verifyFacets(schedule.obj("facets"), slots)
        verifyDiff(diff, index, version.number("diffCount"))
        require(contentHash(schedule) == digest)
        return term
    }

    private fun semester(config: JsonObject): Semester {
        config.closed("year", "term", "semesterStart", "semesterEnd", "evenWeekStart", "folderUrl", optional = "bookIds")
        config.text("year")
        require(config["term"] == "autumn" || config["term"] == "spring")
        if ("bookIds" in config) require(config.obj("bookIds").values.all { it is String })
        val match = requireNotNull(folder.matchEntire(config.text("folderUrl")))
        val host = match.groupValues[1]
        val labels = host.split('.')
        require(host.length <= 253 && labels.size >= 2 && topLevel.matches(labels.last()))
        require(labels.all { label.matches(it) && !it.startsWith("xn--") })
        val path = match.groupValues[2]
        require("//" !in path && path.split('/').none { it == "." || it == ".." })
        val term = Semester(date(config.text("semesterStart")), date(config.text("semesterEnd")), date(config.text("evenWeekStart")))
        require(term.start <= term.end && term.evenWeekStart.dayOfWeek == DayOfWeek.MONDAY)
        return term
    }

    private fun verifyBells(bells: List<JsonObject>) {
        require(bells.size == 8)
        var previousEnd = ""
        bells.forEachIndexed { i, bell ->
            bell.closed("pair", "start", "end")
            val start = bell.text("start")
            val end = bell.text("end")
            require(bell["pair"] == i + 1L && clock.matches(start) && clock.matches(end))
            require(previousEnd <= start && start < end)
            previousEnd = end
        }
    }

    private fun verifySlot(slot: JsonObject): String {
        slot.closed("id", "course", "weekday", "discipline", "kind", "phase", "phaseInferred", "ambiguities", "groupKeys",
            "groups", "teachers", "roomRaw", "building", "roomNumber", "rooms", "bounds", "explicitDates", "start", "end", "altTime")
        val key = slot.text("id")
        require(id.matches(key))
        slot.number("course", 1, 4); slot.number("weekday", 1, 7)
        slot.text("discipline"); slot.text("building"); slot.bool("phaseInferred")
        require(slot.text("kind") in TimeAndProjection.kinds)
        require(slot.text("phase") in listOf("even", "odd", "every", "conflict"))
        for (field in listOf("ambiguities", "groupKeys", "teachers", "rooms")) slot.strings(field)
        slot["roomRaw"]?.text(); slot["roomNumber"]?.text()
        val groups = slot.objects("groups")
        require(groups.isNotEmpty())
        for (group in groups) {
            group.closed("group", "subgroup", "stream", optional = "department")
            group.text("group"); group["subgroup"]?.text(); group["stream"]?.text()
            if ("department" in group) group.text("department")
        }
        val bounds = slot.obj("bounds")
        bounds.closed("from", "to")
        bounds.values.forEach { it?.let { value -> date(value.text()) } }
        slot.strings("explicitDates").forEach { date(it) }
        fun interval(time: JsonObject) {
            time["start"]?.let { require(clock.matches(it.text())) }
            time["end"]?.let { require(clock.matches(it.text())) }
        }
        interval(slot)
        slot["altTime"]?.obj()?.let { it.closed("start", "end"); interval(it) }
        return key
    }

    private fun verifyFacets(facets: JsonObject, slots: List<JsonObject>) {
        val groups = slots.flatMap { it.objects("groups") }
        val numbers = groups.map { it.text("group") }.distinct()
        require(numbers.all { groupNumber.matches(it) })
        // Numeric Python ordering without truncating long group strings to Int.
        val numeric = compareBy<String> { it.trimStart('0').length }.thenBy { it.trimStart('0') }
        fun sorted(values: List<String>) = values.distinct().sortedWith(StrictJson.codePoints)
        fun groupValues(field: String) = sorted(groups.mapNotNull { (it[field] as? String)?.takeIf(String::isNotEmpty) })
        val expected = mapOf(
            "courses" to slots.map { it.number("course") }.distinct().sorted(),
            "groups" to numbers.sortedWith(numeric), "subgroups" to groupValues("subgroup"),
            "streams" to groupValues("stream"), "departments" to groupValues("department"),
            "teachers" to sorted(slots.flatMap { it.strings("teachers") }),
            "disciplines" to sorted(slots.map { it.text("discipline") }),
            "kinds" to sorted(slots.map { it.text("kind") }),
            "buildings" to sorted(slots.map { it.text("building") }),
            "rooms" to sorted(slots.flatMap { it.strings("rooms") }),
        )
        require(facets == expected)
    }

    private fun verifyDiff(diff: JsonObject, slots: Map<String, JsonObject>, count: Long) {
        val ids = mutableSetOf<String>()
        for (slot in diff.objects("added")) {
            val key = slot.text("id")
            require(ids.add(key) && slots[key] == slot)
        }
        for (slot in diff.objects("removed")) {
            val key = verifySlot(slot)
            require(ids.add(key) && key !in slots)
        }
        for (change in diff.objects("changed")) {
            change.closed("id", "before", "after", "fields")
            val key = change.text("id")
            val before = change.obj("before")
            val after = change.obj("after")
            require(ids.add(key) && verifySlot(before) == key && slots[key] == after)
            val fields = change.strings("fields")
            require(fields.isNotEmpty() && fields.size == fields.toSet().size)
            require(fields.toSet() == mutable.filter { before[it] != after[it] }.toSet())
        }
        require(count == ids.size.toLong())
    }
}
