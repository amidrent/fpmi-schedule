package io.github.amidrent.fpmi.reminders

import io.github.amidrent.fpmi.state.NativeStateSnapshot
import io.github.amidrent.fpmi.state.TimeAndProjection.minsk
import io.github.amidrent.fpmi.widget.WidgetScheduler
import java.time.Instant

internal data class ReminderStatus(val reason: String, val nextAt: Instant? = null, val approximate: Boolean = false)

internal interface ReminderPlatform {
    val limit: Int
    fun now(): Instant
    fun canPost(): Boolean
    fun exactAllowed(): Boolean
    fun alarm(at: Instant): WidgetScheduler.Alarm
    fun refill(enabled: Boolean)
    fun clear()
    fun post(reminder: Reminder)
}

/** All side effects, including delivery, run in the state writer's serial IO lane. */
internal class ReminderReconciler(private val journal: ReminderJournal, private val platform: ReminderPlatform) {
    fun stop(revision: Long = 0, blocked: Boolean = false): ReminderStatus {
        // Never make cancellation contingent on successfully saving a new generation.
        try {
            val old = journal.read()
            for (at in old.pending.keys) platform.alarm(at).cancel()
            val next = ReminderLedger(revision, old.lead, delivered = retained(old))
            if (next != old) journal.write(next)
        } finally {
            // Permission loss is not an opt-out. Keep the daily check when blocked.
            try { platform.clear() } finally { platform.refill(blocked) }
        }
        return ReminderStatus(if (blocked) "blocked" else "off")
    }

    private fun retained(ledger: ReminderLedger) =
        ReminderPlanner.retained(ledger.delivered, platform.now().atZone(minsk).toLocalDate())

    fun reconcile(state: NativeStateSnapshot?, fired: Instant? = null, restore: Boolean = false): ReminderStatus {
        if (state == null || !state.enabled || !state.hasActive || journal.suspended) return stop(state?.revision ?: 0)
        if (!platform.canPost()) return stop(state.revision, blocked = true)
        platform.refill(true)
        var old = journal.read()
        if (fired != null) {
            val due = ReminderPlanner.due(state, old, fired, platform.now())
            if (due.isNotEmpty()) {
                // Claim the entire group atomically before the first call to notify.
                old = old.copy(delivered = retained(old) + due.map { it.key })
                journal.write(old)
                for (reminder in due) {
                    val current = platform.now()
                    if (!platform.canPost() || current < fired || current >= reminder.start) break
                    platform.post(reminder)
                }
            }
        }
        val now = platform.now()
        val claims = retained(old)
        val pending = sortedMapOf<Instant, List<String>>()
        // A resume or periodic refill may precede the OS delivery of a delayed alarm.
        // Keep its existing identity until start, but never install a past trigger.
        if (!restore) for (at in old.pending.keys) {
            if (at <= now && at != fired) {
                val due = ReminderPlanner.due(state, old, at, now)
                if (due.isNotEmpty()) pending[at] = due.map { it.key }
            }
        }
        pending.putAll(ReminderPlanner.plan(state, now, claims, platform.limit - pending.size))
        val exact = platform.exactAllowed()
        val removed = old.pending.keys - pending.keys
        val install = pending.keys.filter { it > now &&
            (restore || old.dirty || it == fired || it !in old.pending || exact != old.exactAccess) }
        val approximate = old.approximate.intersect(pending.keys).toMutableSet()
        val next = ReminderLedger(state.revision, state.leadMinutes, pending, claims, exact, approximate.toSet())
        // Cancel first to respect the cap even while replacing a full queue. A dirty
        // checkpoint lists every identity the OS may own after an interrupted diff.
        if (removed.isNotEmpty()) {
            journal.write(old.copy(dirty = true))
            for (at in removed) platform.alarm(at).cancel()
        }
        if (install.isNotEmpty()) {
            journal.write(next.copy(dirty = true))
            for (at in install) {
                if (WidgetScheduler.schedule(at, platform.alarm(at))) approximate.remove(at) else approximate.add(at)
            }
        }
        if (next != old || install.isNotEmpty()) journal.write(next.copy(approximate = approximate))
        val first = pending.keys.firstOrNull { it > now } ?: return ReminderStatus("empty")
        return ReminderStatus("scheduled", first, first in approximate)
    }
}
