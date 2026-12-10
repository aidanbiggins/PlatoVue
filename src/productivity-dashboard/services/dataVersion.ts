/**
 * Version strings for the startup snapshot.
 *
 * A snapshot painted before the server has been checked is only safe to show
 * when it was produced by the same code, the same config and the same rows the
 * current session would produce. Three fingerprints answer that:
 *
 *   dataVersion    = `${syncMark}|${configFingerprint}|${buildId}`
 *   metricsVersion = `${dataVersion}|${filtersFingerprint}` (+ `|rq:<ids>` when review queues are marked)
 *
 * `dataVersion` identifies a set of enriched rows; `metricsVersion` identifies
 * the numbers computed from them. A new build or an edited config changes the
 * fingerprint, so a stale snapshot is discarded instead of painted.
 */

import type { DashboardConfig } from '../types/config';
import type { MetricFilters } from '../types/metrics';
import { reviewQueueIds } from './requisitionPurpose';
import { hasStepAnswers, interviewStepsFingerprint } from './interviewSteps';

// ===== BUILD ID =====

/**
 * Pull the content hash out of CRA's main bundle name.
 * Exported separately from `getBuildId` so it can be tested without a DOM.
 */
export function parseBuildId(scriptSrcs: readonly string[]): string {
  for (const src of scriptSrcs) {
    const match = /\/static\/js\/main\.([A-Za-z0-9]+)\.js/.exec(src || '');
    if (match) return match[1];
  }
  return 'dev';
}

let cachedBuildId: string | null = null;

/**
 * The content hash of the main bundle, or `'dev'` when there is none (dev
 * server, Jest, or a build whose script tag we cannot see). Memoised: the
 * scripts on the page do not change after boot.
 */
export function getBuildId(): string {
  if (cachedBuildId !== null) return cachedBuildId;
  let srcs: string[] = [];
  try {
    if (typeof document !== 'undefined' && document.scripts) {
      srcs = Array.from(document.scripts).map(s => s.src ?? '');
    }
  } catch {
    srcs = [];
  }
  cachedBuildId = parseBuildId(srcs);
  return cachedBuildId;
}

/** Test seam — clears the memoised build id. */
export function resetBuildIdCache(): void {
  cachedBuildId = null;
}

// ===== STABLE STRINGIFY =====

/**
 * JSON with object keys in sorted order, so two structurally equal configs
 * fingerprint the same regardless of the order their keys were written in.
 */
export function stableStringify(value: unknown): string {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).filter(k => obj[k] !== undefined).sort();
  return '{' + keys.map(k => JSON.stringify(k) + ':' + stableStringify(obj[k])).join(',') + '}';
}

// ===== CONFIG =====

/**
 * The parts of the config that change what enrichment and the metrics engine
 * produce. `version`, `lastUpdated` and `lastUpdatedBy` are deliberately out:
 * they are bookkeeping, and `DEFAULT_CONFIG.lastUpdated` is `new Date()` at
 * module load, which would make the fingerprint differ on every visit.
 */
export function configFingerprint(config: DashboardConfig | null | undefined): string {
  if (!config) return 'nocfg';
  return stableStringify({
    stageMapping: config.stageMapping,
    statusMapping: config.statusMapping,
    levelWeights: config.levelWeights,
    marketWeights: config.marketWeights,
    nicheWeights: config.nicheWeights,
    thresholds: config.thresholds,
    pipelineBenchmarks: config.pipelineBenchmarks,
    recruiterGoals: config.recruiterGoals,
    columnMapping: config.columnMapping,
    workloadOverrides: config.workloadOverrides,
    featureFlags: config.featureFlags,
    enrichment: config.enrichment,
    sourceMapping: config.sourceMapping,
    dataWindowDays: config.dataWindowDays ?? null,
    slaPolicies: config.slaPolicies ?? null,
    openReqThresholds: config.openReqThresholds ?? null,
    countScorecardOnlyInterviews: config.countScorecardOnlyInterviews ?? true,
    // Recorded sittings are placed on the day their card names in this zone.
    timezone: config.timezone ?? null,
    // The step mapping moves interview counts. Present only once an admin
    // answers, so a config with none keeps the key it had before.
    ...(hasStepAnswers(config.interviewSteps) ? { interviewSteps: interviewStepsFingerprint(config.interviewSteps) } : {}),
  });
}

// ===== FILTERS =====

/**
 * Dates are keyed to the UTC day, not the millisecond. The default filter
 * range is `subDays(new Date(), 90) … new Date()`, so a millisecond-exact key
 * could never repeat across visits and no saved metrics snapshot would ever
 * match. Every date the UI can produce is picked at day granularity, so the
 * coarser key never merges two selections a user could actually make.
 */
