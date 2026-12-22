/**
 * Reads how past Open Req fill odds turned out (forecast_track_records,
 * migration 137), built weekly on the server. Row-level security limits it to
 * the organization's members. Read once per organization per visit.
 */

import { supabase } from '../../lib/supabase';
import { ODDS_TRACK_VERSION, type OddsTone, type PastOdds, type StoredOddsBox, type StoredOddsTrackRecord } from '../types/oddsTrackRecord';

const cache = new Map<string, Promise<StoredOddsTrackRecord | null>>();

export function resetOddsTrackRecordCache() { cache.clear(); }

const isBox = (value: unknown): value is StoredOddsBox => !!value && typeof value === 'object' && Array.isArray((value as StoredOddsBox).past);

/** Null when there is none yet, or it was written in a shape this build does not read. */
export function readStoredOddsTrackRecord(payload: unknown): StoredOddsTrackRecord | null {
  const record = payload as StoredOddsTrackRecord | null;
  if (!record || typeof record !== 'object' || record.version !== ODDS_TRACK_VERSION || !isBox(record.role) || !isBox(record.stage) || typeof record.minimum !== 'number') return null;
  return record;
}

/** Rejects when it cannot be read, and the next call tries again. */
export function loadOddsTrackRecord(orgId: string): Promise<StoredOddsTrackRecord | null> {
  const known = cache.get(orgId);
  if (known) return known;
  const client = supabase;
  const load = (async () => {
    if (!client) return null;
    const { data, error } = await client.from('forecast_track_records').select('payload').eq('organization_id', orgId).maybeSingle();
    if (error) throw new Error(error.message);
    return readStoredOddsTrackRecord(data?.payload);
  })();
  cache.set(orgId, load);
  load.catch(() => cache.delete(orgId));
  return load;
}

export interface OddsToneRecord {
  tone: OddsTone;
  /** Newest first. */
  past: PastOdds[];
  filled: number;
  /** The average chance given; null with no past roles. */
  said: number | null;
  /** The share that filled; null with no past roles. */
  happened: number | null;
}

export function oddsToneRecords(box: StoredOddsBox): OddsToneRecord[] {
  return (['success', 'warning', 'danger'] as const).map(tone => {
    const past = box.past.filter(item => item.tone === tone).sort((a, b) => b.day.localeCompare(a.day) || b.odds - a.odds);
    const filled = past.filter(item => item.filled).length;
    return { tone, past, filled, said: past.length ? past.reduce((sum, item) => sum + item.odds, 0) / past.length : null, happened: past.length ? filled / past.length : null };
  });
}
