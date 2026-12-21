package io.github.amidrent.fpmi.ota

import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.util.concurrent.Executor

class BootSessionTest {
    @get:Rule val files = TemporaryFolder()
    private val embedded = BundleMeta(1000000L, "0.1.0")
    private val root get() = File(files.root, "ota")
    private val journal get() = Journal.read(File(root, "journal-1000000.json"))
    private var elapsed = 1234L
    private var wall = 100000000L
    private var release = 0
    private var requests = 0
    private var downloads = 0
    private var damaged = false
    private val inline = Executor { it.run() }
    private val network = object : Transport {
        override fun manifest(url: String): ByteArray {
            requests++
            if (release < 0) throw Unavailable(true)
            return Vector.bytes(release)
        }
        override fun archive(manifest: VerifiedManifest, destination: File) {
            downloads++
            destination.writeBytes(if (damaged) Vector.zip().drop(1).toByteArray() else Vector.zip(release))
        }
    }
    private fun open(meta: BundleMeta = embedded, sync: (File) -> Unit = {}) =
        requireNotNull(SlotStore.open(files.root, meta, listOf(Vector.endpoint), Vector.publicKey, sync))
    private fun launch(fallback: Boolean = false, store: SlotStore = open()) = BootSession(embedded, store, fallback) { elapsed }
    private fun BootSession.start() = apply { navigate(); snapshotVerified(); confirm(meta.bundleVersion) }
    private fun BootSession.check(manual: Boolean = true): String? {
        var result: String? = null
        checkUpdates(manual, wall, inline, network) { result = it }
        return result
    }
    private fun staged(): BootSession {
        val apk = launch().start()
        assertEquals("staged", apk.check())
        apk.close()
        return launch()
    }

    @Test fun absentTrustDisablesOnlyOtaAndEmbeddedBootRequiresVerifiedState() {
        for (key in listOf(null, byteArrayOf())) {
            assertNull(SlotStore.open(files.root, embedded, listOf(Vector.endpoint), key) {})
        }
        assertNull(SlotStore.open(files.root, embedded, emptyList(), Vector.publicKey) {})
        assertFalse(root.exists())
        val boot = BootSession(embedded, null, false) { elapsed }
        assertFalse(boot.canWrite())
        assertThrows(Exception::class.java) { boot.confirm(1000000) }
        boot.navigate()
        assertThrows(Exception::class.java) { boot.confirm(1000000) }
        boot.snapshotVerified()
        boot.confirm(1000000)
        assertTrue(boot.canWrite())
        assertEquals("error", boot.check())
        assertEquals(0, requests)
        boot.close()
        assertFalse(boot.canWrite())
    }

    @Test fun markerBeforeNavigationStrictConfirmationNoEarlyStaleWrongOrDuplicateStateWrites() {
        val trial = staged()
        assertEquals("slot-a", journal.pending)
        assertEquals(journal.pending, journal.attempt)
        assertNull(journal.active)
        assertFalse(trial.canWrite())
        assertThrows(Exception::class.java) { trial.confirm(1000001) }
        elapsed += 12000 // pre-navigation verification time is not a failed boot
        trial.navigate()
        assertThrows(Exception::class.java) { trial.confirm(1000001) }
        trial.snapshotVerified()
        assertThrows(Exception::class.java) { trial.confirm(1000000) }
        assertFalse(trial.canWrite())
        elapsed += 7999
        assertFalse(trial.timeout())
        trial.confirm(1000001)
        assertEquals("slot-a", journal.active)
        assertNull(journal.pending)
        assertTrue(trial.canWrite())
        assertThrows(Exception::class.java) { trial.confirm(1000001) }
        elapsed += 29999
        trial.markHealthy()
        assertEquals(journal.active, journal.attempt)
        elapsed++
        trial.markHealthy()
        assertNull(journal.attempt)
        assertFalse(trial.timeout())
        assertEquals("current", trial.check())
        trial.close()
        assertFalse(trial.canWrite())
        val stale = launch()
        stale.navigate(); stale.snapshotVerified(); stale.close()
        assertThrows(Exception::class.java) { stale.confirm(1000001) }
    }

    @Test fun timeoutAtEightSecondsRequiresExplicitRetainedRetryThenBlacklistsAndHigherSerialRescues() {
        val trial = staged()
        trial.navigate(); trial.snapshotVerified()
        elapsed += 8000
        assertThrows(Exception::class.java) { trial.confirm(1000001) }
        assertTrue(trial.timeout())
        assertFalse(trial.timeout())
        assertFalse(trial.crash())
        assertEquals(1, journal.failureCounts[1000001])
        val fallback = launch(fallback = true).start()
        assertNull(fallback.tree)
        assertEquals("error", fallback.check(manual = false))
        assertNull(journal.pending)
        assertEquals("staged", fallback.check())
        assertEquals(1, downloads) // retained and re-verified, not replayed from the server
        val retry = launch()
        retry.navigate()
        assertTrue(retry.crash())
        assertEquals(setOf(1000001L), journal.blacklist)
        val recovered = launch().start()
        assertNull(recovered.tree)
        assertEquals("error", recovered.check())
        assertEquals(1, downloads)
        release = 1
        assertEquals("staged", recovered.check())
        assertEquals(1000002L, journal.highWaterMark)
        val rescued = launch().start()
        assertEquals(1000002L, rescued.meta.bundleVersion)
        rescued.markHealthy(background = true)
        assertEquals(setOf(1000001L), journal.blacklist)
    }

