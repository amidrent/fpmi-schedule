package io.github.amidrent.fpmi.state

import java.util.concurrent.CopyOnWriteArraySet

/** Callbacks run synchronously on the writer, after rename and outside StateStore's lock. */
internal object StateObservers {
    private val listeners = CopyOnWriteArraySet<(NativeStateSnapshot) -> Unit>()

    fun subscribe(listener: (NativeStateSnapshot) -> Unit): () -> Unit {
        listeners.add(listener)
        return { listeners.remove(listener) }
    }

    internal fun onStateCommitted(state: NativeStateSnapshot) {
        for (listener in listeners) {
            // A failed enqueue is reconciled from the durable revision on the next start.
            runCatching { listener(state) }
        }
    }
}
