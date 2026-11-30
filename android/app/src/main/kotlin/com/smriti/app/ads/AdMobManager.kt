package com.smriti.app.ads

import android.content.Context
import com.smriti.app.BuildConfig
import org.json.JSONObject

/**
 * Native AdMob pre-arrangement layer.
 * Keeps banner/rewarded ad lifecycle cleanly structured behind SmritiBridge
 * without bundling unconfigured Play Services Ads crashes while AdMob IDs
 * are still pending.
 */
class AdMobManager(@Suppress("UNUSED_PARAMETER") private val context: Context) {

    private val activePlacements = mutableSetOf<String>()

    fun isConfigured(): Boolean {
        return BuildConfig.ADMOB_APP_ID.isNotBlank()
    }

    fun showBannerAd(placement: String, @Suppress("UNUSED_PARAMETER") rectJson: String): Boolean {
        if (!isConfigured()) {
            return false
        }
        activePlacements.add(placement)
        // Future Play Services AdView attachment hook using BuildConfig.ADMOB_BANNER_UNIT_ID / ADMOB_PLAYER_UNIT_ID
        return true
    }

    fun hideBannerAd(placement: String): Boolean {
        activePlacements.remove(placement)
        return true
    }

    fun showRewardedAd(
        requestId: String,
        onResult: (JSONObject) -> Unit
    ) {
        if (!isConfigured()) {
            val result = JSONObject().apply {
                put("requestId", requestId)
                put("granted", false)
                put("reason", "ADMOB_NOT_CONFIGURED")
            }
            onResult(result)
            return
        }
        // Future Play Services RewardedAd load + show hook using BuildConfig.ADMOB_REWARDED_UNIT_ID
        val result = JSONObject().apply {
            put("requestId", requestId)
            put("granted", false)
            put("reason", "NATIVE_AD_VIEW_PENDING")
        }
        onResult(result)
    }

    fun getActivePlacements(): Set<String> = activePlacements.toSet()
}