function dayKey(d: Date | null | undefined): string {
  if (!(d instanceof Date) || Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

/** The filter half of the metrics key: date window plus each selected id list. */
export function filtersFingerprint(filters: MetricFilters | null | undefined): string {
  if (!filters) return '';
  const parts: string[] = [
    dayKey(filters.dateRange?.startDate),
    dayKey(filters.dateRange?.endDate),
  ];
  if (filters.recruiterIds) parts.push('r:' + [...filters.recruiterIds].sort().join(','));
  if (filters.functions) parts.push('f:' + [...filters.functions].sort().join(','));
  if (filters.businessUnits) parts.push('b:' + [...filters.businessUnits].sort().join(','));
  if (filters.costCenters) parts.push('c:' + [...filters.costCenters].sort().join(','));
  if (filters.jobFamilies) parts.push('j:' + [...filters.jobFamilies].sort().join(','));
  if (filters.levels) parts.push('l:' + [...filters.levels].sort().join(','));
  if (filters.regions) parts.push('g:' + [...filters.regions].sort().join(','));
  if (filters.hiringManagerIds) parts.push('h:' + [...filters.hiringManagerIds].sort().join(','));
  if (filters.sources) parts.push('s:' + [...filters.sources].sort().join(','));
  return parts.join('|');
}

// ===== COMPOSITION =====

/** `${syncMark}|${configFingerprint}|${buildId}` */
export function makeDataVersion(
  syncMark: string,
  config: DashboardConfig | null | undefined,
  buildId: string = getBuildId()
): string {
  return `${syncMark}|${configFingerprint(config)}|${buildId}`;
}

/** The suffix a dataset snapshot must end with to be safe to paint. */
export function dataVersionSuffix(
  config: DashboardConfig | null | undefined,
  buildId: string = getBuildId()
): string {
  return `|${configFingerprint(config)}|${buildId}`;
}

/** True when the snapshot was produced by this build with this config. */
export function isDataVersionCompatible(
  dataVersion: string | null | undefined,
  config: DashboardConfig | null | undefined,
  buildId: string = getBuildId()
): boolean {
  if (!dataVersion) return false;
  return dataVersion.endsWith(dataVersionSuffix(config, buildId));
}

/**
 * The review queues the numbers leave out, as a metrics-key segment (empty
 * when none are marked). Marking a requisition changes no row, so it is not
 * in `dataVersion`; it changes every number, so it is in the metrics key: a
 * snapshot computed before a mark is never painted after it.
 */
export function reviewQueueFingerprint(config: Pick<DashboardConfig, 'requisitionPurposes'> | null | undefined): string {
  const ids = reviewQueueIds(config);
  return ids.length ? `|rq:${ids.join(',')}` : '';
}

/**
 * The rows a metrics run's interview classification covers, as a key: the
 * data (its version, else the import), the source filter that slices it, the
 * review queues left out and the config (the held rule, the stage mapping).
 * The date range and the dimension filters are not in it: they change no
 * sitting. The Hiring Managers tab reads the Worker's interview digest only
 * under the key of the rows it is showing.
 */
export function interviewRowsKey(
  store: { dataVersion?: string | null; lastImportAt?: Date | string | null; config?: DashboardConfig | null },
  sources: readonly string[] | null | undefined
): string {
  const importAt = store.lastImportAt instanceof Date ? store.lastImportAt.getTime() : String(store.lastImportAt ?? 0);
  const rows = store.dataVersion || `import:${importAt}`;
  return `${rows}|s:${sources ? [...sources].sort().join(',') : ''}|cfg:${configFingerprint(store.config)}${reviewQueueFingerprint(store.config)}`;
}

/** `${dataVersion}|${filtersFingerprint}`, then the review-queue segment when any are marked. */
export function makeMetricsVersion(
  dataVersion: string,
  filters: MetricFilters | null | undefined,
  config?: Pick<DashboardConfig, 'requisitionPurposes' | 'countScorecardOnlyInterviews' | 'timezone' | 'interviewSteps'> | null
): string {
  return `${dataVersion}|${filtersFingerprint(filters)}${reviewQueueFingerprint(config)}${sittingRuleFingerprint(config)}`;
}

/**
 * The held rule's own settings, as a version segment: a saved config
 * replaces `state.dataStore.config` without rebuilding the data version, so
 * a flip of the scorecard-only switch (or the zone its days are read in)
 * must re-version the metrics here or the worker skips the run as unchanged.
 */
function sittingRuleFingerprint(config?: Pick<DashboardConfig, 'countScorecardOnlyInterviews' | 'timezone' | 'interviewSteps'> | null): string {
  if (!config) return '';
  const off = config.countScorecardOnlyInterviews === false;
  const zone = config.timezone ?? '';
  const steps = interviewStepsFingerprint(config.interviewSteps);
  return (off || zone ? `|sitting:${off ? 'booked' : 'all'}:${zone}` : '') + (steps ? `|steps:${stepsHash(steps)}` : '');
}

/** A short, stable hash of the step mapping's fingerprint (FNV-1a, 32 bits). */
function stepsHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/** The sync mark a dataVersion was built from (its first segment). */
export function syncMarkOf(dataVersion: string | null | undefined): string | null {
  if (!dataVersion) return null;
  const i = dataVersion.indexOf('|');
  return i === -1 ? dataVersion : dataVersion.slice(0, i);
}
