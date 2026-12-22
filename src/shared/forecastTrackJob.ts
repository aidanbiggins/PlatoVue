/**
 * The Open Req fill odds' track record as the page reads it (migration 137):
 * the replay (openReqOddsTrackRecord) reduced to counts by the colour shown,
 * and each past role behind them by requisition id. No candidate or person id,
 * no name and no title leaves here.
 *
 * Built by api/forecast-track-build.mjs: a replayed day costs about half a
 * second on a large organization, too slow for a page load.
 */

import { format } from 'date-fns';
import type { DashboardConfig } from '../productivity-dashboard/types/config';
import { PROJECTION_COHORT_MINIMUM } from '../productivity-dashboard/services/openReqProjection';
import { openReqOddsTrackRecord, type OddsBoxRecord } from '../productivity-dashboard/services/openReqOddsTrackRecord';
import type { Rows } from '../productivity-dashboard/services/asOfRows';
import { ODDS_TRACK_VERSION, type StoredOddsBox, type StoredOddsTrackRecord } from '../productivity-dashboard/types/oddsTrackRecord';

const dayKey = (date: Date) => format(date, 'yyyy-MM-dd');

/** Every four weeks over the last year. */
export const TRACK_EVERY_WEEKS = 4;
export const TRACK_MAX_DAYS = 12;

function stored(box: OddsBoxRecord): StoredOddsBox {
  return {
    unresolved: box.unresolved,
    past: box.pairs.map(pair => ({
      req_id: pair.reqId,
      stage: pair.box === 'role' ? null : pair.box,
      day: dayKey(pair.asOf),
      odds: Math.round(pair.odds * 1000) / 1000,
      tone: pair.tone as StoredOddsBox['past'][number]['tone'],
      filled: pair.outcome === 1,
    })),
  };
}

export function buildStoredOddsTrackRecord(rows: Rows, config: DashboardConfig, now: Date, budgetMs: number): StoredOddsTrackRecord {
  const record = openReqOddsTrackRecord(rows, config, now, { everyWeeks: TRACK_EVERY_WEEKS, maxDays: TRACK_MAX_DAYS, budgetMs });
  return {
    version: ODDS_TRACK_VERSION,
    as_of: dayKey(now),
    days: record.days.asOf.map(dayKey),
    skipped_days: record.days.skipped,
    minimum: PROJECTION_COHORT_MINIMUM,
    role: stored(record.role),
    stage: stored(record.stage),
  };
}
