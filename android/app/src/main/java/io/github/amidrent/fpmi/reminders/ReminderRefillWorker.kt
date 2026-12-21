package io.github.amidrent.fpmi.reminders

import android.content.Context
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequest
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import io.github.amidrent.fpmi.state.StateStore
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit

/** Refill even during holidays or when there are no alarms. No network constraint or input data. */
class ReminderRefillWorker(context: Context, parameters: WorkerParameters) : Worker(context, parameters) {
    companion object {
        private const val NAME = "lesson-reminder-refill-v1"

        internal fun schedule(app: Context, enabled: Boolean) {
            val work = WorkManager.getInstance(app)
            if (!enabled) {
                work.cancelUniqueWork(NAME)
                return
            }
            val request = PeriodicWorkRequest.Builder(ReminderRefillWorker::class.java, 1, TimeUnit.DAYS)
                .setInitialDelay(1, TimeUnit.DAYS).build()
            work.enqueueUniquePeriodicWork(NAME, ExistingPeriodicWorkPolicy.KEEP, request)
        }
    }

    override fun doWork(): Result {
        val task = FutureTask { ReminderRuntime.refresh(applicationContext) }
        StateStore.io.execute(task)
        return try {
            task.get()
            Result.success()
        } catch (_: InterruptedException) {
            Thread.currentThread().interrupt()
            Result.retry()
        } catch (_: java.util.concurrent.ExecutionException) { Result.retry() }
    }
}
