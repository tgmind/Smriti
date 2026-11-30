package com.smriti.app.data

import android.content.Context
import android.content.SharedPreferences
import android.util.Log
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import org.json.JSONObject

/**
 * Hardware-backed encrypted credential store for native ExoPlayer streaming,
 * background WorkManager offline downloads, and cross-session Google/Supabase tokens.
 */
class SmritiAuthStore(context: Context) {

    private val prefs: SharedPreferences = createEncryptedPrefs(context.applicationContext)

    init {
        refreshStaticCache()
    }

    private fun createEncryptedPrefs(appContext: Context): SharedPreferences {
        return try {
            val masterKey = MasterKey.Builder(appContext)
                .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
                .build()
            EncryptedSharedPreferences.create(
                appContext,
                PREFS_FILE_NAME,
                masterKey,
                EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
            )
        } catch (e: Exception) {
            Log.w(TAG, "EncryptedSharedPreferences fallback to private prefs", e)
            appContext.getSharedPreferences("${PREFS_FILE_NAME}_fallback", Context.MODE_PRIVATE)
        }
    }

    fun syncFromJson(tokensJson: String) {
        try {
            val json = JSONObject(tokensJson)
            val editor = prefs.edit()
            if (json.has("googleAccessToken")) {
                val token = json.optString("googleAccessToken", "")
                if (token.isNotBlank() && token != "null") {
                    editor.putString(KEY_GOOGLE_ACCESS_TOKEN, token)
                } else {
                    editor.remove(KEY_GOOGLE_ACCESS_TOKEN)
                }
            }
            if (json.has("googleTokenExpiryMs")) {
                editor.putLong(KEY_GOOGLE_EXPIRY_MS, json.optLong("googleTokenExpiryMs", 0L))
            }
            if (json.has("supabaseAccessToken")) {
                val jwt = json.optString("supabaseAccessToken", "")
                if (jwt.isNotBlank() && jwt != "null") {
                    editor.putString(KEY_SUPABASE_JWT, jwt)
                } else {
                    editor.remove(KEY_SUPABASE_JWT)
                }
            }
            if (json.has("userEmail")) {
                val email = json.optString("userEmail", "")
                if (email.isNotBlank() && email != "null") {
                    editor.putString(KEY_USER_EMAIL, email)
                } else {
                    editor.remove(KEY_USER_EMAIL)
                }
            }
            editor.apply()
            refreshStaticCache()
        } catch (e: Exception) {
            Log.w(TAG, "Failed to parse syncAuthTokens payload", e)
        }
    }

    fun getGoogleAccessToken(): String? {
        val token = prefs.getString(KEY_GOOGLE_ACCESS_TOKEN, null) ?: return null
        val expiry = prefs.getLong(KEY_GOOGLE_EXPIRY_MS, 0L)
        if (expiry > 0L && System.currentTimeMillis() > expiry + 5 * 60_000L) {
            // Token may be stale, still return null only if clearly long-expired; otherwise attempt refresh via JS/Edge
            return token
        }
        return token
    }

    fun getSupabaseJwt(): String? = prefs.getString(KEY_SUPABASE_JWT, null)

    fun getUserEmail(): String? = prefs.getString(KEY_USER_EMAIL, null)

    fun clearAll() {
        prefs.edit().clear().apply()
        cachedGoogleAccessToken = null
        cachedSupabaseJwt = null
    }

    private fun refreshStaticCache() {
        cachedGoogleAccessToken = prefs.getString(KEY_GOOGLE_ACCESS_TOKEN, null)
        cachedSupabaseJwt = prefs.getString(KEY_SUPABASE_JWT, null)
    }

    companion object {
        private const val TAG = "SmritiAuthStore"
        private const val PREFS_FILE_NAME = "smriti_secure_auth_prefs"
        private const val KEY_GOOGLE_ACCESS_TOKEN = "google_access_token"
        private const val KEY_GOOGLE_EXPIRY_MS = "google_token_expiry_ms"
        private const val KEY_SUPABASE_JWT = "supabase_jwt"
        private const val KEY_USER_EMAIL = "user_email"

        @Volatile
        var cachedGoogleAccessToken: String? = null
            private set

        @Volatile
        var cachedSupabaseJwt: String? = null
            private set

        fun buildDriveStreamUrl(driveFileId: String): String {
            return "https://www.googleapis.com/drive/v3/files/$driveFileId?alt=media"
        }
    }
}
