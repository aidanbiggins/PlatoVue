/**
 * Startup snapshots — last visit's enriched rows and last visit's numbers.
 *
 * The raw-row cache (`dataCache.ts`) removes the network from a return visit;
 * these two stores remove the work. A visit that finds a snapshot from the
 * same build, the same config and the same filters paints real data and real
 * numbers, then checks the server in the background.
 *
 * Both live in the same IndexedDB database as the raw cache, keyed by orgId,
 * and both are written through `requestIdleCallback` so they never compete
 * with the first paint. A write that fails is logged once and changes nothing
 * else: the app falls back to today's behaviour.
 */

import type { Requisition, Candidate, Event, User } from '../types/entities';
import type {
  OverviewMetrics,
  HiringManagerFriction,
  QualityMetrics,
  WeeklyTrend,
} from '../types/metrics';
import type { CCWorkerData } from '../types';
import type { DataBoundaryMeta, ConfidenceSummary } from '../types/enrichmentTypes';
import type { CoverageMetrics, RepairSuggestion } from '../types/resilientImportTypes';
import type { DataSnapshot, SnapshotEvent } from '../types/snapshotTypes';
import { runDashboardTransaction, DATASET_SNAPSHOT_STORE, METRICS_SNAPSHOT_STORE } from './dataCache';
import { captureCacheGeneration } from './cacheGeneration';

// ===== SHAPES =====

export interface DatasetSnapshot {
  orgId: string;
  /** `${syncMark}|${configFingerprint}|${buildId}` — see services/dataVersion.ts */
  dataVersion: string;
  savedAt: number;
  requisitions: Requisition[];
  candidates: Candidate[];
  events: Event[];
  users: User[];
  isDemo: boolean;
  snapshots?: DataSnapshot[];
  snapshotEvents?: SnapshotEvent[];
  dataBoundary?: DataBoundaryMeta;
  confidenceSummary?: ConfidenceSummary;
  coverageMetrics?: CoverageMetrics;
  repairSuggestions?: RepairSuggestion[];
  counts: { requisitions: number; candidates: number; events: number; users: number };
}

export interface MetricsSnapshotResults {
  overview: OverviewMetrics | null;
  hmFriction: HiringManagerFriction[];
  qualityMetrics: QualityMetrics | null;
  weeklyTrends: WeeklyTrend[];
  /**
   * The clock the weekly trends were worked out with: the week drawer
   * re-derives a restored week at it, so its rows still sum to the point.
   */
  weeklyTrendsAsOf: Date | null;
  ccWorkerData: CCWorkerData | null;
}

/**
 * The meaning of the stored numbers. 3: the weekly screens, HM screens and
 * onsites are interviews held (null at a stage the data records none at),
 * beside the candidates entering each stage (screensEntered and so on), with
 * the clock they were worked out at. An older snapshot counted stage entries
 * under the held field names, or carries no entered counts, so it is never
 * painted under the new words — the numbers are worked out again.
 * 4: the Command Center payload carries the recruiter productivity report
 * (the Activity page). A snapshot painted before it has none, and the page
 * would wait for a field that never comes, so it is worked out again.
 * 5: stage conversion counts a pass by the reached rule (hire and offer dates,
 * current stage), has no rate where the data never records the next stage,
 * and the overview carries the team funnel. An older snapshot scored hires
 * recorded only as a date as losses and has no team funnel.
 * 6: a recruiter's screens are screens held (held screen loops, credited per
 * sitting, lengths estimated where never booked), the screen yield rows are
 * loops (at = the loop start, eventId = the loop key) the weekly bars read,
 * and the overview carries the team's screens held. An older snapshot would
 * paint SCREEN_COMPLETED counts under the "Screens held" labels.
 * 7: the Command Center payload carries the HM interviews held digest
 * (hmInterviews) the Hiring Managers tab reads. A snapshot painted before it
 * has none, and the tab would classify the whole store on the main thread on
 * every visit until the data changed, so it is worked out again.
 * 8: the workload analysis carries the reqs behind its no-recruiter count
 * (unassignedReqIds), which Capacity's number opens. A snapshot painted
 * before it has none, and the number would open nothing until the data
 * changed, so it is worked out again.
 * 9: the follow-ups carry every owed scorecard (owedRows), not only the
 * capped chase list, so the phone's People list can count a person's cards.
 * A snapshot painted before it has none, so it is worked out again.
 * 10: pace measures a wait from the start of the stay (the first entry of the
 * last run into the step), not its latest event, as the lines are measured.
 * A snapshot painted before it lists fewer people behind, so it is worked
 * out again.
 * 11: "Where time is going" counts a wait only when it started and ended in
 * the date range, a lead's first action skips their arrival in Lead or
 * Applied, and the rows carry the waits (and the overview the team's) behind
 * each median. A snapshot painted before it shows the old all-time medians
 * with nothing to open, so it is worked out again.
 */
