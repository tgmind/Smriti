package com.smriti.app.media

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Intent
import android.media.audiofx.Equalizer
import android.media.audiofx.LoudnessEnhancer
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.annotation.OptIn
import androidx.core.app.NotificationCompat
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.analytics.AnalyticsListener
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import com.smriti.app.R
import com.smriti.app.data.SmritiAuthStore

/**
 * SMRITI Foreground Audio Playback Engine powered by Jetpack Media3 ExoPlayer.
 * - Uses singleton SimpleCache (PlayerCacheManager) so repeat listening costs 0 mobile data
 * - Hardware/native voice DSP: Skip Silence, 5-band Equalizer presets & LoudnessEnhancer
 * - Sample-accurate A-B Study Loop & AudioBecomingNoisy protection
 */
@OptIn(UnstableApi::class)
class SmritiMediaPlaybackService : MediaSessionService() {

    private var player: ExoPlayer? = null
    private var mediaSession: MediaSession? = null
    private var equalizer: Equalizer? = null
    private var loudnessEnhancer: LoudnessEnhancer? = null
    private val loopHandler = Handler(Looper.getMainLooper())

    private val abLoopRunnable = object : Runnable {
        override fun run() {
            val activePlayer = player
            if (
                activePlayer != null &&
                abLoopEnabled &&
                abLoopEndMs > abLoopStartMs &&
                activePlayer.isPlaying &&
                activePlayer.currentPosition >= abLoopEndMs
            ) {
                activePlayer.seekTo(abLoopStartMs)
            }
            loopHandler.postDelayed(this, 180L)
        }
    }

    companion object {
        private const val TAG = "SmritiPlaybackService"
        const val CHANNEL_ID = "smriti_media_playback"
        const val NOTIFICATION_ID = 1001

        var activePlayerInstance: ExoPlayer? = null
        @Volatile
        var activeServiceInstance: SmritiMediaPlaybackService? = null

        var abLoopEnabled: Boolean = false
        var abLoopStartMs: Long = 0L
        var abLoopEndMs: Long = 0L

        @Volatile
        var currentEqPreset: String = "voice_clarity"
        @Volatile
        var currentSkipSilence: Boolean = false
        @Volatile
        var currentLoudnessBoost: Boolean = false

        fun setAbLoop(enabled: Boolean, startMs: Long, endMs: Long) {
            val safeStart = maxOf(0L, startMs)
            val validRange = enabled && endMs > safeStart
            abLoopEnabled = validRange
            abLoopStartMs = safeStart
            abLoopEndMs = if (validRange) endMs else 0L
        }

        fun applyAudioEffects(eqPreset: String, skipSilence: Boolean, loudnessBoost: Boolean) {
            currentEqPreset = eqPreset
            currentSkipSilence = skipSilence
            currentLoudnessBoost = loudnessBoost

            val p = activePlayerInstance
            if (p != null) {
                try {
                    p.skipSilenceEnabled = skipSilence
                } catch (e: Exception) {
                    Log.w(TAG, "skipSilenceEnabled notice", e)
                }
            }
            activeServiceInstance?.rebindAudioEffects(p?.audioSessionId ?: C.AUDIO_SESSION_ID_UNSET)
        }
    }

    override fun onCreate() {
        super.onCreate()
        activeServiceInstance = this
        SmritiAuthStore(this)
        createNotificationChannelIfNeeded()

        val audioAttributes = AudioAttributes.Builder()
            .setContentType(C.AUDIO_CONTENT_TYPE_SPEECH)
            .setUsage(C.USAGE_MEDIA)
            .build()

        val dataSourceFactory = PlayerCacheManager.createDataSourceFactory(this)

        val exoPlayer = ExoPlayer.Builder(this)
            .setMediaSourceFactory(DefaultMediaSourceFactory(dataSourceFactory))
            .setAudioAttributes(audioAttributes, true)
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .build()

        exoPlayer.skipSilenceEnabled = currentSkipSilence

        exoPlayer.addAnalyticsListener(object : AnalyticsListener {
            override fun onAudioSessionIdChanged(
                eventTime: AnalyticsListener.EventTime,
                audioSessionId: Int
            ) {
                rebindAudioEffects(audioSessionId)
            }
        })

        exoPlayer.addListener(object : Player.Listener {
            override fun onAudioSessionIdChanged(audioSessionId: Int) {
                rebindAudioEffects(audioSessionId)
            }
        })

        player = exoPlayer
        activePlayerInstance = exoPlayer

        mediaSession = MediaSession.Builder(this, exoPlayer).build()
        loopHandler.post(abLoopRunnable)
    }

