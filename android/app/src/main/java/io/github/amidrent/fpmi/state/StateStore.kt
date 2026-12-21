package io.github.amidrent.fpmi.state

import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.util.concurrent.Executor
import java.util.concurrent.Executors

internal class RevisionConflict : IllegalStateException("Revision conflict")
internal class NewerSchema : IllegalStateException("Newer state schema")

/** All callers, including future receivers, share the same process-wide IO lane and lock. */
internal class StateStore(filesDir: File, private val embedded: () -> JsonObject) {
    companion object {
        val io: Executor = Executors.newSingleThreadExecutor()
        private val lock = Any()
    }

    private val directory = File(filesDir, "schedule")
    private val primary = File(directory, "native-state.json")
    private val previous = File(directory, "native-state.prev.json")

    // An IO error is not evidence of corruption. Never seed over an unreadable file.
    private fun document(file: File): JsonObject? {
        if (!file.exists()) return null
        return try {
            val text = file.inputStream().use { StrictJson.read(it, StrictJson.STATE) }
            StrictJson.parse(text, protectNewer = true).obj()
        } catch (_: IllegalArgumentException) { null }
    }

    private fun generation(file: File): NativeStateSnapshot? {
        val data = document(file) ?: return null
        return try { StateVerifier.verify(data) } catch (_: IllegalArgumentException) { null }
    }

    private fun current(): NativeStateSnapshot? {
        generation(primary)?.let { return it }
        val backup = generation(previous) ?: return null
        // A later opt-out may have been lost with the primary. Never revive it
        // from the backup, even if a second recovery happens before the next edit.
        if (!backup.enabled) return backup
        val disabled = backup.document.obj("notifications") + ("enabled" to false)
        return NativeStateSnapshot(backup.document + ("notifications" to disabled), backup.semester, backup.lessons)
    }

    // null tells the bridge to bootstrap the verified APK seed with CAS(0).
    fun read(): NativeStateSnapshot? = synchronized(lock) { current() }

    /** Offline fallback for a reader without a WebView. This does not authorize scheduling. */
    fun readOrSeed(): NativeStateSnapshot = synchronized(lock) { current() ?: StateVerifier.initial(embedded()) }

    fun commit(expectedRevision: Long, state: String): Long = synchronized(lock) {
        require(expectedRevision in 0 until MAX_SAFE_INTEGER)
        val old = current()
        if ((old?.revision ?: 0L) != expectedRevision) throw RevisionConflict()
        val data = StrictJson.parse(state).obj()
        require(data.number("revision", 1) == expectedRevision + 1)
        val next = if (old == null) {
            // Only the APK publication and exact first-launch defaults may create revision 1.
            StateVerifier.initial(embedded()).also { require(data == it.document) }
        } else {
            SnapshotVerifier.requireFresh(data.obj("snapshot"), old.document.obj("snapshot"))
            if (data == old.document + ("revision" to (expectedRevision + 1))) return@synchronized old.revision
            StateVerifier.verify(data)
        }
        val encoded = next.encode()
        if (!directory.isDirectory && !directory.mkdirs()) throw IOException("Cannot create state directory")
        if (old != null) {
            document(previous) // Refuse to destroy a newer schema in either generation.
            replace(previous, old.encode())
        }
        replace(primary, encoded)
        StateObservers.onStateCommitted(next)
        next.revision
    }

    // Same-directory rename on Android/Linux is atomic. Only these two final
    // names are ever read; an orphan .tmp after process death is never promoted.
    private fun replace(destination: File, text: String) {
        val temp = File(directory, destination.name + ".tmp")
        try {
            FileOutputStream(temp).use { stream ->
                stream.write(text.toByteArray())
                stream.fd.sync()
            }
            if (!temp.renameTo(destination)) throw IOException("Cannot replace state")
        } finally {
            if (temp.isFile) temp.delete()
        }
    }
}
