// Per-metric confidence helpers for V2 UI.
//
// Reads state.confidenceSummary (produced by enrichment/confidenceScorer)
// and exposes:
//   - useMetricConfidence(): full map of metricId → ConfidenceLevel
//   - useIsLowConfidence(metricId): boolean helper for the common case
//   - useMetricConfidenceCaveats(): map of metricId → humanized reason
//     (only populated for LOW-confidence metrics)
//   - humanizeConfidenceReason(raw): pure string translation, exported
//     for testing and direct use
//
// confidenceScorer.ts owns the formula (<50% Low / 50-80% Medium / else High).
// Hooks here only plumb the already-computed signal to components.
//
// Metric IDs are defined in services/enrichment/confidenceScorer.ts:
//   ttf, offer_acceptance_rate, source_mix, pipeline_velocity, hire_count,
//   funnel, recruiter_capacity, hm_feedback_latency

import { useMemo } from 'react';
import { useDashboard } from './useDashboardContext';
import type { ConfidenceLevel } from '../types/enrichmentTypes';

/** Stable reference so consumers can memoize against it. */
const EMPTY_MAP: ReadonlyMap<string, ConfidenceLevel> = new Map();
const EMPTY_CAVEAT_MAP: ReadonlyMap<string, string> = new Map();

// ═══════════════════════════════════════════════════════════════════════
// Humanize scorer reasons into plain English.
//
// The scorer emits technical reasons like "requisitions.opened_at is 30%
// complete" — precise and machine-friendly, but opaque to users. Translate
// at the UI layer so the scorer's output stays stable for programmatic
// consumers (fact pack, CSV export) while users see friendly text.
// ═══════════════════════════════════════════════════════════════════════

const ENTITY_FRIENDLY: Record<string, string> = {
  requisitions: 'reqs',
  candidates: 'candidates',
  events: 'events',
};

// Field labels worded to fit "have ___" or "Missing: ___" sentence shapes.
const FIELD_FRIENDLY: Record<string, string> = {
  opened_at: 'an open date',
  closed_at: 'a close date',
  hired_at: 'a hire date',
  offer_extended_at: 'an offer date',
  offer_accepted_at: 'an accepted date',
  applied_at: 'an application date',
  first_contacted_at: 'a first-contact date',
  current_stage: 'a current stage',
  current_stage_entered_at: 'a stage-entered date',
  event_at: 'activity timestamps',
  from_stage: 'stage transitions',
  to_stage: 'stage transitions',
  recruiter_id: 'a recruiter',
  hiring_manager_id: 'a hiring manager',
  status: 'a status',
};

// Labels used when an absolute-count reason describes a row type rather than
// a field attached to a row. "3 captured hires" reads better than
// "3 captured a hire date on candidates".
const ABSOLUTE_COUNT_LABEL: Record<string, string> = {
  'candidates.hired_at': 'captured hires',
  'candidates.offer_extended_at': 'captured offers',
  'candidates.offer_accepted_at': 'captured acceptances',
  'candidates.applied_at': 'captured applications',
};

/** Pure string translation. Exported for testing. */
export function humanizeConfidenceReason(raw: string): string {
  // Truncation signal — no field reference.
  if (raw.includes('truncated')) {
    return 'Source data may be cut off — some activity missing';
  }

  // "Missing field: <entity>.<field>"
  const missing = raw.match(/^Missing field:\s+([a-z_]+)\.([a-z_]+)$/i);
  if (missing) {
    const [, entity, field] = missing;
    const entityLabel = ENTITY_FRIENDLY[entity] ?? entity;
    const fieldLabel = FIELD_FRIENDLY[field] ?? field.replace(/_/g, ' ');
    return `Missing: ${fieldLabel} on ${entityLabel}`;
  }

  // Absolute-count mode: "<entity>.<field> has only <n> captured records"
  const absolute = raw.match(/^([a-z_]+\.[a-z_]+)\s+has\s+only\s+(\d+)\s+captured records$/i);
  if (absolute) {
    const [, fullField, count] = absolute;
    const label = ABSOLUTE_COUNT_LABEL[fullField] ?? `captured ${fullField.split('.')[1]?.replace(/_/g, ' ') ?? 'records'}`;
    return `Only ${count} ${label} — too few to trust`;
  }

  // Coverage mode: "<entity>.<field> is [only] <pct>% complete"
  const coverage = raw.match(/^([a-z_]+)\.([a-z_]+)\s+is\s+(?:only\s+)?(\d+(?:\.\d+)?)%\s+complete$/i);
  if (coverage) {
    const [, entity, field, pct] = coverage;
    const entityLabel = ENTITY_FRIENDLY[entity] ?? entity;
    const fieldLabel = FIELD_FRIENDLY[field] ?? field.replace(/_/g, ' ');
    return `Only ${pct}% of ${entityLabel} have ${fieldLabel}`;
  }

  return raw;
}