    @Synchronized
    internal fun rebindAudioEffects(audioSessionId: Int) {
        if (audioSessionId == C.AUDIO_SESSION_ID_UNSET || audioSessionId == 0) return

        // 1. Configure 5-band Equalizer for clear speech vs warm music/lectures
        try {
            equalizer?.release()
        } catch (_: Exception) {}
        try {
            val eq = Equalizer(0, audioSessionId)
            val numBands = eq.numberOfBands.toInt()
            val levelRange = eq.bandLevelRange
            val minLevel = levelRange[0].toInt()
            val maxLevel = levelRange[1].toInt()

            fun clampLevel(mb: Int): Short = mb.coerceIn(minLevel, maxLevel).toShort()

            for (b in 0 until numBands) {
                val centerFreqHz = eq.getCenterFreq(b.toShort()) / 1000
                val gainMb = when (currentEqPreset) {
                    "voice_clarity" -> when {
                        centerFreqHz < 160 -> -250
                        centerFreqHz in 160..600 -> 50
                        centerFreqHz in 601..3500 -> 350
                        else -> 120
                    }
                    "lecture_boost" -> when {
                        centerFreqHz < 200 -> -350
                        centerFreqHz in 800..4200 -> 450
                        else -> 150
                    }
                    "warm_bass" -> when {
                        centerFreqHz < 220 -> 300
                        centerFreqHz in 220..1200 -> 100
                        else -> -50
                    }
                    else -> 0 // balanced
                }
                eq.setBandLevel(b.toShort(), clampLevel(gainMb))
            }
            eq.enabled = currentEqPreset != "balanced"
            equalizer = eq
        } catch (e: Exception) {
            Log.w(TAG, "Equalizer init unavailable on audioSession=$audioSessionId", e)
        }

        // 2. Configure LoudnessEnhancer for soft-spoken / distant classroom lectures
        try {
            loudnessEnhancer?.release()
        } catch (_: Exception) {}
        try {
            val enhancer = LoudnessEnhancer(audioSessionId)
            enhancer.setTargetGain(if (currentLoudnessBoost) 450 else 0)
            enhancer.enabled = currentLoudnessBoost
            loudnessEnhancer = enhancer
        } catch (e: Exception) {
            Log.w(TAG, "LoudnessEnhancer init unavailable", e)
        }
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? {
        return mediaSession
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        val activePlayer = player
        if (activePlayer == null || !activePlayer.playWhenReady || activePlayer.mediaItemCount == 0) {
            stopSelf()
        }
    }

    override fun onDestroy() {
        loopHandler.removeCallbacks(abLoopRunnable)
        try { equalizer?.release() } catch (_: Exception) {}
        try { loudnessEnhancer?.release() } catch (_: Exception) {}
        equalizer = null
        loudnessEnhancer = null
        activePlayerInstance = null
        activeServiceInstance = null
        mediaSession?.run {
            player.release()
            release()
            mediaSession = null
        }
        player = null
        super.onDestroy()
    }

    private fun createNotificationChannelIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val nm = getSystemService(NotificationManager::class.java) ?: return
            if (nm.getNotificationChannel(CHANNEL_ID) == null) {
                val channel = NotificationChannel(
                    CHANNEL_ID,
                    "Smriti Audio Study Player",
                    NotificationManager.IMPORTANCE_LOW
                ).apply {
                    description = "Background playback controls for your lectures & flashcards"
                    setShowBadge(false)
                }
                nm.createNotificationChannel(channel)
            }
        }
    }
}
