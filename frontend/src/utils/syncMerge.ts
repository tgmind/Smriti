import { AudioItem, DailyStudyStats, RevisionItem, Subject } from '../types';
import { playCountService } from '../services/playCountService';

/**
 * Normalizes a subject name for case-insensitive canonical lookup across devices/sessions.
 */
export function normalizeSubjectKey(name?: string | null): string {
  return (name || 'General').trim().toLowerCase();
}

/**
 * Builds canonical keys (`id` and `google_drive_file_id`) so items match cleanly across sessions
 * even when Device A stores `aud-...`, Device B stores `drive-...`, and Supabase stores a `uuid`.
 */
function findMatchingEntry(
  incoming: AudioItem,
  byId: Map<string, number>,
  byDriveId: Map<string, number>
): number | undefined {
  if (incoming.id && byId.has(incoming.id)) {
    return byId.get(incoming.id);
  }
  const driveId = incoming.google_drive_file_id?.trim();
  if (driveId && byDriveId.has(driveId)) {
    return byDriveId.get(driveId);
  }
  return undefined;
}

function mergeBookmarks(
  a?: AudioItem['bookmarks'],
  b?: AudioItem['bookmarks'],
  preferSecondary = false
): AudioItem['bookmarks'] {
  const first = preferSecondary ? b || [] : a || [];
  const second = preferSecondary ? a || [] : b || [];
  if (first.length === 0 && second.length === 0) return undefined;

  const map = new Map<string, NonNullable<AudioItem['bookmarks']>[number]>();
  for (const bm of [...second, ...first]) {
    if (!bm) continue;
    const key = bm.id || `${Math.round(bm.timestampSeconds)}:${bm.label}`;
    map.set(key, bm);
  }
  return Array.from(map.values()).sort((x, y) => x.timestampSeconds - y.timestampSeconds);
}

/**
 * Merges incoming remote AudioItems (from Supabase or Google Drive) into a base list:
 * - Matches by both `id` AND `google_drive_file_id` (eliminates cross-session ID split-brain).
 * - Monotonically preserves highest verified `play_count` and latest `last_listened_at`.
 * - Respects tombstones (`deleted_at` or external `isTombstoned` predicate).
 * - Preserves local `file_url`, `is_downloaded_offline`, and `waveform_peaks` when missing from light Supabase rows.
 */
export function mergeAudioItemLists(
  baseList: AudioItem[],
  incomingList: Array<AudioItem & { deleted_at?: string | null; updated_at?: string | null }>,
  options?: {
    isTombstoned?: (item: AudioItem) => boolean;
    preferIncomingMetadata?: boolean;
  }
): AudioItem[] {
  const result: Array<AudioItem & { updated_at?: string | null }> = [];
  const byId = new Map<string, number>();
  const byDriveId = new Map<string, number>();

  const tombstonedIds = new Set<string>();
  const tombstonedDriveIds = new Set<string>();

  for (const inc of incomingList) {
    if ((inc as any).deleted_at) {
      if (inc.id) tombstonedIds.add(inc.id);
      if (inc.google_drive_file_id) tombstonedDriveIds.add(inc.google_drive_file_id.trim());
    }
  }

  const registerItem = (item: AudioItem & { updated_at?: string | null }) => {
    if (!item) return;
    if (options?.isTombstoned?.(item)) return;
    if (item.id && tombstonedIds.has(item.id)) return;
    const driveId = item.google_drive_file_id?.trim();
    if (driveId && tombstonedDriveIds.has(driveId)) return;

    const mergedBase = playCountService.mergeAudioItem(item);
    const idx = result.length;
    result.push({ ...item, play_count: mergedBase.play_count });
    if (item.id) byId.set(item.id, idx);
    if (driveId) byDriveId.set(driveId, idx);
  };

  for (const base of baseList) {
    registerItem(base);
  }

  for (const rawInc of incomingList) {
    if ((rawInc as any).deleted_at) continue;
    if (options?.isTombstoned?.(rawInc)) continue;

    const matchIdx = findMatchingEntry(rawInc, byId, byDriveId);
    if (matchIdx === undefined) {
      registerItem(rawInc);
      continue;
    }

    const existing = result[matchIdx];
    const incomingTime = rawInc.updated_at ? Date.parse(rawInc.updated_at) : 0;
    const existingTime = existing.updated_at ? Date.parse(existing.updated_at) : 0;
    const incomingIsNewer =
      options?.preferIncomingMetadata === true
        ? incomingTime >= existingTime
        : incomingTime > existingTime;

    const maxPlayCount = Math.max(
      Number(existing.play_count || 0),
      Number(rawInc.play_count || 0),
      playCountService.getPlayCount(existing.id, existing.google_drive_file_id),
      playCountService.getPlayCount(rawInc.id, rawInc.google_drive_file_id)
    );

    const latestListenedAt =
      (existing.last_listened_at || '') >= (rawInc.last_listened_at || '')
        ? existing.last_listened_at
        : rawInc.last_listened_at;

    const mergedBookmarks = mergeBookmarks(existing.bookmarks, rawInc.bookmarks, incomingIsNewer);

    const merged: AudioItem & { updated_at?: string | null } = {
      ...existing,
      // Prefer richer fields without overwriting local offline flags/waveforms when light Supabase row lacks them
      title: incomingIsNewer && rawInc.title ? rawInc.title : existing.title || rawInc.title,
      subject_id: incomingIsNewer && rawInc.subject_id ? rawInc.subject_id : existing.subject_id || rawInc.subject_id,
      subject_name:
        incomingIsNewer && rawInc.subject_name
          ? rawInc.subject_name
          : existing.subject_name || rawInc.subject_name || 'General',
      duration_seconds:
        existing.duration_seconds > 0 ? existing.duration_seconds : Number(rawInc.duration_seconds || 0),
      file_size_bytes:
        existing.file_size_bytes > 0 ? existing.file_size_bytes : Number(rawInc.file_size_bytes || 0),
      google_drive_file_id: existing.google_drive_file_id || rawInc.google_drive_file_id,
      file_url: existing.file_url || rawInc.file_url,
      waveform_peaks:
        existing.waveform_peaks && existing.waveform_peaks.length > 0
          ? existing.waveform_peaks
          : rawInc.waveform_peaks || [],
      key_terms:
        existing.key_terms && existing.key_terms.length > 0
          ? existing.key_terms
          : rawInc.key_terms || [],
      is_favorite: incomingIsNewer ? Boolean(rawInc.is_favorite) : Boolean(existing.is_favorite || rawInc.is_favorite),
      is_downloaded_offline: Boolean(existing.is_downloaded_offline),
      bookmarks: mergedBookmarks,
      play_count: maxPlayCount,
      last_listened_at: latestListenedAt,
      updated_at:
        incomingTime >= existingTime
          ? rawInc.updated_at || existing.updated_at
          : existing.updated_at,
    };

    result[matchIdx] = merged;
    const driveId = merged.google_drive_file_id?.trim();
    if (rawInc.id) byId.set(rawInc.id, matchIdx);
    if (driveId) byDriveId.set(driveId, matchIdx);
  }

  return result;
}

