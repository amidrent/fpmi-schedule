package io.github.amidrent.fpmi.state

import io.github.amidrent.fpmi.state.Fixtures.initial
import io.github.amidrent.fpmi.state.Fixtures.replace
import io.github.amidrent.fpmi.state.Fixtures.selected
import io.github.amidrent.fpmi.state.Fixtures.snapshot
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.io.IOException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class StateStoreTest {
    @get:Rule val files = TemporaryFolder()
    private val directory get() = File(files.root, "schedule")
    private val primary get() = File(directory, "native-state.json")
    private val backup get() = File(directory, "native-state.prev.json")
    private val store by lazy { StateStore(files.root) { snapshot } }
    private val observed = mutableListOf<Long>()
    private val cleanup = mutableListOf<() -> Unit>()
    private val enabled = replace(selected, "notifications.enabled", true)

    @Before fun register() {
        cleanup.add(StateObservers.subscribe { throw IllegalStateException("Observer unavailable") })
        cleanup.add(StateObservers.subscribe { state ->
            // A read inside the callback must see the already replaced file.
            if (store.read()?.revision == state.revision) observed.add(state.revision)
        })
    }

    @After fun unregister() = cleanup.forEach { it() }

    private fun commit(expected: Long, value: JsonObject) = store.commit(expected, StrictJson.encode(value + ("revision" to expected + 1)))

    @Test fun seedCasSkippedAndInvalidCommitsOnlyNotifyAfterRename() {
        assertNull(store.read())
        val seed = store.readOrSeed()
        assertEquals(1L, seed.revision)
        assertEquals(5, seed.leadMinutes)
        assertFalse(seed.enabled || seed.hasActive)
        assertTrue(seed.lessons.isEmpty())
        assertEquals("graphite", seed.palette)
        assertEquals("system", seed.mode)
        assertTrue(observed.isEmpty())
        assertThrows(IllegalArgumentException::class.java) { commit(0, enabled) }
        assertEquals(1L, commit(0, initial))
        assertEquals(1L, commit(1, initial))
        assertThrows(RevisionConflict::class.java) { commit(0, initial) }
        assertThrows(IllegalArgumentException::class.java) { store.commit(1, seed.encode()) }
        assertThrows(IllegalArgumentException::class.java) { store.commit(1, "{bad") }
        for ((path, value) in mapOf("selection.0.title" to "wrong", "selection.0.room" to "wrong", "schemaVersion" to 2L,
            "snapshot.schedule.bells.0.pair" to 3L, "snapshot.schedule.facets.rooms" to emptyList<String>(),
            "snapshot.schedule.books.0.name" to "changed", "snapshot.version.contentHash" to "a".repeat(64))) {
            assertThrows(IllegalArgumentException::class.java) { commit(1, replace(selected, path, value)) }
        }
        assertEquals(listOf(1L), observed)
        assertEquals(2L, commit(1, enabled))
        assertTrue(requireNotNull(store.read()).enabled)
        assertEquals(listOf(1L, 2L), observed)
        assertEquals(1L, StrictJson.parse(backup.readText()).obj()["revision"])
        unregister()
        assertEquals(3L, commit(2, selected))
        assertEquals(listOf(1L, 2L), observed)
    }

    @Test fun observerCanWaitForAReaderOnAnotherThread() {
        val pool = Executors.newSingleThreadExecutor()
        var revision: Long? = null
        cleanup.add(StateObservers.subscribe {
            revision = pool.submit<Long?> { store.read()?.revision }.get(5, TimeUnit.SECONDS)
        })
        try {
            commit(0, initial)
            assertEquals(1L, revision)
        } finally { pool.shutdownNow() }
    }

    @Test fun competingWritersShareOneCasEvenWithSeparateReaders() {
        commit(0, initial)
        val start = CountDownLatch(1)
        val pool = Executors.newFixedThreadPool(2)
        try {
            val competitors = listOf(enabled, selected).map { state -> pool.submit<Boolean> {
                start.await()
                try {
                    StateStore(files.root) { snapshot }.commit(1, StrictJson.encode(state + ("revision" to 2L)))
                    true
                } catch (_: RevisionConflict) { false }
            } }
            start.countDown()
            assertEquals(1, competitors.count { it.get(30, TimeUnit.SECONDS) })
            assertEquals(listOf(1L, 2L), observed)
        } finally { pool.shutdownNow() }
    }

    @Test fun corruptionFallsBackWithoutRevivingWithdrawnConsent() {
        commit(0, initial); commit(1, enabled); commit(2, selected)
        primary.writeBytes(byteArrayOf(0xff.toByte()))
        val recovered = StateStore(files.root) { snapshot }.readOrSeed()
        assertEquals(2L, recovered.revision)
        assertTrue(recovered.hasActive)
        assertFalse(recovered.enabled)
        assertEquals(listOf(1L, 2L, 3L), observed)
        commit(2, recovered.document + ("density" to "compact"))
        assertFalse(requireNotNull(store.read()).enabled)
        assertFalse(StrictJson.parse(backup.readText()).obj().obj("notifications").bool("enabled"))
        primary.writeText("{"); backup.writeText("{}")
        val fallback = store.readOrSeed()
        assertFalse(fallback.enabled || fallback.hasActive)
        assertNull(store.read())
        assertEquals(1L, commit(0, initial))
        assertFalse(store.readOrSeed().enabled)
    }

    @Test fun futureSchemaIsNeverOverwrittenEvenWhenBackupIsValid() {
        commit(0, initial); commit(1, enabled)
        val future = "{\"version\":{\"other\":\"${"x".repeat(StrictJson.VERSION)}\"},\"schemaVersion\":2}"
        primary.writeText(future)
        assertThrows(NewerSchema::class.java) { store.readOrSeed() }
        assertThrows(NewerSchema::class.java) { commit(0, initial) }
        assertEquals(future, primary.readText())
        primary.writeText(StrictJson.encode(initial)); backup.writeText(future)
        assertThrows(NewerSchema::class.java) { commit(1, selected) }
        assertEquals(future, backup.readText())
        assertEquals(listOf(1L, 2L), observed)
    }

    @Test fun interruptedTempAndFailedWritesPreserveTheLastCommittedGeneration() {
        commit(0, initial); commit(1, selected)
        val original = primary.readBytes()
        val distinct = backup.readBytes()
        assertFalse(original.contentEquals(distinct))
        // Crash after fsync but before rename. No temp file has authority.
        val temp = File(directory, "native-state.json.tmp")
        temp.writeText(StrictJson.encode(enabled + ("revision" to 3L)))
        val restarted = StateStore(files.root) { snapshot }
        assertFalse(restarted.readOrSeed().enabled)
        assertEquals(2L, restarted.readOrSeed().revision)
        assertTrue(temp.delete())
        for (file in listOf(backup, primary)) {
            // A directory at the temp pathname makes open fail even under root.
            val blocked = File(directory, file.name + ".tmp")
            assertTrue(blocked.mkdir())
            assertThrows(IOException::class.java) { commit(2, enabled) }
            assertTrue(original.contentEquals(primary.readBytes()))
            assertTrue(distinct.contentEquals(backup.readBytes()))
            assertEquals(listOf(1L, 2L), observed)
            assertTrue(blocked.delete())
        }
        assertEquals(3L, commit(2, enabled))
        assertEquals(listOf(1L, 2L, 3L), observed)
    }

    @Test fun deniedFirstWriteDoesNotPreventOfflineSeedUseOrRetry() {
        assertTrue(directory.createNewFile())
        assertThrows(IOException::class.java) { commit(0, initial) }
        assertTrue(observed.isEmpty())
        assertFalse(store.readOrSeed().enabled)
        assertTrue(directory.delete())
        assertEquals(1L, commit(0, initial))
    }

    @Test fun newerPublicationIsAtomicAndAnOldOrEqualTimeDifferentHashCannotReplaceIt() {
        commit(0, initial); commit(1, enabled)
        val other = Fixtures.rehash(replace(snapshot, "schedule.books.0.name", "Updated"))
        assertThrows(IllegalArgumentException::class.java) { commit(2, enabled + ("snapshot" to other)) }
        val newer = listOf("schedule", "version", "diff").fold(other) { s, key -> replace(s, "$key.generatedAt", "2026-09-02T00:00:00Z") }
        assertEquals(3L, commit(2, enabled + ("snapshot" to newer)))
        assertThrows(IllegalArgumentException::class.java) { commit(3, enabled) }
        assertEquals(listOf(1L, 2L, 3L), observed)
        assertTrue(store.readOrSeed().enabled)
    }
}