export const METRICS_SNAPSHOT_SCHEMA = 11;

export interface MetricsSnapshot extends MetricsSnapshotResults {
  orgId: string;
  /** `${dataVersion}|${filtersFingerprint}` */
  metricsVersion: string;
  savedAt: number;
  schema?: number;
}

// ===== IDLE SCHEDULING =====

/**
 * Run `fn` when the browser is next idle, and no later than 2s from now.
 * Snapshot writes are structured clones of ~200k rows: they must never land
 * in the frame that paints.
 */
export function scheduleIdle(fn: () => void): () => void {
  const ric = (typeof window !== 'undefined' ? (window as any).requestIdleCallback : undefined);
  let cancelled = false;
  const run = () => { if (!cancelled) fn(); };
  if (typeof ric === 'function') {
    const handle = ric.call(window, run, { timeout: 2000 });
    return () => { cancelled = true; window.cancelIdleCallback?.(handle); };
  }
  const handle = setTimeout(run, 2000);
  return () => { cancelled = true; clearTimeout(handle); };
}

// ===== WRITE =====

let writeWarned = false;
const pendingSnapshots = new Map<string, { cancel: () => void }>();

function warnOnce(what: string, err: unknown): void {
  if (writeWarned) return;
  writeWarned = true;
  console.warn(`[Snapshot] ${what} failed — loading will fall back to the server:`, err);
}

function queueSnapshot(orgId: string, storeName: string, write: (isCurrent: () => boolean) => Promise<void>): void {
  const key = `${storeName}:${orgId}`;
  pendingSnapshots.get(key)?.cancel();
  const task = { cancel: () => {} };
  pendingSnapshots.set(key, task);
  const generationIsCurrent = captureCacheGeneration(orgId);
  const isCurrent = () => generationIsCurrent() && pendingSnapshots.get(key) === task;
  task.cancel = scheduleIdle(() => {
    void Promise.resolve().then(() => {
      if (isCurrent()) return write(isCurrent);
    }).catch(error => warnOnce('Snapshot write', error)).finally(() => {
      if (pendingSnapshots.get(key) === task) pendingSnapshots.delete(key);
    });
  });
}

async function put(storeName: string, record: { orgId: string }, isCurrent: () => boolean): Promise<void> {
  await runDashboardTransaction(storeName, 'readwrite', store => store.put(record), isCurrent);
}

async function read<T>(storeName: string, orgId: string): Promise<T | null> {
  return (await runDashboardTransaction(storeName, 'readonly', store => store.get(orgId))) ?? null;
}

export interface DatasetSnapshotInput {
  requisitions: Requisition[];
  candidates: Candidate[];
  events: Event[];
  users: User[];
  isDemo: boolean;
  snapshots?: DataSnapshot[];
  snapshotEvents?: SnapshotEvent[];
  dataBoundary?: DataBoundaryMeta;
  confidenceSummary?: ConfidenceSummary;
  coverageMetrics?: CoverageMetrics;
  repairSuggestions?: RepairSuggestion[];
}

