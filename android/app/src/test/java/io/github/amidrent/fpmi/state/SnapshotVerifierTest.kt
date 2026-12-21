package io.github.amidrent.fpmi.state

import io.github.amidrent.fpmi.state.Fixtures.faculty
import io.github.amidrent.fpmi.state.Fixtures.initial
import io.github.amidrent.fpmi.state.Fixtures.replace
import io.github.amidrent.fpmi.state.Fixtures.selected
import io.github.amidrent.fpmi.state.Fixtures.snapshot
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test
import java.security.MessageDigest

class SnapshotVerifierTest {
    @Test fun strictJsonHonorsWireLimitsAndDecodedKeys() {
        val invalid = listOf("", "{}[]", "[1,]", "[+1]", "[01]", "1.", "1e999", "-Infinity", "NaN", "\"\\uD800\"",
            "\"\\uDC00\"", "\"\\u00+2\"", "\"x\ny\"", "{\"x\":null,\"x\":1}", "[{\"x\":1,\"\\u0078\":2}]",
            "[".repeat(33) + "]".repeat(33))
        for (bad in invalid) assertThrows(IllegalArgumentException::class.java) { StrictJson.parse(bad) }
        StrictJson.parse("[".repeat(32) + "]".repeat(32))
        StrictJson.parse("[{\"x\":\"\\\"x\\\":{}\"},{\"x\":null}]")
        val badBytes = byteArrayOf(34, -1, 34)
        assertThrows(IllegalArgumentException::class.java) { StrictJson.read(badBytes.inputStream(), 3) }
        assertThrows(IllegalArgumentException::class.java) { StrictJson.parse("\"Я\"", 3) }
        val limits = mapOf("version" to 16384, "schedule" to 2097152, "diff" to 4194304, "state" to 8388608)
        for ((name, limit) in limits) {
            val text = "{" + " ".repeat(limit - 1) + "}"
            assertThrows(IllegalArgumentException::class.java) { StrictJson.read(text.byteInputStream(), limit) }
            assertThrows(IllegalArgumentException::class.java) { StrictJson.parse("{\"$name\":$text}") }
        }
    }

    @Test fun hashesPythonPublicationsAndUtf16Escapes() {
        SnapshotVerifier.verify(snapshot)
        val publication = Fixtures.tracked()
        val schedule = publication.obj("schedule")
        val version = publication.obj("version")
        val hash = SnapshotVerifier.contentHash(schedule)
        assertEquals(version.text("contentHash"), hash)
        SnapshotVerifier.verify(publication)
        // Keep the parity pin for this publication without freezing future data refreshes.
        if (version["generatedAt"] == "2026-12-20T07:24:21Z") {
            assertEquals("36b973bf179ed25e3d986e029560d4b38a700cff2b1a96079cbafa02902bcfed", hash)
            val ids = TimeAndProjection.project(schedule.objects("slots"), faculty).joinToString(",") { it.id }
            val order = MessageDigest.getInstance("SHA-256").digest(ids.toByteArray())
                .joinToString("") { (it.toInt() and 255).toString(16).padStart(2, '0') }
            assertEquals("525168c452b03010fa16fd4dc904c13a738d5f9302cf1774f61d4b2b390cfa5c", order)
        }
        val ids = mapOf("2" to "Б", "10" to "А\u007f", "1" to "📖", "\ue001" to "\u2028", "📅" to "test")
        val special = replace(snapshot, "schedule.semesterConfig.bookIds", ids)
        assertEquals("3dd56654646152c8839f091b4c442cc4c8f2985a57c5697ed634a09f2dbf296f",
            SnapshotVerifier.contentHash(special.obj("schedule")))
    }

