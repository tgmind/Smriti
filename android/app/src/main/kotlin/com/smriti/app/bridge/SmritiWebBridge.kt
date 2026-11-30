package com.smriti.app.bridge

import android.app.Activity
import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.StatFs
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.util.Log
import android.view.HapticFeedbackConstants
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.annotation.OptIn
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.work.Constraints
import androidx.work.Data
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import com.smriti.app.BuildConfig
import com.smriti.app.ads.AdMobManager
import com.smriti.app.data.CachedAudioEntity
import com.smriti.app.data.MobileDataStatsManager
import com.smriti.app.data.PendingPlaybackEventEntity
import com.smriti.app.data.SmritiAuthStore
import com.smriti.app.data.SmritiDatabase
import com.smriti.app.media.PlayerCacheManager
import com.smriti.app.media.SmritiMediaPlaybackService
import com.smriti.app.recorder.AudioRecorderHelper
import com.smriti.app.workers.OfflineDownloadWorker
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

class SmritiWebBridge(
    private val context: Context,
    private val webView: WebView
) {
    private val mainHandler = Handler(Looper.getMainLooper())
    private val db = SmritiDatabase.getInstance(context)
    private val authStore = SmritiAuthStore(context)
    private val mobileDataStatsManager = MobileDataStatsManager(context)
    private val adMobManager = AdMobManager(context)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    private val recorderHelper = AudioRecorderHelper(context) { amp ->
        sendEventToJs("recordingAmplitudeSample", JSONObject().put("amplitude", amp).toString())
    }

    private val connectivityManager = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    private var wasEndedReported = false

    private val playbackPollingRunnable = object : Runnable {
        override fun run() {
            val player = SmritiMediaPlaybackService.activePlayerInstance
            if (player != null) {
                if (player.isPlaying) {
                    val pos = (player.currentPosition / 1000.0)
                    val dur = (player.duration.coerceAtLeast(0L) / 1000.0)
                    sendEventToJs(
                        "playbackPositionUpdated",
                        JSONObject().put("positionSeconds", pos).put("durationSeconds", dur).toString()
                    )
                } else if (player.playbackState == Player.STATE_ENDED && !wasEndedReported) {
                    wasEndedReported = true
                    sendEventToJs(
                        "playbackStateChanged",
                        JSONObject().put("isPlaying", false).put("isEnded", true).toString()
                    )
                }
            }
            mainHandler.postDelayed(this, 300)
        }
    }

    init {
        mainHandler.postDelayed(playbackPollingRunnable, 300)

        try {
            val callback = object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) = sendNetworkUpdate()
                override fun onLost(network: Network) = sendNetworkUpdate()
                override fun onCapabilitiesChanged(network: Network, networkCapabilities: NetworkCapabilities) = sendNetworkUpdate()
            }
            networkCallback = callback
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                connectivityManager?.registerDefaultNetworkCallback(callback)
            } else {
                val builder = NetworkRequest.Builder()
                    .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                @Suppress("DEPRECATION")
                connectivityManager?.registerNetworkCallback(builder.build(), callback)
            }
        } catch (e: Exception) {
            Log.w(TAG, "Failed to register network callback", e)
        }
    }

    private fun sendNetworkUpdate() {
        mobileDataStatsManager.sampleUidDeltaNow()
        val status = checkNetworkStatus()
        sendEventToJs("networkStatusChanged", status.toString())
        val transport = getNetworkTransportType()
        val quotedTransport = JSONObject.quote(transport)
        mainHandler.post {
            webView.evaluateJavascript(
                "if (typeof window.onNativeNetworkChange === 'function') { window.onNativeNetworkChange($quotedTransport); }",
                null
            )
        }
    }

    @JavascriptInterface
    fun getNetworkTransportType(): String {
        val cm = connectivityManager ?: return "offline"
        val activeNetwork = cm.activeNetwork ?: return "offline"
        val caps = cm.getNetworkCapabilities(activeNetwork) ?: return "offline"

        val hasInternet = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
        if (!hasInternet) return "offline"

        val isWifi = caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ||
                caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)
        if (isWifi) return "wifi"

        val isCellular = caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) || cm.isActiveNetworkMetered
        if (isCellular) return "cellular"

        return if (cm.isActiveNetworkMetered) "cellular" else "wifi"
    }

    fun destroy() {
        mainHandler.removeCallbacks(playbackPollingRunnable)
        mobileDataStatsManager.sampleUidDeltaNow()
        recorderHelper.destroy()
        try {
            networkCallback?.let { connectivityManager?.unregisterNetworkCallback(it) }
            networkCallback = null
        } catch (e: Exception) {
            Log.w(TAG, "Error unregistering network callback", e)
        }
        scope.cancel()
    }

    fun checkNetworkStatus(): JSONObject {
        val result = JSONObject()
        val cm = connectivityManager
        if (cm == null) {
            result.put("isOnline", true)
            result.put("connectionType", "wifi")
            result.put("isWifi", true)
            result.put("isCellular", false)
            return result
        }

        val activeNetwork = cm.activeNetwork
        val caps = cm.getNetworkCapabilities(activeNetwork)
        if (activeNetwork == null || caps == null) {
            result.put("isOnline", false)
            result.put("connectionType", "none")
            result.put("isWifi", false)
            result.put("isCellular", false)
            return result
        }

        val isWifi = caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)
        val isCellular = caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)
        val isEthernet = caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET)
        val hasInternet = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)

        val connectionType = when {
            isWifi -> "wifi"
            isCellular -> "cellular"
            isEthernet -> "ethernet"
            else -> "other"
        }

        result.put("isOnline", hasInternet)
        result.put("connectionType", connectionType)
        result.put("isWifi", isWifi || isEthernet)
        result.put("isCellular", isCellular)
        return result
    }

    @JavascriptInterface
    fun getNetworkStatus(): String = checkNetworkStatus().toString()

    fun sendEventToJs(eventName: String, jsonPayload: String) {
        mainHandler.post {
            val quotedEvent = JSONObject.quote(eventName)
            val quotedPayload = JSONObject.quote(jsonPayload)
            webView.evaluateJavascript(
                "window.onSmritiNativeEvent && window.onSmritiNativeEvent($quotedEvent, $quotedPayload);",
                null
            )
        }
    }

    @JavascriptInterface
    fun getDeviceInfo(): String {
        return JSONObject().apply {
            put("isNative", true)
            put("appVersion", BuildConfig.VERSION_NAME)
            put("os", "Android")
            put("sdkVersion", Build.VERSION.SDK_INT)
        }.toString()
    }

    @JavascriptInterface
    fun playAudio(audioJson: String) {
        scope.launch {
            try {
                val json = JSONObject(audioJson)
                val audioId = json.optString("id", "")
                val title = json.optString("title", "Study Audio")
                val subjectName = json.optString("subject_name", "Smriti")
                val driveFileId = json.optString("google_drive_file_id", "")
                val rawUrl = json.optString("file_url", "")
                val localOverridePath = json.optString("local_file_path", "")

                val cachedEntity = if (audioId.isNotBlank()) db.audioDao().getAudioById(audioId) else null
                val resolvedUri = resolvePlayableUri(
                    audioId = audioId,
                    cachedEntity = cachedEntity,
                    localOverridePath = localOverridePath,
                    driveFileId = driveFileId,
                    rawUrl = rawUrl
                )

                if (resolvedUri.isNullOrBlank()) {
                    sendEventToJs(
                        "playbackError",
                        JSONObject().put("id", audioId).put("message", "No playable local or cloud audio source available").toString()
                    )
                    return@launch
                }

                // Credit saved bytes when playing locally cached file instead of fetching Drive again
                if (resolvedUri.startsWith("file://") && driveFileId.isNotBlank() && driveFileId != "null") {
                    val savedBytes = cachedEntity?.fileSizeBytes?.takeIf { it > 0L }
                        ?: run {
                            val uriPath = Uri.parse(resolvedUri).path
                            if (uriPath != null) File(uriPath).length() else 0L
                        }
                    if (savedBytes > 0L) {
                        mobileDataStatsManager.recordCacheHitSaved(savedBytes)
                    }
                }

                mainHandler.post {
                    wasEndedReported = false
                    val player = SmritiMediaPlaybackService.activePlayerInstance
                    if (player != null) {
                        val metadata = MediaMetadata.Builder()
                            .setTitle(title)
                            .setArtist(subjectName)
                            .build()
                        val mediaItem = MediaItem.Builder()
                            .setUri(resolvedUri)
                            .setMediaId(audioId)
                            .setMediaMetadata(metadata)
                            .build()

                        player.setMediaItem(mediaItem)
                        player.prepare()
                        player.play()

                        sendEventToJs("playbackStateChanged", JSONObject().put("isPlaying", true).toString())
                    }
                }
            } catch (e: Exception) {
                Log.e(TAG, "Error in playAudio", e)
            }
        }
    }

    internal fun resolvePlayableUri(
        audioId: String,
        cachedEntity: CachedAudioEntity?,
        localOverridePath: String,
        driveFileId: String,
        rawUrl: String
    ): String? {
        // 1. Offline downloaded file persisted in Room
        val dbPath = cachedEntity?.localFilePath
        if (!dbPath.isNullOrBlank()) {
            val f = File(dbPath)
            if (f.exists() && f.length() > 0L) return Uri.fromFile(f).toString()
        }

        // 2. Explicit local file path
        if (localOverridePath.isNotBlank()) {
            val f = File(localOverridePath)
            if (f.exists() && f.length() > 0L) return Uri.fromFile(f).toString()
        }

        // 3. Map appassets.androidplatform.net/files/... directly to filesDir for ExoPlayer
        if (rawUrl.startsWith("https://appassets.androidplatform.net/files/")) {
            val rel = rawUrl.removePrefix("https://appassets.androidplatform.net/files/")
            val mappedFile = File(context.filesDir, rel)
            if (mappedFile.exists() && mappedFile.length() > 0L) return Uri.fromFile(mappedFile).toString()
        }

        // 4. Conventional downloaded audio file in filesDir/audio/
        if (audioId.isNotBlank()) {
            val audioDir = File(context.filesDir, "audio")
            listOf("m4a", "mp3", "wav", "ogg", "webm").forEach { ext ->
                val candidate = File(audioDir, "$audioId.$ext")
                if (candidate.exists() && candidate.length() > 0L) return Uri.fromFile(candidate).toString()
            }
        }

        // 5. Authenticated Google Drive streaming URL (bearer header attached by SmritiMediaPlaybackService)
        val effectiveDriveId = driveFileId.ifBlank { cachedEntity?.googleDriveFileId.orEmpty() }
        if (effectiveDriveId.isNotBlank() && effectiveDriveId != "null") {
            return SmritiAuthStore.buildDriveStreamUrl(effectiveDriveId)
        }

        // 6. Direct remote URL (HTTPS)
        if (rawUrl.isNotBlank() && !rawUrl.startsWith("blob:")) {
            return rawUrl
        }
        return null
    }

    @JavascriptInterface
    fun pauseAudio() {
        mainHandler.post {
            SmritiMediaPlaybackService.activePlayerInstance?.pause()
            sendEventToJs("playbackStateChanged", JSONObject().put("isPlaying", false).toString())
        }
    }

    @JavascriptInterface
    fun resumeAudio() {
        mainHandler.post {
            SmritiMediaPlaybackService.activePlayerInstance?.play()
            sendEventToJs("playbackStateChanged", JSONObject().put("isPlaying", true).toString())
        }
    }

    @JavascriptInterface
    fun seekAudio(positionMs: Long) {
        mainHandler.post {
            SmritiMediaPlaybackService.activePlayerInstance?.seekTo(positionMs)
        }
    }

    @JavascriptInterface
    fun setPlaybackSpeed(speed: Float) {
        mainHandler.post {
            SmritiMediaPlaybackService.activePlayerInstance?.playbackParameters = PlaybackParameters(speed)
        }
    }

    @OptIn(UnstableApi::class)
    @JavascriptInterface
    fun setABLoop(enabled: Boolean, startMs: Long, endMs: Long) {
        SmritiMediaPlaybackService.setAbLoop(enabled, startMs, endMs)
    }

    @JavascriptInterface
    fun getPlaybackState(): String {
        val result = JSONObject()
        val latch = java.util.concurrent.CountDownLatch(1)
        mainHandler.post {
            try {
                val player = SmritiMediaPlaybackService.activePlayerInstance
                result.put("positionMs", (player?.currentPosition ?: 0L).coerceAtLeast(0L))
                result.put("durationMs", (player?.duration ?: 0L).coerceAtLeast(0L))
                result.put("isPlaying", player?.isPlaying == true)
                result.put("mediaId", player?.currentMediaItem?.mediaId ?: "")
                result.put("playbackSpeed", (player?.playbackParameters?.speed ?: 1.0f).toDouble())
            } catch (e: Exception) {
                Log.w(TAG, "getPlaybackState error", e)
            } finally {
                latch.countDown()
            }
        }
        try {
            latch.await(250, java.util.concurrent.TimeUnit.MILLISECONDS)
        } catch (_: InterruptedException) {}
        return result.toString()
    }

    @JavascriptInterface
    fun setAudioEffects(effectsJson: String) {
        try {
            val json = JSONObject(effectsJson)
            val eqPreset = json.optString("eqPreset", "voice_clarity")
            val skipSilence = json.optBoolean("skipSilence", false)
            val loudnessBoost = json.optBoolean("loudnessBoost", false)
            mainHandler.post {
                SmritiMediaPlaybackService.applyAudioEffects(eqPreset, skipSilence, loudnessBoost)
            }
        } catch (e: Exception) {
            Log.w(TAG, "Invalid setAudioEffects payload", e)
        }
    }

    @JavascriptInterface
    fun triggerHapticFeedback(patternType: String) {
        mainHandler.post {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    val vibratorManager = context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
                    val vibrator = vibratorManager?.defaultVibrator
                    if (vibrator != null && vibrator.hasVibrator()) {
                        val duration = when (patternType) {
                            "heavy" -> 35L
                            "medium" -> 22L
                            "double" -> 15L
                            else -> 12L
                        }
                        val amplitude = when (patternType) {
                            "heavy" -> 255
                            "medium" -> 180
                            else -> 120
                        }
                        vibrator.vibrate(VibrationEffect.createOneShot(duration, amplitude))
                        return@post
                    }
                } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    @Suppress("DEPRECATION")
                    val vibrator = context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
                    if (vibrator != null && vibrator.hasVibrator()) {
                        val duration = when (patternType) {
                            "heavy" -> 35L
                            "medium" -> 22L
                            "double" -> 15L
                            else -> 12L
                        }
                        val amplitude = when (patternType) {
                            "heavy" -> 255
                            "medium" -> 180
                            else -> 120
                        }
                        vibrator.vibrate(VibrationEffect.createOneShot(duration, amplitude))
                        return@post
                    }
                }
                webView.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP)
            } catch (_: Exception) {
                // ignore
            }
        }
    }

    @JavascriptInterface
    fun startRecording() {
        recorderHelper.startRecording()
    }

    @JavascriptInterface
    fun startRecordingWithOptions(optionsJson: String) {
        val opts = try {
            val json = JSONObject(optionsJson)
            AudioRecorderHelper.RecordingOptions(
                mode = json.optString("mode", "voice"),
                noiseReductionLevel = json.optString("noiseReductionLevel", "balanced"),
                enableNoiseSuppression = json.optBoolean("enableNoiseSuppression", true)
            )
        } catch (_: Exception) {
            AudioRecorderHelper.RecordingOptions()
        }
        recorderHelper.startRecording(opts)
    }

    @JavascriptInterface
    fun pauseRecording() {
        recorderHelper.pauseRecording()
    }

    @JavascriptInterface
    fun resumeRecording() {
        recorderHelper.resumeRecording()
    }

    @JavascriptInterface
    fun stopRecording() {
        val file = recorderHelper.stopRecording()
        if (file != null) {
            val relativePath = file.relativeTo(context.filesDir).path.replace(File.separatorChar, '/')
            val secureAssetUri = "https://appassets.androidplatform.net/files/$relativePath"
            val payload = JSONObject().apply {
                put("fileUri", secureAssetUri)
                put("filePath", file.absolutePath)
                put("fileSizeBytes", file.length())
            }
            sendEventToJs("recordingCompleted", payload.toString())
        }
    }

    @JavascriptInterface
    fun getStorageInformation(): String {
        val mediaCacheSize = PlayerCacheManager.getCacheSizeBytes(context)
        val cacheSize = maxOf(getFolderSize(context.cacheDir), mediaCacheSize)
        var audioFilesSize = getFolderSize(File(context.filesDir, "audio")) + getFolderSize(File(context.filesDir, "recordings"))
        context.filesDir.listFiles()?.forEach { file ->
            if (file.isFile) {
                val name = file.name.lowercase()
                if (name.endsWith(".m4a") || name.endsWith(".mp3") || name.endsWith(".wav") || name.startsWith("rec_")) {
                    audioFilesSize += file.length()
                }
            }
        }
        val dbFile = File(context.getDatabasePath("smriti_operational.db").path)
        val dbSize = if (dbFile.exists()) dbFile.length() else 0L
        val pendingCount = runBlocking(Dispatchers.IO) {
            try {
                db.playbackEventDao().getPendingEventsCount()
            } catch (_: Exception) {
                0
            }
        }

        val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
        val isLowRam = am?.isLowRamDevice == true
        val statFs = try {
            StatFs(context.filesDir.absolutePath)
        } catch (_: Exception) {
            null
        }
        val availableBytes = statFs?.availableBytes ?: 0L
        val totalBytes = statFs?.totalBytes ?: 0L
        val isLowEnd = isLowRam || (availableBytes in 1 until 1_200_000_000L)
        val recommendedLimitMb = PlayerCacheManager.recommendCacheLimitMb(context)

        return JSONObject().apply {
            put("cachedAudioBytes", cacheSize)
            put("explicitDownloadsBytes", audioFilesSize)
            put("metadataDbBytes", dbSize)
            put("pendingSyncCount", pendingCount)
            put("googleDriveUsedBytes", 0L)
            put("availableDeviceBytes", availableBytes)
            put("totalDeviceBytes", totalBytes)
            put("isLowEndDevice", isLowEnd)
            put("recommendedCacheLimitMb", recommendedLimitMb)
        }.toString()
    }

    @JavascriptInterface
    fun setCacheLimitMb(limitMb: Int) {
        PlayerCacheManager.setCacheLimitMb(context, limitMb)
    }

    @JavascriptInterface
    fun clearTemporaryCache() {
        mainHandler.post {
            try {
                webView.clearCache(true)
            } catch (e: Exception) {
                Log.w(TAG, "Error clearing webview cache", e)
            }
        }
        try {
            PlayerCacheManager.clearCache(context)
            context.cacheDir.deleteRecursively()
            context.cacheDir.mkdirs()
        } catch (e: Exception) {
            Log.w(TAG, "Error clearing cacheDir", e)
        }
    }

    @JavascriptInterface
    fun purgeAllLocalData() {
        mainHandler.post {
            try {
                val player = SmritiMediaPlaybackService.activePlayerInstance
                player?.stop()
                player?.clearMediaItems()
                webView.clearCache(true)
                sendEventToJs("playbackStateChanged", JSONObject().put("isPlaying", false).toString())
            } catch (e: Exception) {
                Log.w(TAG, "Error resetting player/webview", e)
            }
        }
        try {
            authStore.clearAll()
            scope.launch {
                try {
                    db.audioDao().clearAllAudio()
                    db.playbackEventDao().clearAllEvents()
                    db.revisionDao().clearAllRevisions()
                } catch (e: Exception) {
                    Log.w(TAG, "Error wiping Room DB", e)
                }
            }

            PlayerCacheManager.clearCache(context)
            mobileDataStatsManager.resetCycle()
            context.cacheDir.deleteRecursively()
            context.cacheDir.mkdirs()
            File(context.filesDir, "audio").deleteRecursively()
            File(context.filesDir, "recordings").deleteRecursively()

            context.filesDir.listFiles()?.forEach { file ->
                if (file.isFile) {
                    val name = file.name.lowercase()
                    if (name.endsWith(".m4a") || name.endsWith(".mp3") || name.endsWith(".wav") || name.startsWith("rec_")) {
                        file.delete()
                    }
                }
            }
        } catch (e: Exception) {
            Log.w(TAG, "Error purging files", e)
        }
    }

    @JavascriptInterface
    fun downloadForOffline(audioJson: String) {
        scope.launch {
            try {
                val json = JSONObject(audioJson)
                val id = json.getString("id")
                val driveFileId = json.optString("google_drive_file_id", "").takeIf { it.isNotBlank() && it != "null" }
                val rawUrl = json.optString("file_url", "").takeIf { it.isNotBlank() && it != "null" }
                val downloadUrl = when {
                    !driveFileId.isNullOrBlank() -> SmritiAuthStore.buildDriveStreamUrl(driveFileId)
                    !rawUrl.isNullOrBlank() && rawUrl.startsWith("http") -> rawUrl
                    else -> null
                }

                val existing = db.audioDao().getAudioById(id)
                val entity = CachedAudioEntity(
                    id = id,
                    title = json.optString("title", existing?.title ?: ""),
                    subjectName = json.optString("subject_name", existing?.subjectName ?: ""),
                    durationSeconds = json.optDouble("duration_seconds", existing?.durationSeconds ?: 0.0),
                    localFilePath = existing?.localFilePath,
                    googleDriveFileId = driveFileId ?: existing?.googleDriveFileId,
                    fileSizeBytes = json.optLong("file_size_bytes", existing?.fileSizeBytes ?: 0L),
                    isFavorite = json.optBoolean("is_favorite", existing?.isFavorite ?: false),
                    lastListenedAt = System.currentTimeMillis(),
                    playCount = json.optInt("play_count", existing?.playCount ?: 0),
                    lastPlayedAt = if (json.has("last_played_at")) System.currentTimeMillis() else existing?.lastPlayedAt
                )
                db.audioDao().insertOrUpdateAudio(entity)

                if (!downloadUrl.isNullOrBlank()) {
                    val input = Data.Builder()
                        .putString(OfflineDownloadWorker.KEY_AUDIO_ID, id)
                        .putString(OfflineDownloadWorker.KEY_DOWNLOAD_URL, downloadUrl)
                        .putString(OfflineDownloadWorker.KEY_FILE_EXT, "m4a")
                        .build()

                    val workRequest = OneTimeWorkRequestBuilder<OfflineDownloadWorker>()
                        .setInputData(input)
                        .setConstraints(
                            Constraints.Builder()
                                .setRequiredNetworkType(NetworkType.CONNECTED)
                                .build()
                        )
                        .build()

                    WorkManager.getInstance(context.applicationContext)
                        .enqueueUniqueWork("download_$id", ExistingWorkPolicy.REPLACE, workRequest)
                }
            } catch (e: Exception) {
                Log.e(TAG, "Error queueing offline download", e)
            }
        }
    }

    @JavascriptInterface
    fun getOfflineDownloads(): String {
        return runBlocking(Dispatchers.IO) {
            try {
                val items = db.audioDao().getAllCachedAudioSnapshot()
                val arr = JSONArray()
                items.forEach { item ->
                    val localExists = !item.localFilePath.isNullOrBlank() && File(item.localFilePath).exists()
                    arr.put(
                        JSONObject().apply {
                            put("id", item.id)
                            put("title", item.title)
                            put("subject_name", item.subjectName)
                            put("duration_seconds", item.durationSeconds)
                            put("local_file_path", item.localFilePath ?: JSONObject.NULL)
                            put("is_downloaded", localExists)
                            put("google_drive_file_id", item.googleDriveFileId ?: JSONObject.NULL)
                            put("file_size_bytes", item.fileSizeBytes)
                            put("is_favorite", item.isFavorite)
                            put("play_count", item.playCount)
                            put("last_listened_at", item.lastListenedAt ?: JSONObject.NULL)
                        }
                    )
                }
                arr.toString()
            } catch (e: Exception) {
                Log.w(TAG, "Failed reading offline downloads", e)
                "[]"
            }
        }
    }

    @JavascriptInterface
    fun syncAuthTokens(tokensJson: String) {
        authStore.syncFromJson(tokensJson)
    }

    @JavascriptInterface
    fun getPendingPlaybackEvents(): String {
        return runBlocking(Dispatchers.IO) {
            try {
                val events = db.playbackEventDao().getPendingEvents()
                val arr = JSONArray()
                events.forEach { ev ->
                    arr.put(
                        JSONObject().apply {
                            put("id", ev.id)
                            put("audio_id", ev.audioId)
                            put("start_timestamp", ev.startTimestamp)
                            put("end_timestamp", ev.endTimestamp)
                            put("actual_duration_seconds", ev.actualDurationSeconds)
                            put("completion_percentage", ev.completionPercentage)
                            put("is_completed_play", ev.isCompletedPlay)
                            put("playback_speed", ev.playbackSpeed.toDouble())
                            put("verified_full_play", ev.verifiedFullPlay)
                            put("client_recorded_at", ev.clientRecordedAt)
                        }
                    )
                }
                arr.toString()
            } catch (e: Exception) {
                Log.w(TAG, "Failed reading pending playback events", e)
                "[]"
            }
        }
    }

    @JavascriptInterface
    fun markPlaybackEventsSynced(idsJson: String) {
        scope.launch {
            try {
                val arr = JSONArray(idsJson)
                val ids = mutableListOf<String>()
                for (i in 0 until arr.length()) {
                    val id = arr.optString(i, "")
                    if (id.isNotBlank()) ids.add(id)
                }
                if (ids.isNotEmpty()) {
                    db.playbackEventDao().deleteSyncedEvents(ids)
                }
            } catch (e: Exception) {
                Log.w(TAG, "Failed deleting synced playback events", e)
            }
        }
    }

    @JavascriptInterface
    fun recordVerifiedFullPlay(audioId: String, durationSeconds: Double, speed: Float) {
        scope.launch {
            try {
                val now = System.currentTimeMillis()
                val event = PendingPlaybackEventEntity(
                    id = java.util.UUID.randomUUID().toString(),
                    audioId = audioId,
                    startTimestamp = now - (durationSeconds * 1000).toLong(),
                    endTimestamp = now,
                    actualDurationSeconds = durationSeconds,
                    completionPercentage = 100.0,
                    isCompletedPlay = true,
                    playbackSpeed = speed,
                    clientRecordedAt = now,
                    retryCount = 0,
                    verifiedFullPlay = true
                )
                db.playbackEventDao().insertEvent(event)
                db.audioDao().incrementPlayCount(audioId, 1, now)
            } catch (e: Exception) {
                Log.e(TAG, "Failed recording verified full play", e)
            }
        }
    }

    @JavascriptInterface
    fun removeOfflineDownload(audioId: String) {
        scope.launch {
            try {
                val existing = db.audioDao().getAudioById(audioId)
                if (!existing?.localFilePath.isNullOrBlank()) {
                    File(existing!!.localFilePath!!).delete()
                }
                db.audioDao().deleteAudio(audioId)
            } catch (e: Exception) {
                Log.w(TAG, "Failed removing offline download $audioId", e)
            }
        }
    }

    @JavascriptInterface
    fun getMobileDataUsage(): String {
        return mobileDataStatsManager.getUsageJson()
    }

    @JavascriptInterface
    fun resetMobileDataCycle() {
        mobileDataStatsManager.resetCycle()
    }

    @JavascriptInterface
    fun recordDataTransferBytes(direction: String, networkType: String, bytes: Long, savedBytes: Long) {
        mobileDataStatsManager.recordTransferBytes(direction, networkType, bytes, savedBytes)
    }

    // ---- Pre-arranged AdMob Bridge Surface ----

    @JavascriptInterface
    fun isAdsConfigured(): Boolean = adMobManager.isConfigured()

    @JavascriptInterface
    fun showBannerAd(placement: String, rectJson: String): Boolean {
        return adMobManager.showBannerAd(placement, rectJson)
    }

    @JavascriptInterface
    fun hideBannerAd(placement: String): Boolean {
        return adMobManager.hideBannerAd(placement)
    }

    @JavascriptInterface
    fun showRewardedAd(requestId: String) {
        adMobManager.showRewardedAd(requestId) { payload ->
            sendEventToJs("adRewardResult", payload.toString())
        }
    }

    @JavascriptInterface
    fun exitApp() {
        mainHandler.post {
            (context as? Activity)?.finish()
        }
    }

    @JavascriptInterface
    fun shareText(title: String, text: String) {
        mainHandler.post {
            try {
                val sendIntent = Intent().apply {
                    action = Intent.ACTION_SEND
                    putExtra(Intent.EXTRA_TEXT, text)
                    if (title.isNotEmpty()) {
                        putExtra(Intent.EXTRA_SUBJECT, title)
                    }
                    type = "text/plain"
                }
                val shareIntent = Intent.createChooser(sendIntent, title.ifEmpty { "Share via" })
                shareIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                context.startActivity(shareIntent)
            } catch (e: Exception) {
                Log.w(TAG, "Error sharing text", e)
            }
        }
    }

    private fun getFolderSize(file: File?): Long {
        if (file == null || !file.exists()) return 0
        var size: Long = 0
        file.listFiles()?.forEach { child ->
            size += if (child.isDirectory) getFolderSize(child) else child.length()
        }
        return size
    }

    companion object {
        private const val TAG = "SmritiWebBridge"
    }
}
