package com.smriti.app.media

import android.app.ActivityManager
import android.content.Context
import android.os.StatFs
import android.util.Log
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.database.StandaloneDatabaseProvider
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.ResolvingDataSource
import androidx.media3.datasource.TransferListener
import androidx.media3.datasource.cache.CacheDataSource
import androidx.media3.datasource.cache.LeastRecentlyUsedCacheEvictor
import androidx.media3.datasource.cache.SimpleCache
import com.smriti.app.data.MobileDataStatsManager
import com.smriti.app.data.SmritiAuthStore
import java.io.File

/**
 * Singleton Media3 SimpleCache manager with LeastRecentlyUsedCacheEvictor.
 * Eliminates repeated mobile-data downloads on repeat listening while enforcing
 * configurable storage caps tailored for low-RAM and low-storage Android devices.
 */
@OptIn(UnstableApi::class)
object PlayerCacheManager {

    private const val TAG = "PlayerCacheManager"
    private const val PREFS_NAME = "smriti_cache_prefs"
    private const val KEY_CACHE_LIMIT_MB = "cache_limit_mb"
    private const val CACHE_DIR_NAME = "media3_audio_cache"

    @Volatile
    private var cache: SimpleCache? = null
    @Volatile
    private var evictor: LeastRecentlyUsedCacheEvictor? = null
    @Volatile
    private var databaseProvider: StandaloneDatabaseProvider? = null
    @Volatile
    private var configuredLimitMb: Int = -1

    fun recommendCacheLimitMb(context: Context): Int {
        val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
        val isLowRam = am?.isLowRamDevice == true
        val availableBytes = try {
            StatFs(context.filesDir.absolutePath).availableBytes
        } catch (_: Exception) {
            1_000_000_000L
        }
        val availableMb = availableBytes / (1024L * 1024L)
        return when {
            isLowRam || availableMb < 1024L -> 100
            availableMb < 4096L -> 250
            else -> 500
        }
    }

    fun getCacheLimitMb(context: Context): Int {
        if (configuredLimitMb > 0) return configuredLimitMb
        val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val saved = prefs.getInt(KEY_CACHE_LIMIT_MB, -1)
        val resolved = if (saved in 50..2048) saved else recommendCacheLimitMb(context)
        configuredLimitMb = resolved
        return resolved
    }

    @Synchronized
    fun setCacheLimitMb(context: Context, limitMb: Int) {
        val clamped = limitMb.coerceIn(50, 2048)
        configuredLimitMb = clamped
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putInt(KEY_CACHE_LIMIT_MB, clamped)
            .apply()

        // Rebuild SimpleCache cleanly only when currently uninitialized or limit shrunk strictly
        val activeCache = cache
        if (activeCache != null) {
            val targetBytes = clamped.toLong() * 1024L * 1024L
            if (activeCache.cacheSpace > targetBytes) {
                try {
                    val keys = activeCache.keys.toList()
                    for (key in keys) {
                        if (activeCache.cacheSpace <= targetBytes) break
                        activeCache.removeResource(key)
                    }
                } catch (e: Exception) {
                    Log.w(TAG, "Cache shrink pass warning", e)
                }
            }
        }
    }

    @Synchronized
    fun getOrCreateCache(context: Context): SimpleCache {
        cache?.let { return it }
        val appCtx = context.applicationContext
        val cacheDir = File(appCtx.cacheDir, CACHE_DIR_NAME).apply { mkdirs() }
        val limitBytes = getCacheLimitMb(appCtx).toLong() * 1024L * 1024L
        val lru = LeastRecentlyUsedCacheEvictor(limitBytes)
        val db = StandaloneDatabaseProvider(appCtx)
        return SimpleCache(cacheDir, lru, db).also {
            evictor = lru
            databaseProvider = db
            cache = it
        }
    }

    fun getCacheSizeBytes(context: Context): Long {
        return cache?.cacheSpace ?: folderSize(File(context.applicationContext.cacheDir, CACHE_DIR_NAME))
    }

    @Synchronized
    fun clearCache(context: Context) {
        val activeCache = cache
        if (activeCache != null) {
            try {
                for (key in activeCache.keys.toList()) {
                    activeCache.removeResource(key)
                }
            } catch (e: Exception) {
                Log.w(TAG, "Error clearing SimpleCache keys", e)
            }
        } else {
            File(context.applicationContext.cacheDir, CACHE_DIR_NAME).deleteRecursively()
        }
    }

    fun createDataSourceFactory(
        context: Context,
        onNetworkAudioCached: ((String) -> Unit)? = null
    ): DataSource.Factory {
        val appCtx = context.applicationContext
        val authStore = SmritiAuthStore(appCtx)
        val statsManager = MobileDataStatsManager(appCtx)

        val transferListener = object : TransferListener {
            override fun onTransferInitializing(source: DataSource, dataSpec: DataSpec, isNetwork: Boolean) {}
            override fun onTransferStart(source: DataSource, dataSpec: DataSpec, isNetwork: Boolean) {}
            override fun onBytesTransferred(
                source: DataSource,
                dataSpec: DataSpec,
                isNetwork: Boolean,
                bytesTransferred: Int
            ) {
                if (isNetwork && bytesTransferred > 0) {
                    statsManager.recordTransferBytes(
                        direction = "download",
                        networkType = null,
                        bytes = bytesTransferred.toLong(),
                        savedBytes = 0L
                    )
                }
            }
            override fun onTransferEnd(source: DataSource, dataSpec: DataSpec, isNetwork: Boolean) {
                if (isNetwork && onNetworkAudioCached != null) {
                    val key = dataSpec.key ?: dataSpec.uri.toString()
                    onNetworkAudioCached(key)
                }
            }
        }

        val httpDataSourceFactory = DefaultHttpDataSource.Factory()
            .setConnectTimeoutMs(15_000)
            .setReadTimeoutMs(30_000)
            .setAllowCrossProtocolRedirects(true)
            .setTransferListener(transferListener)

        val baseDataSourceFactory = DefaultDataSource.Factory(appCtx, httpDataSourceFactory)
        val resolvingDataSourceFactory = ResolvingDataSource.Factory(baseDataSourceFactory) { dataSpec ->
            val host = dataSpec.uri.host.orEmpty()
            if (host.contains("googleapis.com")) {
                val token = authStore.getGoogleAccessToken()
                if (!token.isNullOrBlank()) {
                    val updatedHeaders = HashMap(dataSpec.httpRequestHeaders)
                    updatedHeaders["Authorization"] = "Bearer $token"
                    dataSpec.withAdditionalHeaders(updatedHeaders)
                } else {
                    dataSpec
                }
            } else {
                dataSpec
            }
        }

        val simpleCache = getOrCreateCache(appCtx)
        return CacheDataSource.Factory()
            .setCache(simpleCache)
            .setUpstreamDataSourceFactory(resolvingDataSourceFactory)
            .setFlags(CacheDataSource.FLAG_IGNORE_CACHE_ON_ERROR)
            .setEventListener(object : CacheDataSource.EventListener {
                override fun onCachedBytesRead(cacheSizeBytes: Long, cachedBytesRead: Long) {
                    if (cachedBytesRead > 0L) {
                        statsManager.recordCacheHitSaved(cachedBytesRead)
                    }
                }

                override fun onCacheIgnored(reason: Int) {}
            })
    }

    private fun folderSize(dir: File): Long {
        if (!dir.exists()) return 0L
        var sum = 0L
        dir.walkTopDown().forEach { f -> if (f.isFile) sum += f.length() }
        return sum
    }
}