// ═══════════════════════════════════════════════════════════════════════
// Hooks
// ═══════════════════════════════════════════════════════════════════════

/** Returns a Map<metricId, ConfidenceLevel> for every scored metric. */
export function useMetricConfidence(): ReadonlyMap<string, ConfidenceLevel> {
  const { state } = useDashboard();
  return useMemo(() => {
    const metrics = state.confidenceSummary?.metrics;
    if (!metrics || metrics.length === 0) return EMPTY_MAP;
    const map = new Map<string, ConfidenceLevel>();
    for (const m of metrics) map.set(m.metricId, m.confidence);
    return map;
  }, [state.confidenceSummary]);
}

/**
 * Extract a severity score from a scorer reason. Lower = worse. Used to
 * pick the reason that actually drove a metric into LOW confidence when
 * the scorer emits multiple reasons per metric.
 *
 * The scorer appends reasons in required-field order, not severity order,
 * so `reasons[0]` is NOT reliably "the worst reason" — e.g. a metric with
 * [req.opened_at 65%, candidates.hired_at 20%] would display the 65%
 * reason and hide the field that actually made the metric LOW.
 */
function reasonSeverity(reason: string): number {
  // "Missing field: ..." means 0% coverage — always worst.
  if (/^Missing field:/i.test(reason)) return 0;

  // Absolute-count reason: "<field> has only N captured records".
  // Map N to the coverage scale so it sorts consistently with % reasons.
  // Threshold for HIGH is 10 records, so score = (N / 10) * 100 clamped 0-100.
  const absMatch = reason.match(/has\s+only\s+(\d+)\s+captured records/i);
  if (absMatch) {
    const n = parseInt(absMatch[1], 10);
    return Math.min(100, (n / 10) * 100);
  }

  // "<field> is [only] N% complete" — extract the percentage.
  const pctMatch = reason.match(/(\d+(?:\.\d+)?)%/);
  if (pctMatch) return parseFloat(pctMatch[1]);

  // Truncation warnings have no numeric coverage signal. Treat as "moderate":
  // lower than any explicit HIGH reason but higher than a real coverage gap.
  if (/truncated/i.test(reason)) return 75;

  // Unknown reason shape — treat as least severe so known issues win.
  return 100;
}

/** Pick the reason with the worst (lowest) coverage score. */
function pickWorstReason(reasons: readonly string[]): string | undefined {
  if (reasons.length === 0) return undefined;
  let worst = reasons[0];
  let worstScore = reasonSeverity(worst);
  for (let i = 1; i < reasons.length; i++) {
    const score = reasonSeverity(reasons[i]);
    if (score < worstScore) {
      worst = reasons[i];
      worstScore = score;
    }
  }
  return worst;
}

/**
 * Returns a Map<metricId, humanizedReason> containing one entry per
 * LOW-confidence metric (nothing for MEDIUM/HIGH/unknown). When multiple
 * reasons exist, picks the reason with the worst coverage — NOT `reasons[0]`,
 * because the scorer emits in required-field order, not severity order.
 */
export function useMetricConfidenceCaveats(): ReadonlyMap<string, string> {
  const { state } = useDashboard();
  return useMemo(() => {
    const metrics = state.confidenceSummary?.metrics;
    if (!metrics || metrics.length === 0) return EMPTY_CAVEAT_MAP;
    const map = new Map<string, string>();
    for (const m of metrics) {
      if (m.confidence !== 'low') continue;
      const reason = pickWorstReason(m.reasons);
      if (reason) map.set(m.metricId, humanizeConfidenceReason(reason));
    }
    return map.size === 0 ? EMPTY_CAVEAT_MAP : map;
  }, [state.confidenceSummary]);
}

/**
 * Quick boolean check for the common UI case. Returns false when the metric
 * isn't tracked by the confidence scorer or when no enrichment pipeline has
 * run yet — LOW is an opt-in signal, not a default.
 */
export function useIsLowConfidence(metricId: string | undefined | null): boolean {
  const map = useMetricConfidence();
  if (!metricId) return false;
  return map.get(metricId) === 'low';
}
