package com.smriti.app.data

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.TrafficStats
import android.os.Process
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/**
 * Tracks mobile cellular vs Wi-Fi byte spend and local-cache byte savings for the SMRITI Home Meter.
 * Combines OS UID TrafficStats deltas (split by active ConnectivityManager transport) with explicit
 * Media3 CacheDataSource / WorkManager transfer accounting — requiring zero extra runtime permissions.
 */
class MobileDataStatsManager(context: Context) {

    private val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    private val connectivityManager =
        context.applicationContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager

    @Synchronized
    fun sampleUidDeltaNow() {
        val uid = Process.myUid()
        val rxNow = TrafficStats.getUidRxBytes(uid)
        val txNow = TrafficStats.getUidTxBytes(uid)
        if (rxNow == TrafficStats.UNSUPPORTED.toLong() || txNow == TrafficStats.UNSUPPORTED.toLong()) {
            return
        }

        val lastRx = prefs.getLong(KEY_LAST_UID_RX, -1L)
        val lastTx = prefs.getLong(KEY_LAST_UID_TX, -1L)

        val editor = prefs.edit()
        ensureCycleTimestampLocked(editor)

        if (lastRx in 0..rxNow && lastTx in 0..txNow) {
            val deltaRx = rxNow - lastRx
            val deltaTx = txNow - lastTx
            if (deltaRx > 0 || deltaTx > 0) {
                when (currentTransport()) {
                    "cellular" -> {
                        editor.putLong(KEY_CELLULAR_RX, prefs.getLong(KEY_CELLULAR_RX, 0L) + deltaRx)
                        editor.putLong(KEY_CELLULAR_TX, prefs.getLong(KEY_CELLULAR_TX, 0L) + deltaTx)
                    }
                    "wifi" -> {
                        editor.putLong(KEY_WIFI_RX, prefs.getLong(KEY_WIFI_RX, 0L) + deltaRx)
                        editor.putLong(KEY_WIFI_TX, prefs.getLong(KEY_WIFI_TX, 0L) + deltaTx)
                    }
                }
            }
        }

        editor.putLong(KEY_LAST_UID_RX, rxNow)
        editor.putLong(KEY_LAST_UID_TX, txNow)
        editor.apply()
    }

    @Synchronized
    fun recordTransferBytes(
        direction: String,
        networkType: String? = null,
        bytes: Long,
        savedBytes: Long = 0L
    ) {
        val editor = prefs.edit()
        ensureCycleTimestampLocked(editor)

        if (bytes > 0L) {
            val transport = if (!networkType.isNullOrBlank() && networkType != "unknown") {
                networkType
            } else {
                currentTransport()
            }
            val isDownload = direction != "upload"
            when (transport) {
                "cellular" -> {
                    val key = if (isDownload) KEY_CELLULAR_RX else KEY_CELLULAR_TX
                    editor.putLong(key, prefs.getLong(key, 0L) + bytes)
                }
                "wifi" -> {
                    val key = if (isDownload) KEY_WIFI_RX else KEY_WIFI_TX
                    editor.putLong(key, prefs.getLong(key, 0L) + bytes)
                }
            }
        }

        if (savedBytes > 0L) {
            editor.putLong(KEY_CACHE_SAVED, prefs.getLong(KEY_CACHE_SAVED, 0L) + savedBytes)
        }
        editor.apply()
    }

    @Synchronized
    fun recordCacheHitSaved(bytes: Long) {
        if (bytes <= 0L) return
        val editor = prefs.edit()
        ensureCycleTimestampLocked(editor)
        editor.putLong(KEY_CACHE_SAVED, prefs.getLong(KEY_CACHE_SAVED, 0L) + bytes)
        editor.apply()
    }

    @Synchronized
    fun resetCycle() {
        val uid = Process.myUid()
        val rxNow = TrafficStats.getUidRxBytes(uid)
        val txNow = TrafficStats.getUidTxBytes(uid)
        prefs.edit()
            .putLong(KEY_CELLULAR_RX, 0L)
            .putLong(KEY_CELLULAR_TX, 0L)
            .putLong(KEY_WIFI_RX, 0L)
            .putLong(KEY_WIFI_TX, 0L)
            .putLong(KEY_CACHE_SAVED, 0L)
            .putString(KEY_CYCLE_STARTED, isoNow())
            .apply {
                if (rxNow >= 0L) putLong(KEY_LAST_UID_RX, rxNow)
                if (txNow >= 0L) putLong(KEY_LAST_UID_TX, txNow)
            }
            .apply()
    }

    @Synchronized
    fun getUsageJson(): String {
        sampleUidDeltaNow()
        val transport = currentTransport()
        val metered = connectivityManager?.isActiveNetworkMetered == true || transport == "cellular"
        val cycleStarted = prefs.getString(KEY_CYCLE_STARTED, null) ?: isoNow().also {
            prefs.edit().putString(KEY_CYCLE_STARTED, it).apply()
        }

        return JSONObject().apply {
            put("cellularRxBytes", prefs.getLong(KEY_CELLULAR_RX, 0L))
            put("cellularTxBytes", prefs.getLong(KEY_CELLULAR_TX, 0L))
            put("wifiRxBytes", prefs.getLong(KEY_WIFI_RX, 0L))
            put("wifiTxBytes", prefs.getLong(KEY_WIFI_TX, 0L))
            put("cacheSavedBytes", prefs.getLong(KEY_CACHE_SAVED, 0L))
            put("cycleStartedAt", cycleStarted)
            put("isMetered", metered)
            put("networkType", transport)
            put("nativeSupported", true)
        }.toString()
    }

    fun currentTransport(): String {
        val cm = connectivityManager ?: return "unknown"
        val activeNetwork = cm.activeNetwork ?: return "offline"
        val caps = cm.getNetworkCapabilities(activeNetwork) ?: return "offline"
        return when {
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "wifi"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "cellular"
            else -> "unknown"
        }
    }

    private fun ensureCycleTimestampLocked(editor: android.content.SharedPreferences.Editor) {
        if (!prefs.contains(KEY_CYCLE_STARTED)) {
            editor.putString(KEY_CYCLE_STARTED, isoNow())
        }
    }

    private fun isoNow(): String {
        val fmt = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US)
        fmt.timeZone = TimeZone.getTimeZone("UTC")
        return fmt.format(Date())
    }

    companion object {
        private const val PREFS_NAME = "smriti_mobile_data_stats"
        private const val KEY_CELLULAR_RX = "cellular_rx_bytes"
        private const val KEY_CELLULAR_TX = "cellular_tx_bytes"
        private const val KEY_WIFI_RX = "wifi_rx_bytes"
        private const val KEY_WIFI_TX = "wifi_tx_bytes"
        private const val KEY_CACHE_SAVED = "cache_saved_bytes"
        private const val KEY_CYCLE_STARTED = "cycle_started_at"
        private const val KEY_LAST_UID_RX = "last_uid_rx"
        private const val KEY_LAST_UID_TX = "last_uid_tx"
    }
}
