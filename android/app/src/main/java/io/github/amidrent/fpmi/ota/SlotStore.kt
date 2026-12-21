package io.github.amidrent.fpmi.ota

import java.io.File
import java.util.UUID

internal data class WebTree(val slot: String, val meta: BundleMeta, val root: File, val files: Set<String>)

/** Only the journal can select a directory. Downloads never modify a slot;
 * installation happens after extraction, with the old fallback unreferenced. */
internal class SlotStore private constructor(
    private val disk: JournalFile,
    private val endpoints: List<String>,
    private val verifier: ManifestVerifier,
    initial: Journal,
) {
    companion object {
        fun open(filesDir: File, embedded: BundleMeta, endpoints: List<String>, key: ByteArray?,
                 syncDirectory: (File) -> Unit): SlotStore? {
            require(embedded.bundleVersion == embedded.floor)
            if (endpoints.isEmpty()) return null
            val verifier = ManifestVerifier.pinned(key) ?: return null
            val disk = JournalFile(File(filesDir.canonicalFile, "ota"), embedded.floor, syncDirectory)
            return SlotStore(disk, endpoints, verifier, disk.open())
        }
    }

    @Volatile var journal = initial
        private set

    private var uncertain = false
    private fun save(next: Journal) {
        // A failed directory fsync may be *after* rename. Never overwrite an
        // indeterminate high-water mark from stale memory; reopen on cold boot.
        check(!uncertain)
        uncertain = true
        disk.save(next)
        journal = next
        uncertain = false
    }

    private fun validated(name: String): WebTree {
        val slot = journal.slots.getValue(name)
        val directory = File(disk.directory, name)
        require(directory.absoluteFile == directory.canonicalFile)
        val signed = File(directory, "ota-manifest.json")
        require(signed.isFile && signed.canonicalFile == signed.absoluteFile)
        val manifest = endpoints.firstNotNullOfOrNull { url ->
            runCatching { signed.inputStream().use { verifier.verify(it, url) } }.getOrNull()
        }
        requireNotNull(manifest)
        require(manifest.meta.bundleVersion == slot.version && manifest.sha256 == slot.digest)
        val root = File(directory, "web")
        val files = SafeZip.check(File(directory, "bundle.zip"), manifest, root, extract = false)
        return WebTree(name, manifest.meta, root, files)
    }

    fun begin(fallback: Boolean): WebTree? {
        val interrupted = journal.attempt
        if (interrupted != null) save(journal.fail(interrupted))
        while (true) {
            val chosen = if (fallback || interrupted != null) journal.active else journal.pending ?: journal.active
            if (chosen == null) return null
            val tree = try { validated(chosen) } catch (_: Exception) {
                save(journal.discard(chosen))
                continue
            }
            save(journal.copy(attempt = chosen)) // fsync before the first navigation
            return tree
        }
    }

    fun confirm(name: String) = save(journal.promote(name))
    fun healthy() = save(journal.copy(attempt = null))
    fun fail(name: String) = save(journal.fail(name))

    fun claimAutomatic(now: Long): Boolean {
        if (journal.lastAutomatic != 0L && now - journal.lastAutomatic < 86_400_000L) return false
        save(journal.copy(lastAutomatic = now))
        return true
    }

    private fun install(manifest: VerifiedManifest, temp: File) {
        val version = manifest.meta.bundleVersion
        require(journal.eligible(version) && journal.attempt == null && journal.pending == null)
        val name = slotNames.first { it != journal.active }
        val target = File(disk.directory, name)
        if (name in journal.slots) save(journal.discard(name))
        target.removePrivateTree()
        check(temp.renameTo(target))
        disk.syncDirectory(disk.directory)
        val slots = journal.slots + (name to Slot(version, manifest.sha256))
        save(journal.copy(pending = name, slots = slots, highWaterMark = version))
    }

    private fun stage(m: VerifiedManifest, network: Transport, commit: (() -> Unit) -> Unit) {
        val temp = File(disk.directory, ".staging-${UUID.randomUUID()}")
        check(temp.mkdir())
        try {
            val zip = File(temp, "bundle.zip")
            network.archive(m, zip)
            val tree = File(temp, "web")
            SafeZip.check(zip, m, tree, extract = true)
            File(temp, "ota-manifest.json").durableWrite(m.text.toByteArray())
            requireNotNull(tree.listFiles()).filter { it.isDirectory }.forEach(disk.syncDirectory)
            disk.syncDirectory(tree)
            disk.syncDirectory(temp)
            commit { install(m, temp) }
        } finally { temp.removePrivateTree() }
    }

    // Network and extraction run outside the session lock. Only a still-current,
    // healthy WebView can publish the result via commit, even after a late reply.
    fun check(network: Transport, manual: Boolean, commit: (() -> Unit) -> Unit): String {
        if (journal.pending != null) return "staged"
        var unavailable = "offline"
        for (url in endpoints) {
            try {
                val m = verifier.verify(network.manifest(url).inputStream(), url)
                if (m.meta.floor > journal.floor) return "needs-apk"
                if (!journal.eligible(m.meta.bundleVersion)) {
                    val retry = journal.retrySlot()
                    if (manual && retry != null && journal.slots[retry] == Slot(m.meta.bundleVersion, m.sha256)) {
                        validated(retry)
                        commit {
                            require(journal.retrySlot() == retry && journal.pending == null && journal.attempt == null)
                            save(journal.copy(pending = retry))
                        }
                        return "staged"
                    }
                    // A stale mirror cannot hide a higher serial at another root.
                    if (journal.slots[journal.active] == Slot(m.meta.bundleVersion, m.sha256)) unavailable = "current"
                    else if (unavailable != "current") unavailable = "error"
                    continue
                }
                stage(m, network, commit)
                return "staged"
            } catch (failure: Unavailable) {
                if (!failure.offline && unavailable != "current") unavailable = "error"
            }
        }
        return unavailable
    }
}
