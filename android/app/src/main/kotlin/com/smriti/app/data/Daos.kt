package com.smriti.app.data

import androidx.room.*
import kotlinx.coroutines.flow.Flow

@Dao
interface AudioDao {
    @Query("SELECT * FROM cached_audio_items ORDER BY lastListenedAt DESC")
    fun getAllCachedAudio(): Flow<List<CachedAudioEntity>>

    @Query("SELECT * FROM cached_audio_items ORDER BY lastListenedAt DESC")
    suspend fun getAllCachedAudioSnapshot(): List<CachedAudioEntity>

    @Query("SELECT * FROM cached_audio_items WHERE id = :audioId LIMIT 1")
    suspend fun getAudioById(audioId: String): CachedAudioEntity?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertOrUpdateAudio(audio: CachedAudioEntity)

    @Query("DELETE FROM cached_audio_items WHERE id = :audioId")
    suspend fun deleteAudio(audioId: String)

    @Query("DELETE FROM cached_audio_items")
    suspend fun clearAllAudio()

    @Query("SELECT SUM(fileSizeBytes) FROM cached_audio_items")
    suspend fun getTotalStorageBytes(): Long?

    @Query("UPDATE cached_audio_items SET playCount = playCount + :increment, lastPlayedAt = :playedAt WHERE id = :audioId")
    suspend fun incrementPlayCount(audioId: String, increment: Int = 1, playedAt: Long = System.currentTimeMillis())
}

@Dao
interface PlaybackEventDao {
    @Query("SELECT * FROM pending_playback_events ORDER BY clientRecordedAt ASC")
    suspend fun getPendingEvents(): List<PendingPlaybackEventEntity>

    @Query("SELECT * FROM pending_playback_events WHERE verifiedFullPlay = 1 ORDER BY clientRecordedAt ASC")
    suspend fun getPendingVerifiedFullPlays(): List<PendingPlaybackEventEntity>

    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun insertEvent(event: PendingPlaybackEventEntity)

    @Query("DELETE FROM pending_playback_events WHERE id IN (:eventIds)")
    suspend fun deleteSyncedEvents(eventIds: List<String>)

    @Query("DELETE FROM pending_playback_events")
    suspend fun clearAllEvents()

    @Query("SELECT COUNT(*) FROM pending_playback_events")
    suspend fun getPendingEventsCount(): Int
}

@Dao
interface RevisionDao {
    @Query("SELECT * FROM offline_revisions WHERE nextReviewDue <= :todayDate ORDER BY nextReviewDue ASC")
    fun getDueRevisions(todayDate: String): Flow<List<OfflineRevisionEntity>>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertOrUpdateRevision(revision: OfflineRevisionEntity)

    @Query("DELETE FROM offline_revisions")
    suspend fun clearAllRevisions()

    @Query("SELECT COUNT(*) FROM offline_revisions")
    suspend fun getTotalCount(): Int
}
