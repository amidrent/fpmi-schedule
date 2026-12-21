package io.github.amidrent.fpmi.reminders

import io.github.amidrent.fpmi.state.bool
import io.github.amidrent.fpmi.state.number
import io.github.amidrent.fpmi.state.obj
import io.github.amidrent.fpmi.state.objects
import io.github.amidrent.fpmi.state.text
import io.github.amidrent.fpmi.widget.WidgetScheduler
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.time.Instant

class ReminderReconcilerTest {
    @get:Rule val temp = TemporaryFolder()
    private val journal by lazy { ReminderJournal(temp.root) }
    private val os by lazy { Platform(journal) }
    private val job by lazy { ReminderReconciler(journal, os) }

    private class Platform(val journal: ReminderJournal) : ReminderPlatform {
        var clock = io.github.amidrent.fpmi.reminders.now
        var allowed = true
        var exact = true
        var race = false
        var fail = false
        var refill = false
        var exactChecks = 0
        val displayed = mutableListOf<Reminder>()
        val scheduled = mutableSetOf<Instant>()
        val operations = mutableListOf<String>()
        override val limit = WidgetScheduler.REMINDER_LIMIT
        override fun now() = clock
        override fun canPost() = allowed
        override fun exactAllowed() = exact
        override fun refill(enabled: Boolean) { refill = enabled }
        override fun clear() = displayed.clear()
        override fun post(reminder: Reminder) {
            assertTrue(reminder.key in journal.read().delivered)
            displayed.add(reminder)
        }
        override fun alarm(at: Instant) = object : WidgetScheduler.Alarm {
            override fun cancel() { operations.add("cancel"); scheduled.remove(at) }
            private fun install(mode: String) {
                check(!fail)
                operations.add(mode)
                scheduled.add(at)
                assertTrue(scheduled.size <= limit)
            }
            override fun exactIfAllowed(at: Instant): Boolean {
                exactChecks++
                if (race) throw SecurityException()
                if (exact) install("exact")
                return exact
            }
            override fun inexact(at: Instant) = install("approximate")
        }
    }

    @Test fun idempotentDiffLeavesSharedTriggerInPlaceButReplacesMovedTimesAndLeads() {
        assertEquals(ReminderStatus("scheduled", at), job.reconcile(state()))
        val original = journal.read()
        assertEquals(2, original.pending.getValue(at).size)
        os.operations.clear()
        job.reconcile(state(listOf(ID), revision = 3))
        job.reconcile(state(listOf(ID), revision = 3))
        assertTrue(os.operations.isEmpty())
        assertEquals(3L, journal.read().revision)
        assertEquals(1, journal.read().pending.getValue(at).size)
        job.reconcile(state(lead = 10, revision = 4))
        assertEquals(listOf("cancel", "cancel", "exact", "exact"), os.operations)
        assertFalse(at in os.scheduled)
        assertTrue(at.minusSeconds(300) in os.scheduled)
        job.reconcile(state(slots = listOf(slot(ID) + ("start" to "15:00"))))
        assertEquals(at.plusSeconds(1800), os.scheduled.min())
        assertEquals("empty", job.reconcile(state(emptyList())).reason)
        assertTrue(os.scheduled.isEmpty())
    }

    @Test fun fullQueueRollsAfterFireAndNeverExceedsBudgetDuringReplacement() {
        val busy = busyDay()
        val first = job.reconcile(busy).nextAt!!
        val last = os.scheduled.max()
        os.clock = first
        job.reconcile(busy, first)
        assertEquals(49, os.scheduled.size)
        assertEquals(last.plusSeconds(60), os.scheduled.max())
        assertEquals(1, os.displayed.size)
        job.reconcile(busyDay(120))
        assertEquals(49, os.scheduled.size)
        assertTrue(os.scheduled.all { it > last })
    }

    @Test fun deniedExactSecurityRaceGrantAndPostBlock() {
        os.exact = false
        assertTrue(job.reconcile(state()).approximate)
        assertEquals(listOf("approximate", "approximate"), os.operations)
        os.exact = true; os.race = true
        assertTrue(job.reconcile(state()).approximate)
        assertEquals(4, os.exactChecks)
        os.race = false
        assertFalse(job.reconcile(state(), restore = true).approximate)
        assertEquals(6, os.exactChecks)
        os.allowed = false; os.clock = at
        assertEquals("blocked", job.reconcile(state(), at).reason)
        assertTrue(os.displayed.isEmpty() && os.scheduled.isEmpty())
        os.allowed = true
        assertTrue(job.reconcile(state()).nextAt!! > at)
    }

