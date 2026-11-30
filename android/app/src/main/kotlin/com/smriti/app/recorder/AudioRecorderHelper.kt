package com.smriti.app.recorder

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.MediaMuxer
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.media.audiofx.AutomaticGainControl
import android.media.audiofx.NoiseSuppressor
import android.os.Build
import android.util.Log
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import java.io.File
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Industry-grade Android Audio Recorder & Hardware + Software Noise Removal Engine.
 * Primary pipeline: AudioRecord (44.1 kHz 16-bit mono PCM, VOICE_RECOGNITION) -> Hardware AudioFX
 * (NoiseSuppressor + AcousticEchoCanceler + AutomaticGainControl) -> PcmDspProcessor
 * (85/100Hz high-pass + adaptive noise gate + soft limiter) -> Hardware LC-AAC MediaCodec + MediaMuxer (.m4a).
 * Gracefully falls back to MediaRecorder only if AudioRecord/MediaCodec fails on restricted hardware.
 */
class AudioRecorderHelper(
    private val context: Context,
    private val onAmplitudeSample: (Int) -> Unit
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    private var audioRecord: AudioRecord? = null
    private var mediaCodec: MediaCodec? = null
    private var mediaMuxer: MediaMuxer? = null
    private var noiseSuppressor: NoiseSuppressor? = null
    private var echoCanceler: AcousticEchoCanceler? = null
    private var automaticGainControl: AutomaticGainControl? = null

    private var fallbackRecorder: MediaRecorder? = null
    private var usingFallback = false

    private var currentOutputFile: File? = null
    private var recordJob: Job? = null
    private val isRecording = AtomicBoolean(false)
    private val isPaused = AtomicBoolean(false)

    data class RecordingOptions(
        val mode: String = "voice", // "voice" | "lecture" | "music"
        val noiseReductionLevel: String = "balanced", // "studio" | "balanced" | "light" | "off"
        val enableNoiseSuppression: Boolean = true
    )

    @SuppressLint("MissingPermission")
    fun startRecording(options: RecordingOptions = RecordingOptions()): File? {
        stopRecording()

        val recordingsDir = File(context.filesDir, "recordings").apply { mkdirs() }
        val outputFile = File(recordingsDir, "smriti_rec_${System.currentTimeMillis()}.m4a")
        currentOutputFile = outputFile

        val enableNs = options.enableNoiseSuppression && options.noiseReductionLevel != "off"

        try {
            val sampleRate = 44_100
            val channelConfig = AudioFormat.CHANNEL_IN_MONO
            val audioFormat = AudioFormat.ENCODING_PCM_16BIT
            val minBuf = AudioRecord.getMinBufferSize(sampleRate, channelConfig, audioFormat)
            if (minBuf <= 0) {
                throw IllegalStateException("Invalid AudioRecord buffer size: $minBuf")
            }

            val source = when {
                options.mode == "music" && !enableNs -> MediaRecorder.AudioSource.MIC
                else -> MediaRecorder.AudioSource.VOICE_RECOGNITION
            }

            val recorder = AudioRecord(
                source,
                sampleRate,
                channelConfig,
                audioFormat,
                minBuf * 4
            )
            if (recorder.state != AudioRecord.STATE_INITIALIZED) {
                recorder.release()
                throw IllegalStateException("AudioRecord failed to initialize")
            }

            audioRecord = recorder
            val sessionId = recorder.audioSessionId

            if (enableNs) {
                if (NoiseSuppressor.isAvailable()) {
                    noiseSuppressor = NoiseSuppressor.create(sessionId)?.apply { enabled = true }
                }
                if (AcousticEchoCanceler.isAvailable()) {
                    echoCanceler = AcousticEchoCanceler.create(sessionId)?.apply { enabled = true }
                }
                if (AutomaticGainControl.isAvailable() && options.mode != "music") {
                    automaticGainControl = AutomaticGainControl.create(sessionId)?.apply { enabled = true }
                }
            }

            val bitrate = if (options.mode == "music") 96_000 else 64_000
            val format = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, sampleRate, 1).apply {
                setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC)
                setInteger(MediaFormat.KEY_BIT_RATE, bitrate)
                setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, minBuf * 2)
            }

            val codec = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_AAC)
            codec.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            codec.start()
            mediaCodec = codec

            val muxer = MediaMuxer(outputFile.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
            mediaMuxer = muxer

            val cutoffHz = if (options.mode == "lecture") 100.0 else 85.0
            val threshold = when (options.noiseReductionLevel) {
                "studio" -> 0.024
                "balanced" -> 0.014
                "light" -> 0.008
                else -> 0.0
            }
            val attenuation = when (options.noiseReductionLevel) {
                "studio" -> 0.06
                "balanced" -> 0.14
                "light" -> 0.28
                else -> 1.0
            }

            val dsp = PcmDspProcessor(
                sampleRateHz = sampleRate,
                cutoffHz = cutoffHz,
                noiseFloorThreshold = threshold,
                attenuationFactor = attenuation,
                enableHighPass = enableNs,
                enableNoiseGate = enableNs && options.mode != "music"
            )

            usingFallback = false
            isPaused.set(false)
            isRecording.set(true)
            recorder.startRecording()

            recordJob = scope.launch {
                runPcmToAacLoop(recorder, codec, muxer, dsp, sampleRate)
            }

            Log.d(
                TAG,
                "Started PCM+DSP+AAC recorder: mode=${options.mode}, nsLevel=${options.noiseReductionLevel}, hwNs=${noiseSuppressor != null}"
            )
            return outputFile
        } catch (e: Exception) {
            Log.w(TAG, "Primary PCM+AAC pipeline unavailable, falling back to MediaRecorder", e)
            releasePrimaryPipeline()
            return startMediaRecorderFallback(outputFile, options.mode)
        }
    }

    private fun CoroutineScope.runPcmToAacLoop(
        recorder: AudioRecord,
        codec: MediaCodec,
        muxer: MediaMuxer,
        dsp: PcmDspProcessor,
        sampleRate: Int
    ) {
        val frameSamples = 1024
        val pcmShortBuf = ShortArray(frameSamples)
        val byteBuf = ByteArray(frameSamples * 2)
        val bufferInfo = MediaCodec.BufferInfo()
        var muxerTrackIndex = -1
        var muxerStarted = false
        var totalEncodedSamples = 0L
        var lastAmpEmitMs = 0L

        try {
            while (isActive && isRecording.get()) {
                val readSamples = recorder.read(pcmShortBuf, 0, frameSamples)
                if (readSamples <= 0) continue

                if (isPaused.get()) {
                    val now = System.currentTimeMillis()
                    if (now - lastAmpEmitMs >= 140L) {
                        onAmplitudeSample(0)
                        lastAmpEmitMs = now
                    }
                    continue
                }

                val amp = dsp.processInPlace(pcmShortBuf, readSamples)
                val now = System.currentTimeMillis()
                if (now - lastAmpEmitMs >= 90L) {
                    onAmplitudeSample(amp)
                    lastAmpEmitMs = now
                }

                // Pack Little-Endian PCM 16-bit into byte buffer
                for (i in 0 until readSamples) {
                    val v = pcmShortBuf[i].toInt()
                    byteBuf[i * 2] = (v and 0xFF).toByte()
                    byteBuf[i * 2 + 1] = ((v ushr 8) and 0xFF).toByte()
                }

                val inIdx = codec.dequeueInputBuffer(10_000L)
                if (inIdx >= 0) {
                    val inputBuffer = codec.getInputBuffer(inIdx)
                    inputBuffer?.clear()
                    val byteLen = readSamples * 2
                    inputBuffer?.put(byteBuf, 0, byteLen)
                    val ptsUs = (totalEncodedSamples * 1_000_000L) / sampleRate
                    codec.queueInputBuffer(inIdx, 0, byteLen, ptsUs, 0)
                    totalEncodedSamples += readSamples
                }

                drainCodecToMuxer(codec, muxer, bufferInfo, { trackIdx ->
                    muxerTrackIndex = trackIdx
                    muxerStarted = true
                }, { muxerStarted }, { muxerTrackIndex })
            }

            // Signal EOS cleanly to MediaCodec & flush remaining AAC frames
            val eosIdx = codec.dequeueInputBuffer(20_000L)
            if (eosIdx >= 0) {
                val ptsUs = (totalEncodedSamples * 1_000_000L) / sampleRate
                codec.queueInputBuffer(eosIdx, 0, 0, ptsUs, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
            }
            drainCodecToMuxer(codec, muxer, bufferInfo, { trackIdx ->
                muxerTrackIndex = trackIdx
                muxerStarted = true
            }, { muxerStarted }, { muxerTrackIndex }, drainUntilEos = true)

            if (muxerStarted) {
                try { muxer.stop() } catch (_: Exception) {}
            }
        } catch (e: Exception) {
            Log.e(TAG, "Error in PCM->AAC encoding loop", e)
        }
    }

    private fun drainCodecToMuxer(
        codec: MediaCodec,
        muxer: MediaMuxer,
        bufferInfo: MediaCodec.BufferInfo,
        onStarted: (Int) -> Unit,
        isStarted: () -> Boolean,
        trackIndex: () -> Int,
        drainUntilEos: Boolean = false
    ) {
        var safety = 0
        while (safety++ < 64) {
            val outIdx = codec.dequeueOutputBuffer(bufferInfo, if (drainUntilEos) 10_000L else 0L)
            when {
                outIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
                    if (!isStarted()) {
                        val idx = muxer.addTrack(codec.outputFormat)
                        muxer.start()
                        onStarted(idx)
                    }
                }
                outIdx >= 0 -> {
                    val outBuf = codec.getOutputBuffer(outIdx)
                    if (outBuf != null && bufferInfo.size > 0 && (bufferInfo.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG) == 0 && isStarted()) {
                        outBuf.position(bufferInfo.offset)
                        outBuf.limit(bufferInfo.offset + bufferInfo.size)
                        muxer.writeSampleData(trackIndex(), outBuf, bufferInfo)
                    }
                    codec.releaseOutputBuffer(outIdx, false)
                    if ((bufferInfo.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
                        return
                    }
                }
                else -> {
                    if (!drainUntilEos) return
                    if (outIdx == MediaCodec.INFO_TRY_AGAIN_LATER) return
                }
            }
        }
    }

    private fun startMediaRecorderFallback(outputFile: File, mode: String): File? {
        return try {
            usingFallback = true
            @Suppress("DEPRECATION")
            val recorder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                MediaRecorder(context)
            } else {
                MediaRecorder()
            }
            recorder.apply {
                setAudioSource(MediaRecorder.AudioSource.VOICE_RECOGNITION)
                setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
                setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
                setAudioEncodingBitRate(if (mode == "music") 96_000 else 64_000)
                setAudioSamplingRate(44_100)
                setOutputFile(outputFile.absolutePath)
                prepare()
                start()
            }
            fallbackRecorder = recorder
            isRecording.set(true)
            isPaused.set(false)
            recordJob = scope.launch {
                while (isActive && isRecording.get()) {
                    val amp = try {
                        if (!isPaused.get()) ((fallbackRecorder?.maxAmplitude ?: 0) / 328).coerceIn(0, 100) else 0
                    } catch (_: Exception) {
                        0
                    }
                    onAmplitudeSample(amp)
                    kotlinx.coroutines.delay(95L)
                }
            }
            outputFile
        } catch (err: Exception) {
            Log.e(TAG, "Fallback MediaRecorder failed", err)
            usingFallback = false
            null
        }
    }

    fun pauseRecording() {
        isPaused.set(true)
        if (usingFallback && Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            try { fallbackRecorder?.pause() } catch (_: Exception) {}
        }
    }

    fun resumeRecording() {
        isPaused.set(false)
        if (usingFallback && Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            try { fallbackRecorder?.resume() } catch (_: Exception) {}
        }
    }

    fun stopRecording(): File? {
        isRecording.set(false)
        isPaused.set(false)

        if (usingFallback) {
            recordJob?.cancel()
            recordJob = null
            try { fallbackRecorder?.stop() } catch (_: Exception) {}
            try { fallbackRecorder?.release() } catch (_: Exception) {}
            fallbackRecorder = null
            usingFallback = false
        } else {
            // Wait briefly for the PCM loop to flush EOS into MediaMuxer cleanly
            val job = recordJob
            if (job != null && job.isActive) {
                try {
                    kotlinx.coroutines.runBlocking {
                        kotlinx.coroutines.withTimeoutOrNull(1200L) { job.join() }
                    }
                } catch (_: Exception) {}
            }
            recordJob = null
            releasePrimaryPipeline()
        }

        val out = currentOutputFile
        currentOutputFile = null
        return if (out != null && out.exists() && out.length() > 0L) out else null
    }

    private fun releasePrimaryPipeline() {
        try { audioRecord?.stop() } catch (_: Exception) {}
        try { audioRecord?.release() } catch (_: Exception) {}
        audioRecord = null

        try { noiseSuppressor?.release() } catch (_: Exception) {}
        noiseSuppressor = null
        try { echoCanceler?.release() } catch (_: Exception) {}
        echoCanceler = null
        try { automaticGainControl?.release() } catch (_: Exception) {}
        automaticGainControl = null

        try { mediaCodec?.stop() } catch (_: Exception) {}
        try { mediaCodec?.release() } catch (_: Exception) {}
        mediaCodec = null

        try { mediaMuxer?.release() } catch (_: Exception) {}
        mediaMuxer = null
    }

    fun destroy() {
        stopRecording()
        scope.cancel()
    }

    companion object {
        private const val TAG = "AudioRecorderHelper"
    }
}