/** Store the enriched rows exactly as they were dispatched. Fire and forget. */
export function saveDatasetSnapshot(
  orgId: string,
  dataVersion: string,
  data: DatasetSnapshotInput
): void {
  if (!orgId || !dataVersion) return;
  queueSnapshot(orgId, DATASET_SNAPSHOT_STORE, isCurrent => {
    const record: DatasetSnapshot = {
      orgId,
      dataVersion,
      savedAt: Date.now(),
      requisitions: data.requisitions,
      candidates: data.candidates,
      events: data.events,
      users: data.users,
      isDemo: data.isDemo,
      snapshots: data.snapshots,
      snapshotEvents: data.snapshotEvents,
      dataBoundary: data.dataBoundary,
      confidenceSummary: data.confidenceSummary,
      coverageMetrics: data.coverageMetrics,
      repairSuggestions: data.repairSuggestions,
      counts: {
        requisitions: data.requisitions.length,
        candidates: data.candidates.length,
        events: data.events.length,
        users: data.users.length,
      },
    };
    return put(DATASET_SNAPSHOT_STORE, record, isCurrent)
      .then(() => { if (isCurrent()) console.log(`[Snapshot] Saved dataset (${record.counts.requisitions} reqs, ${record.counts.candidates} cands, ${record.counts.events} events)`); });
  });
}

/** Store the numbers a completed metrics run produced. Fire and forget. */
export function saveMetricsSnapshot(
  orgId: string,
  metricsVersion: string,
  results: MetricsSnapshotResults
): void {
  if (!orgId || !metricsVersion) return;
  queueSnapshot(orgId, METRICS_SNAPSHOT_STORE, isCurrent => {
    const record: MetricsSnapshot = {
      orgId,
      metricsVersion,
      savedAt: Date.now(),
      schema: METRICS_SNAPSHOT_SCHEMA,
      overview: results.overview ?? null,
      hmFriction: results.hmFriction ?? [],
      qualityMetrics: results.qualityMetrics ?? null,
      weeklyTrends: results.weeklyTrends ?? [],
      weeklyTrendsAsOf: results.weeklyTrendsAsOf ?? null,
      ccWorkerData: results.ccWorkerData ?? null,
    };
    return put(METRICS_SNAPSHOT_STORE, record, isCurrent)
      .then(() => { if (isCurrent()) console.log('[Snapshot] Saved metrics'); });
  });
}

// ===== READ =====

function isArray(v: unknown): v is unknown[] {
  return Array.isArray(v);
}

/** Last visit's enriched rows, or null when there are none we can trust. */
export async function getDatasetSnapshot(orgId: string): Promise<DatasetSnapshot | null> {
  if (!orgId) return null;
  const isCurrent = captureCacheGeneration(orgId);
  try {
    const entry = await read<DatasetSnapshot>(DATASET_SNAPSHOT_STORE, orgId);
    if (!entry || !isCurrent()) return null;
    const ok =
      entry.orgId === orgId &&
      typeof entry.dataVersion === 'string' && entry.dataVersion.length > 0 &&
      typeof entry.savedAt === 'number' &&
      isArray(entry.requisitions) && isArray(entry.candidates) &&
      isArray(entry.events) && isArray(entry.users);
    if (!ok) {
      console.warn('[Snapshot] Dataset snapshot has an unexpected shape — ignoring it');
      return null;
    }
    return entry;
  } catch (err) {
    console.warn('[Snapshot] Dataset snapshot read failed:', err);
    return null;
  }
}

/** Last visit's numbers, or null when there are none we can trust. */
export async function getMetricsSnapshot(orgId: string): Promise<MetricsSnapshot | null> {
  if (!orgId) return null;
  const isCurrent = captureCacheGeneration(orgId);
  try {
    const entry = await read<MetricsSnapshot>(METRICS_SNAPSHOT_STORE, orgId);
    if (!entry || !isCurrent()) return null;
    const ok =
      entry.orgId === orgId &&
      typeof entry.metricsVersion === 'string' && entry.metricsVersion.length > 0 &&
      typeof entry.savedAt === 'number' &&
      isArray(entry.hmFriction) && isArray(entry.weeklyTrends);
    if (!ok) {
      console.warn('[Snapshot] Metrics snapshot has an unexpected shape — ignoring it');
      return null;
    }
    if (entry.schema !== METRICS_SNAPSHOT_SCHEMA) return null;
    if (entry.weeklyTrendsAsOf !== null && !(entry.weeklyTrendsAsOf instanceof Date)) return null;
    return entry;
  } catch (err) {
    console.warn('[Snapshot] Metrics snapshot read failed:', err);
    return null;
  }
}

/** Test seam — reset the once-per-session warning. */
export function resetSnapshotWarning(): void {
  writeWarned = false;
}
