/** The Open Req fill odds' track record as stored (forecast_track_records.payload, migration 137). */

export const ODDS_TRACK_VERSION = 1;

export type OddsTone = 'success' | 'warning' | 'danger';

export interface PastOdds {
  req_id: string;
  /** The stage whose people the odds were about; null for the whole role. */
  stage: string | null;
  /** The day the odds stand for (yyyy-MM-dd): the first one replayed for this role (or role and stage). */
  day: string;
  odds: number;
  /** The colour the app would have shown that day. */
  tone: OddsTone;
  /** Accepted offers from the people there that day filled the openings. */
  filled: boolean;
}

export interface StoredOddsBox {
  past: PastOdds[];
  /** Past roles (or role and stage) whose outcome is not known yet: left out, counted. */
  unresolved: number;
}

export interface StoredOddsTrackRecord {
  version: number;
  as_of: string;
  days: string[];
  skipped_days: number;
  /** Fewer past roles than this and the odds are "not checked yet". */
  minimum: number;
  role: StoredOddsBox;
  stage: StoredOddsBox;
}