/**
 * Merges subject folders case-insensitively across Drive and Supabase, honoring soft-delete tombstones.
 */
export function mergeSubjectsList(
  baseList: Subject[],
  incomingList: Array<Subject & { deleted_at?: string | null }>
): Subject[] {
  const deletedNames = new Set<string>();
  for (const inc of incomingList) {
    if ((inc as any).deleted_at && inc.name) {
      deletedNames.add(normalizeSubjectKey(inc.name));
    }
  }

  const byName = new Map<string, Subject>();
  for (const sub of baseList) {
    if (!sub?.name) continue;
    const norm = normalizeSubjectKey(sub.name);
    if (deletedNames.has(norm)) continue;
    byName.set(norm, sub);
  }

  for (const inc of incomingList) {
    if (!inc?.name || (inc as any).deleted_at) continue;
    const norm = normalizeSubjectKey(inc.name);
    const existing = byName.get(norm);
    byName.set(
      norm,
      existing
        ? {
            ...existing,
            google_drive_folder_id: existing.google_drive_folder_id || inc.google_drive_folder_id,
          }
        : inc
    );
  }

  return Array.from(byName.values());
}

/**
 * Merges daily study stats monotonically by `study_date`.
 */
export function mergeDailyStats(
  localStats: DailyStudyStats[],
  remoteStats: DailyStudyStats[]
): DailyStudyStats[] {
  const byDate = new Map<string, DailyStudyStats>(localStats.map((d) => [d.study_date, d]));
  for (const remote of remoteStats) {
    if (!remote?.study_date) continue;
    const existing = byDate.get(remote.study_date);
    byDate.set(remote.study_date, {
      study_date: remote.study_date,
      total_listening_seconds: Math.max(
        existing?.total_listening_seconds || 0,
        Number(remote.total_listening_seconds || 0)
      ),
      completed_plays: Math.max(existing?.completed_plays || 0, Number(remote.completed_plays || 0)),
      assessments_taken: Math.max(
        existing?.assessments_taken || 0,
        Number(remote.assessments_taken || 0)
      ),
      successful_recalls: Math.max(
        existing?.successful_recalls || 0,
        Number(remote.successful_recalls || 0)
      ),
    });
  }
  return Array.from(byDate.values()).sort((a, b) => b.study_date.localeCompare(a.study_date));
}

/**
 * Merges spaced-repetition revision items keeping whichever review is more recent / further progressed.
 */
export function mergeRevisionItems(
  localItems: RevisionItem[],
  remoteItems: RevisionItem[]
): RevisionItem[] {
  const byId = new Map<string, RevisionItem>(localItems.map((r) => [r.id, r]));
  for (const remote of remoteItems) {
    if (!remote?.id) continue;
    const existing = byId.get(remote.id);
    if (!existing || (remote.last_reviewed_at || '') >= (existing.last_reviewed_at || '')) {
      byId.set(remote.id, { ...existing, ...remote });
    }
  }
  return Array.from(byId.values());
}
