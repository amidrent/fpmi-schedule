package io.github.amidrent.fpmi.ota

import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executor
import java.util.concurrent.TimeUnit

/** Instance capability owned by exactly one WebView, never a JS-supplied ID. */
internal class BootSession(
    val embedded: BundleMeta,
    private val store: SlotStore?,
    fallback: Boolean,
    private val elapsed: () -> Long,
) {
    companion object {
        const val WATCHDOG_MS = 8_000L
        const val HEALTHY_MS = 30_000L
    }

    val tree = store?.begin(fallback)
    val meta = tree?.meta ?: embedded
    private var deadline: Long? = null
    private var verified = false
    private var confirmed = false
    private var closed = false
    private var confirmedAt = 0L
    private val healthy = CountDownLatch(1)
    private val waiting = mutableListOf<(String) -> Unit>()

    @Synchronized fun navigate() {
        check(!closed && deadline == null)
        deadline = elapsed() + WATCHDOG_MS
    }

    @Synchronized fun snapshotVerified() {
        check(!closed && deadline != null)
        verified = true
    }

    @Synchronized fun confirm(version: Long) {
        check(!closed && !confirmed && verified && elapsed() < checkNotNull(deadline))
        // meta came from the APK or the reverified ZIP AND the extracted file.
        require(version == meta.bundleVersion)
        if (tree != null) checkNotNull(store).confirm(tree.slot) else healthy.countDown()
        confirmed = true
        confirmedAt = elapsed()
    }

    @Synchronized fun canWrite() = confirmed && !closed

    @Synchronized fun markHealthy(background: Boolean = false) {
        if (!canWrite() || healthy.count == 0L) return
        if (!background && elapsed() - confirmedAt < HEALTHY_MS) return
        checkNotNull(store).healthy()
        healthy.countDown()
    }

    @Synchronized fun timeout(): Boolean {
        if (deadline == null || confirmed || elapsed() < checkNotNull(deadline)) return false
        return crash()
    }

    @Synchronized fun crash(): Boolean {
        if (closed) return false
        close()
        // If storage failed, leave the durable attempt for recovery on reopen.
        tree?.let { failed -> runCatching { checkNotNull(store).fail(failed.slot) } }
        return true
    }

    @Synchronized fun close() {
        closed = true
        healthy.countDown()
    }

    private fun publish(action: () -> Unit) {
        // Never evict the previous good slot during the early-crash window.
        check(healthy.await(HEALTHY_MS + 5_000L, TimeUnit.MILLISECONDS))
        synchronized(this) {
            check(canWrite())
            action()
        }
    }

    /** Called off the main thread. All callers share one transfer, but a
     * background check never requests a retry of a failed local trial. */
    @Synchronized fun checkUpdates(manual: Boolean, now: Long, executor: Executor, network: Transport,
                                    reply: (String) -> Unit = {}) {
        if (!canWrite() || store == null) return reply("error")
        if (waiting.isNotEmpty()) {
            waiting.add(reply)
            return
        }
        if (!manual && !store.claimAutomatic(now)) return
        waiting.add(reply)
        executor.execute {
            val status = try { store.check(network, manual, ::publish) } catch (_: Exception) { "error" }
            val callbacks = synchronized(this) { waiting.toList().also { waiting.clear() } }
            for (callback in callbacks) runCatching { callback(status) }
        }
    }
}
