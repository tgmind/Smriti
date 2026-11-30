package com.smriti.app.recorder

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sqrt
import kotlin.math.tanh

/**
 * Pure Kotlin real-time PCM voice DSP engine for Studio/Classroom recording.
 * Pipeline: 85Hz/100Hz 1st-order High-Pass Filter -> Adaptive Smooth Noise Gate
 * (triggered cleanly without clipping syllables) -> Soft Tanh Peak Limiter.
 * Designed as an immutable-dependency pure helper so JVM unit tests verify math directly.
 */
class PcmDspProcessor(
    sampleRateHz: Int = 44_100,
    cutoffHz: Double = 85.0,
    private val noiseFloorThreshold: Double = 0.015,
    private val attenuationFactor: Double = 0.12,
    private val enableHighPass: Boolean = true,
    private val enableNoiseGate: Boolean = true
) {
    private val alpha: Double
    private var prevInput = 0.0
    private var prevOutput = 0.0
    private var gateEnvelope = 1.0
    private var holdCounter = 0
    private val holdSamples = (sampleRateHz * 0.14).toInt() // 140ms syllable tail hold

    init {
        val rc = 1.0 / (2.0 * PI * max(20.0, cutoffHz))
        val dt = 1.0 / max(8000, sampleRateHz)
        alpha = rc / (rc + dt)
    }

    /**
     * Processes a 16-bit signed mono PCM buffer in place and returns normalized amplitude (0..100).
     */
    fun processInPlace(samples: ShortArray, count: Int): Int {
        if (count <= 0) return 0
        var sumSq = 0.0

        // Compute block RMS to guide smooth noise gate without sample-by-sample chatter
        for (i in 0 until count) {
            val s = samples[i] / 32768.0
            sumSq += s * s
        }
        val blockRms = sqrt(sumSq / count)
        val speechActive = blockRms >= noiseFloorThreshold

        if (speechActive) {
            holdCounter = holdSamples
        } else if (holdCounter > 0) {
            holdCounter = max(0, holdCounter - count)
        }

        val targetGain = if (!enableNoiseGate || speechActive || holdCounter > 0) {
            1.0
        } else {
            attenuationFactor
        }
        val smoothing = if (targetGain > gateEnvelope) 0.25 else 0.08
        gateEnvelope += (targetGain - gateEnvelope) * smoothing

        var outSumSq = 0.0
        for (i in 0 until count) {
            var x = samples[i] / 32768.0

            if (enableHighPass) {
                val y = alpha * (prevOutput + x - prevInput)
                prevInput = x
                prevOutput = y
                x = y
            }

            x *= gateEnvelope

            // Gentle soft limiter around -1 dBTP (0.89 ceiling)
            if (abs(x) > 0.85) {
                x = 0.89 * tanh(x / 0.89)
            }

            val clamped = max(-1.0, min(1.0, x))
            outSumSq += clamped * clamped
            samples[i] = (clamped * 32767.0).toInt().coerceIn(-32768, 32767).toShort()
        }

        val postRms = sqrt(outSumSq / count)
        return (12.0 + postRms * 220.0).toInt().coerceIn(0, 100)
    }
}
