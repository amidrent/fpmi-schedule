package io.github.amidrent.fpmi.ota

import io.github.amidrent.fpmi.state.StrictJson
import io.github.amidrent.fpmi.state.array
import io.github.amidrent.fpmi.state.closed
import io.github.amidrent.fpmi.state.number
import io.github.amidrent.fpmi.state.obj
import io.github.amidrent.fpmi.state.text
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest

internal val slotNames = setOf("slot-a", "slot-b")
internal data class Slot(val version: Long, val digest: String)

/** A trial remains pending until confirmation. attempt == active is the
 * separate early-crash marker; neither a directory nor a temp file is a vote. */
internal data class Journal(
    val floor: Long,
    val highWaterMark: Long = floor,
    val active: String? = null,
    val previousGood: String? = null,
    val pending: String? = null,
    val attempt: String? = null,
    val slots: Map<String, Slot> = emptyMap(),
    val failureCounts: Map<Long, Int> = emptyMap(),
    val lastAutomatic: Long = 0,
) {
    val blacklist = failureCounts.filterValues { it == 2 }.keys

    init {
        require(floor > 0 && floor % 1000 == 0L && highWaterMark in floor..floor + 999)
        require(slots.all { (name, slot) -> name in slotNames && slot.version in floor + 1..highWaterMark && sha256Pattern.matches(slot.digest) })
        require(slots.values.map { it.version }.distinct().size == slots.size)
        require(failureCounts.all { (version, count) -> version in floor + 1..highWaterMark && count in 1..2 })
        val used = listOfNotNull(active, previousGood, pending)
        require(used.distinct().size == used.size && used.all { it in slots && slots.getValue(it).version !in blacklist })
        require(previousGood == null || (active != null && slots.getValue(previousGood).version < slots.getValue(active).version))
        require(pending == null || slots.getValue(pending).version == highWaterMark)
        require(attempt == null || attempt == active || attempt == pending)
    }

    fun eligible(version: Long) = version in (highWaterMark + 1)..(floor + 999) && version !in blacklist

    fun discard(name: String): Journal = copy(
        active = if (active == name) previousGood else active,
        previousGood = previousGood?.takeUnless { active == name || it == name },
        pending = pending?.takeUnless { it == name }, attempt = attempt?.takeUnless { it == name }, slots = slots - name,
    )

    fun promote(name: String): Journal {
        require(attempt == name)
        return if (name == pending) copy(previousGood = active, active = name, pending = null) else this
    }

    fun fail(name: String): Journal {
        require(name == active || name == pending)
        val version = slots.getValue(name).version
        val count = (failureCounts[version] ?: 0) + 1
        val rolledBack = discard(name)
        // Retain the verified failed tree for at most one *explicit* retry.
        return rolledBack.copy(slots = if (count == 1) slots else rolledBack.slots,
            failureCounts = failureCounts + (version to count))
    }

    fun retrySlot(): String? = slots.entries.singleOrNull { (name, slot) ->
        slot.version == highWaterMark && failureCounts[slot.version] == 1 && name != active && name != pending
    }?.key

    private fun payload() = mapOf(
        "floor" to floor, "highWaterMark" to highWaterMark, "active" to active, "previousGood" to previousGood,
        "pending" to pending, "attempt" to attempt, "lastAutomatic" to lastAutomatic,
        "slots" to slots.mapValues { (_, slot) -> mapOf("version" to slot.version, "digest" to slot.digest) },
        "failureCounts" to failureCounts.mapKeys { it.key.toString() }, "blacklist" to blacklist.sorted(),
    )

    fun encode(): ByteArray {
        val json = StrictJson.encode(payload(), canonical = true)
        return StrictJson.encode(mapOf("state" to payload(), "checksum" to checksum(json))).toByteArray()
    }

    companion object {
        // Detect accidental corruption, not a substitute for re-verifying signed slot bytes.
        private fun checksum(json: String) = MessageDigest.getInstance("SHA-256").digest(json.toByteArray()).toHexString()

        fun read(file: File): Journal {
            val envelope = StrictJson.parse(file.inputStream().use { StrictJson.read(it, 64 * 1024) }).obj()
            envelope.closed("state", "checksum")
            val data = envelope.obj("state")
            require(checksum(StrictJson.encode(data, canonical = true)) == envelope.text("checksum"))
            data.closed("floor", "highWaterMark", "active", "previousGood", "pending", "attempt", "lastAutomatic",
                "slots", "failureCounts", "blacklist")
            val counts = data.obj("failureCounts")
            val journal = Journal(data.number("floor"), data.number("highWaterMark"), data["active"]?.text(),
                data["previousGood"]?.text(), data["pending"]?.text(), data["attempt"]?.text(),
                data.obj("slots").mapValues { (_, raw) ->
                    val slot = raw.obj()
                    slot.closed("version", "digest")
                    Slot(slot.number("version"), slot.text("digest"))
                }, counts.keys.associate { it.toLong() to counts.number(it, 1, 2).toInt() }, data.number("lastAutomatic"))
            require(journal.blacklist.sorted() == data["blacklist"].array())
            return journal
        }
    }
}

internal fun File.durableWrite(bytes: ByteArray) = FileOutputStream(this).use { it.write(bytes); it.fd.sync() }

internal fun File.removePrivateTree() {
    if (absoluteFile == canonicalFile && isDirectory) requireNotNull(listFiles()).forEach { it.removePrivateTree() }
    check(delete() || !exists())
}

internal class JournalFile(val directory: File, private val floor: Long, val syncDirectory: (File) -> Unit) {
    // A versioned name lets a higher signed APK retire even an unreadable
    // journal, without resetting the anti-replay floor on an ordinary restart.
    private val file = File(directory, "journal-$floor.json")
    fun open(): Journal {
        val fresh = directory.mkdir()
        val old = requireNotNull(directory.listFiles()).filter { it.name.matches(Regex("journal-[0-9]+\\.json")) }
        require(old.none { it.nameWithoutExtension.substringAfter('-').toLong() > floor })
        if (file.exists()) return Journal.read(file).also { require(it.floor == floor) }
        if (!fresh && old.isEmpty()) {
            // Missing rather than merely unreadable: leave the same versioned
            // quarantine marker so a later signed APK can still recover.
            file.createNewFile()
            error("Lost OTA journal")
        }
        val journal = Journal(floor)
        save(journal)
        for (name in slotNames) File(directory, name).removePrivateTree()
        old.forEach { it.delete() }
        return journal
    }

    fun save(next: Journal) {
        require(next.floor == floor)
        val tmp = File(directory, file.name + ".tmp")
        tmp.durableWrite(next.encode())
        check(tmp.renameTo(file))
        syncDirectory(directory)
    }
}
