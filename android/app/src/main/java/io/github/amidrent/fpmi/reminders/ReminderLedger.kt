package io.github.amidrent.fpmi.reminders

import io.github.amidrent.fpmi.state.StrictJson
import io.github.amidrent.fpmi.state.bool
import io.github.amidrent.fpmi.state.closed
import io.github.amidrent.fpmi.state.number
import io.github.amidrent.fpmi.state.obj
import io.github.amidrent.fpmi.state.objects
import io.github.amidrent.fpmi.state.strings
import io.github.amidrent.fpmi.widget.WidgetScheduler
import java.io.File
import java.io.FileOutputStream
import java.time.Instant

/** No subject, room, profile or notification text is persisted here. */
internal data class ReminderLedger(
    val revision: Long = 0,
    val lead: Int = 5,
    val pending: Map<Instant, List<String>> = emptyMap(),
    val delivered: Set<String> = emptySet(),
    val exactAccess: Boolean = false,
    val approximate: Set<Instant> = emptySet(),
    val dirty: Boolean = false,
)

/** Private, bounded, replace-by-rename journal. Access only on StateStore.io. */
internal class ReminderJournal(filesDir: File) {
    private val directory = File(filesDir, "schedule")
    private val file = File(directory, "reminders.json")
    private val veto = File(directory, "reminders.suspended")
    private val limit = 4 * 1024 * 1024
    val suspended get() = veto.exists()

    // An outstanding opt-out can only restrict the authoritative state, never grant consent.
    fun suspendDelivery() {
        check(directory.isDirectory || directory.mkdirs())
        check(veto.createNewFile() || veto.isFile)
    }

    fun confirmDisabled() { check(!veto.exists() || veto.delete()) }

    fun read(): ReminderLedger {
        if (!file.exists()) return ReminderLedger()
        // Do not treat an unreadable ledger as permission to replay or orphan alarms.
        val doc = file.inputStream().use { StrictJson.parse(StrictJson.read(it, limit), limit).obj() }
        doc.closed("revision", "lead", "pending", "delivered", "exactAccess", "dirty")
        val approximate = mutableSetOf<Instant>()
        val pending = sortedMapOf<Instant, List<String>>()
        for (group in doc.objects("pending")) {
            group.closed("at", "keys", "approximate")
            val at = Instant.ofEpochMilli(group.number("at"))
            if (group.bool("approximate")) approximate.add(at)
            val keys = group.strings("keys")
            require(keys.isNotEmpty() && keys.distinct().size == keys.size && pending.put(at, keys) == null)
        }
        require(pending.size <= WidgetScheduler.REMINDER_LIMIT)
        val lead = doc.number("lead", 5, 15).toInt()
        require(lead % 5 == 0)
        return ReminderLedger(doc.number("revision"), lead, pending, doc.strings("delivered").toSet(),
            doc.bool("exactAccess"), approximate, doc.bool("dirty"))
    }

    fun write(ledger: ReminderLedger) {
        require(ledger.pending.size <= WidgetScheduler.REMINDER_LIMIT)
        val text = StrictJson.encode(mapOf(
            "revision" to ledger.revision, "lead" to ledger.lead, "delivered" to ledger.delivered.toList(),
            "exactAccess" to ledger.exactAccess, "dirty" to ledger.dirty,
            "pending" to ledger.pending.map { (at, keys) -> mapOf(
                "at" to at.toEpochMilli(), "keys" to keys, "approximate" to (at in ledger.approximate)) },
        ))
        val bytes = StrictJson.bounded(text, limit).toByteArray()
        check(directory.isDirectory || directory.mkdirs())
        val tmp = File(directory, "reminders.tmp")
        FileOutputStream(tmp).use { stream -> stream.write(bytes); stream.fd.sync() }
        check(tmp.renameTo(file))
    }
}
