/**
 * Stage 6: Confidence Scorer
 *
 * For every KPI/chart, computes confidence from DataBoundaryMeta:
 * - Low: field completeness < 50%, OR likelyTruncated + metric depends on completeness
 * - Medium: field completeness 50-80%
 * - High: otherwise
 */
import type { DataBoundaryMeta, ConfidenceSummary, MetricConfidence, ConfidenceLevel } from '../../types/enrichmentTypes';

// ===== METRIC → FIELD DEPENDENCIES =====

/**
 * How to score each field a metric depends on.
 *
 * - 'coverage': min(field completeness %) vs 50/80% thresholds. Correct
 *   for fields that should be populated on every record of their entity
 *   (opened_at on every req, current_stage on every candidate,
 *   event_at on every event).
 *
 * - 'absolute': min(non-null COUNT) vs 3/10 thresholds. Correct for
 *   terminal/outcome fields (hired_at, offer_extended_at) where normal
 *   funnel attrition makes per-all-records coverage meaningless —
 *   "10% of candidates have hired_at" means 90% aren't hired, not that
 *   the data is missing. Low absolute count still flags — small samples
 *   can't support confident metrics.
 *
 * Per-field rather than per-metric because many metrics mix both kinds
 * of fields. `ttf` needs `requisitions.opened_at` (coverage — every req
 * should have one) AND `candidates.hired_at` (absolute — hire count is
 * a sample-size question, not a completeness question).
 */
type ScoringMode = 'coverage' | 'absolute';

const ABSOLUTE_COUNT_HIGH = 10;
const ABSOLUTE_COUNT_MEDIUM = 3;

/**
 * A required field, optionally with a mode override and custom thresholds.
 * A bare string defaults to 'coverage' mode.
 *
 * `absoluteThresholds` lets per-field scoring reflect the right scale.
 * Default absolute thresholds (3/10) fit "captured offers" or "captured
 * hires" where a small sample is meaningful. Event logs need much larger
 * thresholds — dozens of events is still too sparse to infer funnel
 * velocity from. Passing `{ medium: 50, high: 500 }` raises the bar
 * without affecting other metrics.
 */
type FieldRequirement =
  | string
  | {
      field: string;
      mode: ScoringMode;
      /** Only meaningful when mode === 'absolute'. Defaults to { medium: 3, high: 10 }. */
      absoluteThresholds?: { medium: number; high: number };
    };

interface ResolvedRequirement {
  field: string;
  mode: ScoringMode;
  thresholds: { medium: number; high: number };
}

interface MetricDependency {
  metricId: string;
  label: string;
  requiredFields: FieldRequirement[];
  truncationSensitive: boolean;
}

function unpackRequirement(req: FieldRequirement): ResolvedRequirement {
  if (typeof req === 'string') {
    return { field: req, mode: 'coverage', thresholds: { medium: ABSOLUTE_COUNT_MEDIUM, high: ABSOLUTE_COUNT_HIGH } };
  }
  return {
    field: req.field,
    mode: req.mode,
    thresholds: req.absoluteThresholds ?? { medium: ABSOLUTE_COUNT_MEDIUM, high: ABSOLUTE_COUNT_HIGH },
  };
}

const METRIC_DEPENDENCIES: MetricDependency[] = [
  {
    metricId: 'ttf',
    label: 'Time to Fill',
    // opened_at should be on every req (coverage). hired_at is only present
    // on hires — sample size matters, not per-all-candidates completeness.
    requiredFields: [
      { field: 'requisitions.opened_at', mode: 'coverage' },
      { field: 'candidates.hired_at', mode: 'absolute' },
    ],
    truncationSensitive: true,
  },
  {
    metricId: 'offer_acceptance_rate',
    label: 'Offer Acceptance Rate',
    // Both offer fields are outcome-terminal — present only on candidates
    // who reached the offer stage. Sample size drives reliability.
    requiredFields: [
      { field: 'candidates.offer_extended_at', mode: 'absolute' },
      { field: 'candidates.offer_accepted_at', mode: 'absolute' },
    ],
    truncationSensitive: false,
  },
  {
    metricId: 'offer_volume',
    label: 'Offer Volume',
    requiredFields: [{ field: 'candidates.offer_extended_at', mode: 'absolute' }],
    truncationSensitive: false,
  },
  {
    metricId: 'source_mix',
    label: 'Source Mix',
    requiredFields: [],
    truncationSensitive: true,
  },
  {
    metricId: 'pipeline_velocity',
    label: 'Pipeline Velocity',
    // applied_at should be on every candidate (coverage). events.event_at
    // uses absolute-count mode with elevated thresholds — event logs need
    // hundreds of rows for velocity analysis to be meaningful. A 20-row
    // event log has 100% coverage by the column-completeness metric but
    // is clearly too thin to infer stage durations from.
    requiredFields: [
      'candidates.applied_at',
      { field: 'events.event_at', mode: 'absolute', absoluteThresholds: { medium: 50, high: 500 } },
    ],
    truncationSensitive: true,
  },
  {
    metricId: 'hire_count',
    label: 'Hire Count',
    requiredFields: [{ field: 'candidates.hired_at', mode: 'absolute' }],
    truncationSensitive: true,
  },
  {
    metricId: 'funnel',
    label: 'Pipeline Funnel',
    // See pipeline_velocity above — event logs need hundreds of rows.
    requiredFields: [
      { field: 'events.event_at', mode: 'absolute', absoluteThresholds: { medium: 50, high: 500 } },
    ],
    truncationSensitive: true,
  },
  {
    metricId: 'recruiter_capacity',
    label: 'Recruiter Capacity',
    requiredFields: ['requisitions.opened_at'],
    truncationSensitive: false,
  },
  {
    metricId: 'hm_feedback_latency',
    label: 'HM Feedback Latency',
    requiredFields: [
      { field: 'events.event_at', mode: 'absolute', absoluteThresholds: { medium: 50, high: 500 } },
    ],
    truncationSensitive: false,
  },
];

