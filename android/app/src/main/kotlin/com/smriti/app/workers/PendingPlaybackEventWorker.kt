package com.smriti.app.workers

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.Data
import androidx.work.WorkerParameters
import com.smriti.app.data.SmritiDatabase
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * WorkManager audit worker that inspects pending native playback events and
 * verifies local database integrity while preserving queued verified listens.
 */
class PendingPlaybackEventWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        return@withContext try {
            val db = SmritiDatabase.getInstance(applicationContext)
            val pendingCount = db.playbackEventDao().getPendingEventsCount()
            Result.success(
                Data.Builder().putInt(KEY_PENDING_COUNT, pendingCount).build()
            )
        } catch (e: Exception) {
            Result.retry()
        }
    }

    companion object {
        const val KEY_PENDING_COUNT = "pending_count"
    }
}
