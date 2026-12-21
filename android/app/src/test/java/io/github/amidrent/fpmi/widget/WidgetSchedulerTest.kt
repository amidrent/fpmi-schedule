package io.github.amidrent.fpmi.widget

import io.github.amidrent.fpmi.state.Fixtures
import io.github.amidrent.fpmi.state.StateObservers
import io.github.amidrent.fpmi.state.StateVerifier
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.time.Instant

class WidgetSchedulerTest {
    private class Recorder : WidgetScheduler.Alarm {
        var allowed = true
        var revoked = false
        var scheduled: Instant? = null
        val operations = mutableListOf<String>()
        override fun cancel() { operations.add("cancel"); scheduled = null }
        override fun exactIfAllowed(at: Instant): Boolean {
            if (!allowed) return false
            if (revoked) throw SecurityException()
            operations.add("exact")
            scheduled = at
            return true
        }
        override fun inexact(at: Instant) { operations.add("inexact"); scheduled = at }
    }

    @Test fun oneTransitionAcrossInstancesAndCancelAfterRemoval() {
        val alarm = Recorder()
        val state = StateVerifier.verify(Fixtures.selected)
        val model = WidgetModel.project(state, Instant.parse("2026-09-07T05:00:00Z"))
        WidgetScheduler.reconcile(3, model.nextTransition, alarm)
        assertEquals(Instant.parse("2026-09-07T05:15:00Z"), alarm.scheduled)
        assertEquals(listOf("exact"), alarm.operations)
        assertEquals(50, WidgetScheduler.REMINDER_LIMIT + 1)
        WidgetScheduler.reconcile(0, model.nextTransition, alarm)
        assertNull(alarm.scheduled)
        assertEquals(listOf("exact", "cancel"), alarm.operations)
    }

    @Test fun deniedOrRevokedAccessFallsBackAndNoStateCancels() {
        val alarm = Recorder()
        val at = Instant.parse("2026-09-07T21:00:00Z")
        alarm.allowed = false
        WidgetScheduler.reconcile(1, at, alarm)
        assertEquals(at, alarm.scheduled)
        alarm.allowed = true
        alarm.revoked = true
        WidgetScheduler.reconcile(2, at.plusSeconds(60), alarm)
        assertEquals(at.plusSeconds(60), alarm.scheduled)
        WidgetScheduler.reconcile(2, null, alarm)
        assertEquals(listOf("inexact", "inexact", "cancel"), alarm.operations)
        assertNull(alarm.scheduled)
    }

    @Test fun observerRequestsRefreshUntilUnsubscribed() {
        val state = StateVerifier.verify(Fixtures.selected)
        var calls = 0
        val unsubscribe = WidgetScheduler.subscribe { calls++ }
        try { StateObservers.onStateCommitted(state) } finally { unsubscribe() }
        StateObservers.onStateCommitted(state)
        assertEquals(1, calls)
    }
}
