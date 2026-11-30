package com.smriti.app.workers

import android.content.Context
import android.util.Log
import androidx.work.CoroutineWorker
import androidx.work.Data
import androidx.work.WorkerParameters
import com.smriti.app.data.MobileDataStatsManager
import com.smriti.app.data.SmritiAuthStore
import com.smriti.app.data.SmritiDatabase
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL

/**
 * WorkManager worker that downloads study audio from Google Drive (or direct HTTPS URL)
 * into persistent app-private filesDir/audio/ with Bearer authorization headers and
 * updates the local Room cache record atomically.
 */
class OfflineDownloadWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val audioId = inputData.getString(KEY_AUDIO_ID)
        val downloadUrl = inputData.getString(KEY_DOWNLOAD_URL)
        val extension = inputData.getString(KEY_FILE_EXT)?.ifBlank { "m4a" } ?: "m4a"

        if (audioId.isNullOrBlank() || downloadUrl.isNullOrBlank()) {
            return@withContext Result.failure()
        }

        val authStore = SmritiAuthStore(applicationContext)
        val token = authStore.getGoogleAccessToken()
        val audioDir = File(applicationContext.filesDir, "audio").apply { mkdirs() }
        val finalFile = File(audioDir, "$audioId.$extension")
        val tempFile = File(audioDir, "$audioId.$extension.part")

        var connection: HttpURLConnection? = null
        try {
            val url = URL(downloadUrl)
            connection = (url.openConnection() as HttpURLConnection).apply {
                connectTimeout = 20_000
                readTimeout = 45_000
                requestMethod = "GET"
                if (downloadUrl.contains("googleapis.com/drive") && !token.isNullOrBlank()) {
                    setRequestProperty("Authorization", "Bearer $token")
                }
            }

            val code = connection.responseCode
            if (code == 401 || code == 403) {
                Log.w(TAG, "Auth rejected ($code) downloading $audioId")
                return@withContext Result.failure(
                    Data.Builder().putString(KEY_ERROR, "AUTH_EXPIRED_$code").build()
                )
            }
            if (code !in 200..299) {
                Log.w(TAG, "HTTP $code downloading $audioId; scheduling retry")
                return@withContext if (runAttemptCount < 3) Result.retry() else Result.failure()
            }

            connection.inputStream.use { input ->
                FileOutputStream(tempFile).use { output ->
                    val buffer = ByteArray(16 * 1024)
                    var read: Int
                    while (input.read(buffer).also { read = it } != -1) {
                        if (isStopped) {
                            tempFile.delete()
                            return@withContext Result.retry()
                        }
                        output.write(buffer, 0, read)
                    }
                    output.flush()
                }
            }

            if (finalFile.exists()) finalFile.delete()
            if (!tempFile.renameTo(finalFile)) {
                tempFile.copyTo(finalFile, overwrite = true)
                tempFile.delete()
            }

            val bytesDownloaded = finalFile.length()
            if (bytesDownloaded > 0L) {
                MobileDataStatsManager(applicationContext).recordTransferBytes(
                    direction = "download",
                    networkType = null,
                    bytes = bytesDownloaded,
                    savedBytes = 0L
                )
            }

            val db = SmritiDatabase.getInstance(applicationContext)
            val existing = db.audioDao().getAudioById(audioId)
            if (existing != null) {
                db.audioDao().insertOrUpdateAudio(
                    existing.copy(
                        localFilePath = finalFile.absolutePath,
                        fileSizeBytes = finalFile.length(),
                        lastListenedAt = System.currentTimeMillis()
                    )
                )
            }

            return@withContext Result.success(
                Data.Builder()
                    .putString(KEY_AUDIO_ID, audioId)
                    .putString(KEY_LOCAL_PATH, finalFile.absolutePath)
                    .putLong(KEY_FILE_BYTES, finalFile.length())
                    .build()
            )
        } catch (e: Exception) {
            Log.e(TAG, "OfflineDownloadWorker exception for $audioId", e)
            tempFile.delete()
            return@withContext if (runAttemptCount < 3) Result.retry() else Result.failure()
        } finally {
            connection?.disconnect()
        }
    }

    companion object {
        private const val TAG = "OfflineDownloadWorker"
        const val KEY_AUDIO_ID = "audio_id"
        const val KEY_DOWNLOAD_URL = "download_url"
        const val KEY_FILE_EXT = "file_ext"
        const val KEY_LOCAL_PATH = "local_path"
        const val KEY_FILE_BYTES = "file_bytes"
        const val KEY_ERROR = "error"
    }
}