    @Test fun rejectsEveryMalformedPublicationAndRollbackVector() {
        val malformed = Fixtures.load("malformed").obj()
        for (mutation in malformed.objects("mutations")) {
            val candidate = replace(snapshot, mutation.text("path"), mutation["value"])
            val updated = if (mutation["rehash"] == true) Fixtures.rehash(candidate) else candidate
            assertThrows(mutation.text("case"), IllegalArgumentException::class.java) { SnapshotVerifier.verify(updated) }
        }
        for (marker in malformed.objects("markers")) {
            val candidate = snapshot + ("version" to marker)
            assertThrows(marker.text("case"), IllegalArgumentException::class.java) { SnapshotVerifier.requireFresh(candidate, snapshot) }
        }
        SnapshotVerifier.verify(replace(snapshot, "schedule.bells.1.start", "09:40"))
        for (invalid in listOf("2026-02-29T00:00:00Z", "2026-09-01T24:00:00Z", "2026-09-01T12:00:00+00:00", "2026-09-01")) {
            val bad = listOf("schedule", "diff", "version").fold(snapshot) { s, name -> replace(s, "$name.generatedAt", invalid) }
            assertThrows(IllegalArgumentException::class.java) { SnapshotVerifier.verify(bad) }
        }
        val later = replace(snapshot, "version.generatedAt", "2026-09-01T00:00:00.0012Z")
        val earlier = replace(replace(snapshot, "version.contentHash", "a".repeat(64)), "version.generatedAt", "2026-09-01T00:00:00.0011Z")
        SnapshotVerifier.requireFresh(later, earlier)
        assertThrows(IllegalArgumentException::class.java) { SnapshotVerifier.requireFresh(earlier, later) }
    }

    @Test fun validatesCompleteDiffNotJustItsCount() {
        val (after, added, old) = Fixtures.slots
        val change = mapOf("id" to after["id"], "before" to (after + ("start" to "09:00")), "after" to after, "fields" to listOf("start"))
        val diff = snapshot.obj("diff") + mapOf("previousHash" to "a".repeat(64), "added" to listOf(added),
            "removed" to listOf(old + ("id" to "123456abcdef")), "changed" to listOf(change))
        val valid = replace(snapshot, "version.diffCount", 3L) + ("diff" to diff)
        SnapshotVerifier.verify(valid)
        val errors = mapOf("changed.0.id" to added["id"], "changed.0.before.id" to added["id"], "changed.0.after.start" to "11:00",
            "changed.0.before.end" to "24:00", "changed.0.fields" to listOf("end"), "removed.0.id" to old["id"],
            "added.0" to after, "schemaVersion" to 1L)
        for ((path, value) in errors) assertThrows(path, IllegalArgumentException::class.java) {
            SnapshotVerifier.verify(replace(valid, "diff.$path", value))
        }
        assertThrows(IllegalArgumentException::class.java) {
            SnapshotVerifier.verify(replace(valid, "diff.changed.0.fields", listOf("start", "start")))
        }
    }

    @Test fun closedStateProfilesAndExactSelection() {
        StateVerifier.verify(selected)
        val profile = mapOf("name" to "Все", "filters" to faculty)
        val pinned = selected + mapOf("profiles" to listOf(profile), "homeKey" to "?")
        for (lead in listOf(5L, 10L, 15L)) StateVerifier.verify(pinned + ("notifications" to mapOf("enabled" to true, "leadMinutes" to lead)))
        val errors = mapOf("extra" to 1L, "revision" to 0L, "timeZone" to "UTC", "schemaVersion" to 2L,
            "density" to "auto", "tourDone" to 1L, "appearance.mode" to "auto", "notifications.leadMinutes" to 30L,
            "profiles" to listOf(profile, profile), "profiles.0.name" to "A\u2192B", "profiles.0.filters.k" to listOf("bad"),
            "homeKey" to "?c=2", "active.other" to true, "active" to (faculty - "q"), "selection.0.title" to "T1",
            "selection.0.room" to "999", "selection.0.id" to "000000000000", "selection.0.extra" to true,
            "selection" to Fixtures.vectors("projection").reversed())
        for ((path, value) in errors) assertThrows(path, IllegalArgumentException::class.java) {
            StateVerifier.verify(replace(pinned, path, value))
        }
        assertThrows(IllegalArgumentException::class.java) { StateVerifier.verify(replace(initial, "notifications.enabled", true)) }
        assertThrows(IllegalArgumentException::class.java) { StateVerifier.verify(selected + ("active" to null)) }
        assertThrows(IllegalArgumentException::class.java) { StateVerifier.verify(initial - "active") }
    }
}