// ===== PUBLIC API =====

/**
 * Score confidence for each tracked metric based on data boundary analysis.
 *
 * Pure function.
 */
export function scoreConfidence(boundary: DataBoundaryMeta): ConfidenceSummary {
  const fieldMap = new Map(boundary.fieldBoundaries.map(b => [b.field, b]));
  const metrics: MetricConfidence[] = [];

  for (const dep of METRIC_DEPENDENCIES) {
    metrics.push(scoreMetric(dep, fieldMap, boundary.likelyTruncated));
  }

  const overallConfidence = deriveOverall(metrics);
  return { overallConfidence, metrics };
}

// ===== INTERNAL =====

type FieldLookup = Map<string, { completenessPercent: number; nullCount?: number; totalCount?: number }>;

const MODE_WEIGHT: Record<ScoringMode, number> = { coverage: 0, absolute: 1 };

/** Ordering for ConfidenceLevel so we can take the floor across fields. */
const LEVEL_ORDER: Record<ConfidenceLevel, number> = { low: 0, medium: 1, high: 2 };
function floorLevel(a: ConfidenceLevel, b: ConfidenceLevel): ConfidenceLevel {
  return LEVEL_ORDER[a] <= LEVEL_ORDER[b] ? a : b;
}

/**
 * Score one field at its declared mode. Returns the field's confidence
 * contribution and any reason string it generated.
 */
function scoreField(
  requirement: FieldRequirement,
  fieldMap: FieldLookup
): { field: string; mode: ScoringMode; confidence: ConfidenceLevel; reason?: string; metric: number } {
  const { field, mode, thresholds } = unpackRequirement(requirement);
  const fb = fieldMap.get(field);

  if (!fb) {
    return {
      field,
      mode,
      confidence: 'low',
      reason: `Missing field: ${field}`,
      metric: 0,
    };
  }

  if (mode === 'absolute') {
    const total = fb.totalCount ?? 0;
    const nonNull = Math.max(0, total - (fb.nullCount ?? 0));

    let level: ConfidenceLevel;
    if (nonNull < thresholds.medium) level = 'low';
    else if (nonNull < thresholds.high) level = 'medium';
    else level = 'high';

    const reason = nonNull < thresholds.high
      ? `${field} has only ${nonNull} captured records`
      : undefined;

    return { field, mode, confidence: level, reason, metric: nonNull };
  }

  // coverage mode
  const pct = fb.completenessPercent;
  let level: ConfidenceLevel;
  if (pct < 50) level = 'low';
  else if (pct < 80) level = 'medium';
  else level = 'high';
  const reason = pct < 50
    ? `${field} is only ${pct.toFixed(0)}% complete`
    : pct < 80
      ? `${field} is ${pct.toFixed(0)}% complete`
      : undefined;
  return { field, mode, confidence: level, reason, metric: pct };
}

/**
 * Score a metric by scoring each of its required fields at that field's
 * declared mode, then taking the floor across fields.
 *
 * `completenessPercent` on the returned MetricConfidence retains legacy
 * semantics for consumers: the minimum coverage % across coverage-mode
 * fields (if any) or the scaled absolute-count contribution otherwise.
 * Downstream code doesn't use it for ranking decisions any more — reasons
 * and confidence level are what drive UI.
 */
function scoreMetric(
  dep: MetricDependency,
  fieldMap: FieldLookup,
  likelyTruncated: boolean
): MetricConfidence {
  const reasons: string[] = [];
  let aggregateLevel: ConfidenceLevel = 'high';
  let minCoveragePct = 100;
  let sawCoverageField = false;
  let worstAbsoluteCount = Number.POSITIVE_INFINITY;

  for (const req of dep.requiredFields) {
    const scored = scoreField(req, fieldMap);
    aggregateLevel = floorLevel(aggregateLevel, scored.confidence);
    if (scored.reason) reasons.push(scored.reason);
    if (scored.mode === 'coverage') {
      sawCoverageField = true;
      if (scored.metric < minCoveragePct) minCoveragePct = scored.metric;
    } else {
      if (scored.metric < worstAbsoluteCount) worstAbsoluteCount = scored.metric;
    }
  }

  // Truncation cap — same semantics for both modes.
  if (dep.truncationSensitive && likelyTruncated) {
    reasons.push('Data may be truncated (near iCIMS export limit)');
    if (aggregateLevel === 'high') aggregateLevel = 'medium';
  }

  const completenessPercent = sawCoverageField
    ? minCoveragePct
    : worstAbsoluteCount === Number.POSITIVE_INFINITY
      ? 100
      : Math.min(100, (worstAbsoluteCount / ABSOLUTE_COUNT_HIGH) * 100);

  // Silence unused-variable warning — the weights are reserved for a
  // future per-mode severity mix if we need to differentiate tie-breakers.
  void MODE_WEIGHT;

  return {
    metricId: dep.metricId,
    confidence: aggregateLevel,
    reasons,
    completenessPercent,
  };
}

function deriveOverall(metrics: MetricConfidence[]): ConfidenceLevel {
  const hasLow = metrics.some(m => m.confidence === 'low');
  if (hasLow) return 'low';
  const hasMedium = metrics.some(m => m.confidence === 'medium');
  if (hasMedium) return 'medium';
  return 'high';
}
