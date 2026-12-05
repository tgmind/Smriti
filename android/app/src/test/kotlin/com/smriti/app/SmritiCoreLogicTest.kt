package com.smriti.app

import com.smriti.app.data.CachedAudioEntity
import com.smriti.app.data.PendingPlaybackEventEntity
import com.smriti.app.data.SmritiAuthStore
import com.smriti.app.media.SmritiMediaPlaybackService
import com.smriti.app.recorder.PcmDspProcessor
import com.smriti.app.workers.OfflineDownloadWorker
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SmritiCoreLogicTest {

    @Test
    fun `buildDriveStreamUrl formats Google Drive alt media URL correctly`() {
        val url = SmritiAuthStore.buildDriveStreamUrl("abc_123_XYZ")
        assertEquals("https://www.googleapis.com/drive/v3/files/abc_123_XYZ?alt=media", url)
    }

    @Test
    fun `setAbLoop validates start and end timestamps before enabling loop`() {
        SmritiMediaPlaybackService.setAbLoop(enabled = true, startMs = 15_000L, endMs = 45_000L)
        assertTrue(SmritiMediaPlaybackService.abLoopEnabled)
        assertEquals(15_000L, SmritiMediaPlaybackService.abLoopStartMs)
        assertEquals(45_000L, SmritiMediaPlaybackService.abLoopEndMs)

        // Invalid range (end <= start) must stay disabled
        SmritiMediaPlaybackService.setAbLoop(enabled = true, startMs = 50_000L, endMs = 10_000L)
        assertFalse(SmritiMediaPlaybackService.abLoopEnabled)

        // Explicit disable clears enabled flag
        SmritiMediaPlaybackService.setAbLoop(enabled = false, startMs = 5_000L, endMs = 20_000L)
        assertFalse(SmritiMediaPlaybackService.abLoopEnabled)
    }

    @Test
    fun `CachedAudioEntity and PendingPlaybackEventEntity preserve v2 defaults`() {
        val audio = CachedAudioEntity(
            id = "track-1",
            title = "Rigveda Sukta 1",
            subjectName = "Veda",
            durationSeconds = 180.0,
            localFilePath = "/data/user/0/com.smriti.app/files/audio/track-1.m4a",
            googleDriveFileId = "drive-file-1",
            fileSizeBytes = 1024L * 512L,
            playCount = 3
        )
        assertEquals("track-1", audio.id)
        assertEquals(3, audio.playCount)

        val event = PendingPlaybackEventEntity(
            id = "ev-1",
            audioId = "track-1",
            startTimestamp = 1000L,
            endTimestamp = 181000L,
            actualDurationSeconds = 180.0,
            completionPercentage = 100.0,
            isCompletedPlay = true,
            playbackSpeed = 1.0f,
            verifiedFullPlay = true
        )
        assertTrue(event.verifiedFullPlay)
        assertEquals(0, event.retryCount)
    }

    @Test
    fun `OfflineDownloadWorker input keys remain stable`() {
        assertEquals("audio_id", OfflineDownloadWorker.KEY_AUDIO_ID)
        assertEquals("download_url", OfflineDownloadWorker.KEY_DOWNLOAD_URL)
        assertEquals("local_path", OfflineDownloadWorker.KEY_LOCAL_PATH)
    }

    @Test
    fun `PcmDspProcessor attenuates low quiet background floor while preserving loud voice and soft limiting peaks`() {
        val processor = PcmDspProcessor(
            sampleRateHz = 44100,
            cutoffHz = 85.0,
            noiseFloorThreshold = 0.02,
            attenuationFactor = 0.1,
            enableHighPass = true,
            enableNoiseGate = true
        )

        // 1. Quiet background hiss below threshold (~0.005 RMS) should attenuate strongly
        val quietBuffer = ShortArray(1024) { i ->
            if (i % 2 == 0) 150 else -150
        }
        // Exhaust hold counter with multiple quiet blocks
        repeat(8) { processor.processInPlace(quietBuffer.copyOf(), quietBuffer.size) }
        val quietOut = quietBuffer.copyOf()
        processor.processInPlace(quietOut, quietOut.size)
        assertTrue(
            "Quiet background noise should be damped well below original peak",
            kotlin.math.abs(quietOut[500].toInt()) < 80
        )

        // 2. Loud voice-band signal (1 kHz sine) + extreme peak (> 0.99 FS) should open gate & soft-limit below full scale
        val loudBuffer = ShortArray(1024) { i ->
            (32700.0 * kotlin.math.sin(2.0 * kotlin.math.PI * 1000.0 * i / 44100.0)).toInt().toShort()
        }
        val amp = processor.processInPlace(loudBuffer, loudBuffer.size)
        val postPeak = loudBuffer.maxOf { kotlin.math.abs(it.toInt()) }
        assertTrue("Loud input should yield high normalized amplitude (was $amp)", amp >= 50)
        assertTrue(
            "Soft limiter must keep hot samples cleanly below +/- 30500 (peak was $postPeak)",
            postPeak <= 30500
        )
        assertTrue(
            "Loud voice should remain audible after limiting (peak was $postPeak)",
            postPeak >= 18000
        )
    }
}
