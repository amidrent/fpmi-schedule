package io.github.amidrent.fpmi.state

import java.util.Collections

/** One verified generation. Background consumers use lessons, never unfiltered slots. */
internal class NativeStateSnapshot internal constructor(
    internal val document: JsonObject,
    val semester: Semester,
    lessons: List<SelectedLesson>,
) {
    val revision = document.number("revision", 1)
    val lessons: List<SelectedLesson> = Collections.unmodifiableList(lessons)
    val hasActive = document["active"] != null
    val week = document["active"]?.obj()?.text("p") ?: "all"
    val enabled = document.obj("notifications").bool("enabled")
    val leadMinutes = document.obj("notifications").number("leadMinutes").toInt()
    val palette = document.obj("appearance").text("palette")
    val mode = document.obj("appearance").text("mode")
    fun encode(): String = StrictJson.bounded(StrictJson.encode(document), StrictJson.STATE)
}

internal object StateVerifier {
    fun initial(snapshot: JsonObject) = verify(mapOf(
        "schemaVersion" to 1L, "revision" to 1L, "timeZone" to "Europe/Minsk", "snapshot" to snapshot,
        "active" to null, "profiles" to emptyList<JsonObject>(), "homeKey" to "", "density" to "standard", "tourDone" to false,
        "appearance" to mapOf("palette" to "graphite", "mode" to "system"),
        "notifications" to mapOf("enabled" to false, "leadMinutes" to 5L), "selection" to emptyList<JsonObject>(),
    ))

    private fun checkFilters(filters: JsonObject) {
        filters.closed(*TimeAndProjection.facets.toTypedArray(), "p", "q")
        filters.text("q")
        require(filters.text("p") in listOf("all", "odd", "even"))
        for (key in TimeAndProjection.facets) {
            val values = filters.strings(key)
            if (key == "k") require(values.all { it in TimeAndProjection.kinds })
        }
    }

    fun verify(document: JsonObject): NativeStateSnapshot {
        document.closed("schemaVersion", "revision", "timeZone", "snapshot", "active", "profiles", "homeKey", "density",
            "tourDone", "appearance", "notifications", "selection")
        require(document["schemaVersion"] == 1L && document["timeZone"] == "Europe/Minsk")
        document.number("revision", 1)
        document.bool("tourDone")
        require(document.text("density") in listOf("standard", "compact"))
        val appearance = document.obj("appearance")
        appearance.closed("palette", "mode")
        require(appearance.text("palette") in listOf("graphite", "onyx", "stone", "twilight"))
        require(appearance.text("mode") in listOf("system", "light", "dark"))
        val notifications = document.obj("notifications")
        notifications.closed("enabled", "leadMinutes")
        require(notifications.number("leadMinutes") in listOf(5L, 10L, 15L))
        val active = document["active"]?.obj()
        require(!notifications.bool("enabled") || active != null)
        active?.let(::checkFilters)
        val keys = mutableSetOf<String>()
        for (profile in document.objects("profiles")) {
            profile.closed("name", "filters")
            val name = profile.text("name")
            require('\u00b7' !in name && '\u2192' !in name)
            val filters = profile.obj("filters")
            checkFilters(filters)
            require(keys.add(TimeAndProjection.profileKey(filters)))
        }
        val home = document.text("homeKey")
        require(home.isEmpty() || home in keys)
        val snapshot = document.obj("snapshot")
        val semester = SnapshotVerifier.verify(snapshot)
        val lessons = TimeAndProjection.project(snapshot.obj("schedule").objects("slots"), active)
        // Exact structural equality also excludes unknown fields, duplicate IDs,
        // forged labels, missing lessons or a reordered projection.
        require(document["selection"] == lessons.map { it.entry() })
        return NativeStateSnapshot(document, semester, lessons)
    }
}