    @Test fun processDeathBeforeOrShortlyAfterConfirmRollsBackButCleanBackgroundDoesNot() {
        val trial = staged()
        trial.navigate() // abrupt death, no callback
        val apk = launch().start()
        assertEquals(embedded, apk.meta)
        assertEquals(1, journal.failureCounts[1000001])
        assertEquals("staged", apk.check())
        launch().start() // dies before 30 seconds
        val restored = launch().start()
        assertEquals(embedded, restored.meta)
        assertTrue(1000001L in journal.blacklist)
        release = 1
        assertEquals("staged", restored.check())
        launch().start().markHealthy(background = true)
        assertNull(journal.attempt)
        assertEquals(1000002L, launch().meta.bundleVersion)
    }

    @Test fun twoSlotsNeverMixAndAReusedFallbackIsUnlinkedBeforeAtomicSwap() {
        val a = staged().start()
        a.markHealthy(background = true)
        release = 1
        assertEquals("staged", a.check())
        assertEquals("slot-a", journal.active)
        assertEquals("slot-b", journal.pending)
        assertEquals(1000001L, a.meta.bundleVersion)
        val b = launch().start()
        assertEquals("slot-a", journal.previousGood)
        assertTrue(b.crash())
        val rolledBack = launch(fallback = true).start()
        assertEquals(1000001L, rolledBack.meta.bundleVersion)
        rolledBack.markHealthy(background = true)
        assertEquals("staged", rolledBack.check())
        val stable = launch().start()
        stable.markHealthy(background = true)
        assertEquals("slot-b", journal.active)
        assertEquals("slot-a", journal.previousGood)
        release = 2
        // Simulate kill after slot rename, before publishing a pending pointer.
        val interrupted = launch(store = open { dir ->
            if (dir == root && journal.previousGood == null && File(root, "slot-a").exists() &&
                File(root, "slot-a/web/bundle-meta.json").readText().contains("1000003")) error("killed")
        }).start()
        interrupted.markHealthy(background = true)
        assertEquals("error", interrupted.check())
        assertNull(journal.pending)
        assertNull(journal.previousGood)
        assertEquals(1000002L, journal.highWaterMark)
        assertEquals(1000002L, launch().meta.bundleVersion)
    }

    @Test fun corruptionNeverBootsAnOrphanOrResetsTheFloorUntilAHigherApk() {
        staged().start().markHealthy(background = true)
        File(root, "slot-a/web/assets/app.js").writeText("broken")
        val boot = launch().start()
        assertEquals(embedded, boot.meta)
        assertEquals("error", boot.check())
        assertEquals(1000001L, journal.highWaterMark)
        val user = File(files.root, "native-state.json").apply { writeText("untouched") }
        File(root, "journal-1000000.json").writeText("{}")
        repeat(2) { assertThrows(Exception::class.java) { open() } }
        val next = BundleMeta(1001000L, "0.1.1")
        val upgraded = open(next)
        assertEquals(1001000L, upgraded.journal.highWaterMark)
        assertFalse(File(root, "slot-a").exists())
        assertEquals("untouched", user.readText())
        assertThrows(Exception::class.java) { open() }
        val session = BootSession(next, upgraded, false) { elapsed }.start()
        assertEquals("error", session.check())
        release = 3
        assertEquals("staged", session.check())
    }

    @Test fun mirrorFailoverOnlyForStaleOrUnavailableNotIntegrityFailures() {
        staged().start().markHealthy(background = true)
        val second = Vector.endpoint.replace("ota-manifest", "mirror")
        val store = requireNotNull(SlotStore.open(files.root, embedded, listOf(Vector.endpoint, second), Vector.publicKey) {})
        val session = launch(store = store).start()
        session.markHealthy(background = true)
        var first = "invalid"
        val visited = mutableListOf<String>()
        val mirrors = object : Transport by network {
            override fun manifest(url: String): ByteArray {
                visited.add(url)
                if (url == second) return Vector.bytes(1)
                return when (first) {
                    "invalid" -> Vector.bytes() + byteArrayOf(1)
                    "offline" -> throw Unavailable(true)
                    else -> Vector.bytes()
                }
            }
        }
        var result = ""
        fun checkMirror() = session.checkUpdates(true, wall, inline, mirrors) { result = it }
        checkMirror()
        assertEquals("error", result)
        assertEquals(listOf(Vector.endpoint), visited)
        first = "offline"; visited.clear(); damaged = true
        checkMirror()
        assertEquals("error", result)
        assertEquals(listOf(Vector.endpoint, second), visited)
        first = "stale"; visited.clear(); damaged = false; release = 1
        checkMirror()
        assertEquals("staged", result)
        assertEquals(listOf(Vector.endpoint, second), visited)
        assertEquals(1000002L, journal.highWaterMark)
    }

    @Test fun checksCoalesceThrottleAcrossRestartsAndNeverStageAnIncompatibleOrDamagedArchive() {
        val boot = launch()
        assertEquals("error", boot.check())
        assertEquals(0, requests)
        boot.start()
        var job: Runnable? = null
        val executor = Executor { assertNull(job); job = it }
        val statuses = mutableListOf<String>()
        release = -1
        boot.checkUpdates(false, wall, executor, network) { statuses.add(it) }
        boot.checkUpdates(true, wall, executor, network) { statuses.add(it) }
        requireNotNull(job).run()
        assertEquals(listOf("offline", "offline"), statuses)
        assertEquals(1, requests)
        val another = launch().start()
        wall += 86399999
        assertNull(another.check(manual = false))
        wall++
        release = 3
        assertEquals("needs-apk", another.check(manual = false))
        assertEquals(0, downloads)
        release = 0; damaged = true
        assertEquals("error", another.check())
        assertEquals(1000000L, journal.highWaterMark)
        assertNull(journal.pending)
        assertTrue(root.list()!!.none { it.startsWith(".staging-") })
    }
}