    @Test fun fireTimesRevalidateActualSelectionLeadAndCurrentStart() {
        for (vector in vectors.objects("delivery")) {
            val files = ReminderJournal(temp.newFolder())
            val platform = Platform(files)
            val reconciler = ReminderReconciler(files, platform)
            reconciler.reconcile(state())
            platform.clock = Instant.parse(vector.text("now"))
            reconciler.reconcile(state()) // a resume just before a delayed broadcast
            reconciler.reconcile(state(), at)
            assertEquals(vector.text("case"), vector.number("posts"), platform.displayed.size.toLong())
            if (platform.clock < at) assertTrue(at in platform.scheduled)
            for (notice in platform.displayed) {
                assertEquals("14:30", notice.lesson.start)
                assertEquals("438", notice.lesson.room)
                assertEquals("Математический анализ", notice.lesson.title)
                assertFalse("T2" in notice.lesson.description)
            }
        }
        for (current in listOf(state(lead = 10), state(enabled = false), state(emptyList()),
            state(filters = mapOf("sg" to listOf("А"))), state(filters = mapOf("p" to "even")),
            state(filters = mapOf("a" to listOf("АГ"))), state(slots = listOf(slot(ID) + ("start" to "15:00"))))) {
            os.clock = now
            job.reconcile(state())
            os.clock = at
            job.reconcile(current, at)
            assertTrue(os.displayed.isEmpty())
        }
    }

    @Test fun durableClaimPreventsReplaysAcrossRestartClockRollbackAndOptOut() {
        job.reconcile(state())
        os.clock = at
        job.reconcile(state(), at)
        assertEquals(2, os.displayed.size)
        assertNotEquals(os.displayed.first().key, os.displayed.last().key)
        assertEquals(2, journal.read().delivered.size)
        val rollback = vectors.obj("reboot")
        val reboot = ReminderReconciler(ReminderJournal(temp.root), os)
        os.scheduled.clear()
        os.clock = Instant.parse(rollback.text("clockRollback"))
        reboot.reconcile(state(), restore = true)
        assertFalse(at in os.scheduled)
        assertEquals(journal.read().pending.keys, os.scheduled)
        os.clock = at
        reboot.reconcile(state(), at)
        assertEquals(rollback.number("replays"), os.displayed.size.toLong() - 2)
        journal.suspendDelivery()
        job.stop()
        val off = vectors.obj("optOut")
        assertEquals(off.number("pending"), os.scheduled.size.toLong())
        assertEquals(off.bool("refill"), os.refill)
        assertEquals(off.number("displayed"), os.displayed.size.toLong())
        assertEquals("off", reboot.reconcile(state(revision = 7), restore = true).reason)
        assertTrue(os.scheduled.isEmpty())
        journal.confirmDisabled()
        assertEquals("off", job.reconcile(state(enabled = false)).reason)
        os.clock = now
        job.reconcile(state())
        assertFalse(at in os.scheduled)
        os.clock = at.plusSeconds(3 * 86400)
        job.reconcile(state())
        assertTrue(journal.read().delivered.isEmpty())
    }

    @Test fun killsDuringReplacementAreRepairableAndStorageFailureCannotPostOrBlockOptOut() {
        os.fail = true
        assertThrows(IllegalStateException::class.java) { job.reconcile(state()) }
        assertTrue(journal.read().dirty)
        os.fail = false
        job.reconcile(state())
        assertFalse(journal.read().dirty)
        assertEquals(journal.read().pending.keys, os.scheduled)
        assertTrue(File(temp.root, "schedule/reminders.tmp").mkdir())
        os.clock = at
        assertThrows(java.io.IOException::class.java) { job.reconcile(state(), at) }
        assertTrue(os.displayed.isEmpty())
        assertThrows(java.io.IOException::class.java) { job.stop() }
        assertTrue(os.scheduled.isEmpty() && !os.refill)
    }
}
