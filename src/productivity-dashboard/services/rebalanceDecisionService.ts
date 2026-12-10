/**
 * Rebalance Decision Service
 *
 * Manages the decision lifecycle for rebalance recommendations:
 * - localStorage persistence keyed by datasetId + ISO week
 * - 4 pilot metrics computation
 * - CSV and clipboard export formatting
 */

import { saveAs } from 'file-saver';
import { RebalanceRecommendation } from '../types/capacityTypes';
import {
  RebalanceDecision,
  RebalanceDecisionStatus,
  RebalanceDecisionStore,
  RebalanceDecisionMetrics,
  RebalanceRecommendationSnapshot,
  FollowThroughSummary,
  CapacityWeekSnapshot,
} from '../types/rebalanceDecisionTypes';
import { arrayToCSV } from './exportService';

// ===== CONSTANTS =====

const STORAGE_KEY_PREFIX = 'platovue_rebalance_decisions_';

// ===== WEEK KEY HELPERS =====

/**
 * Get ISO 8601 week string for a date (Monday-start weeks).
 * Returns "YYYY-Www" format, e.g. "2026-W08".
 */
export function getCurrentWeekKey(date: Date = new Date()): string {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = d.getUTCDay() || 7; // Sunday = 7
  d.setUTCDate(d.getUTCDate() + 4 - dayNum); // Thursday of this ISO week
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

// ===== DECISION ID =====

/**
 * Generate a deterministic decision ID from key fields.
 * Same inputs always produce the same ID.
 */
export function generateDecisionId(
  reqId: string,
  weekKey: string,
  fromRecruiterId: string,
  toRecruiterId: string
): string {
  const key = `rebal:${reqId}:${weekKey}:${fromRecruiterId}:${toRecruiterId}`;
  let hash = 0;
  for (let i = 0; i < key.length; i++) {
    const char = key.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash; // Convert to 32-bit integer
  }
  return `dec_${Math.abs(hash).toString(36)}`;
}

// ===== SNAPSHOT =====

/**
 * Create an immutable snapshot from a RebalanceRecommendation.
 */
export function snapshotRecommendation(rec: RebalanceRecommendation): RebalanceRecommendationSnapshot {
  return {
    reqId: rec.reqId,
    reqTitle: rec.reqTitle,
    fromRecruiterId: rec.fromRecruiterId,
    fromRecruiterName: rec.fromRecruiterName,
    fromUtilization: rec.fromUtilization,
    toRecruiterId: rec.toRecruiterId,
    toRecruiterName: rec.toRecruiterName,
    toUtilization: rec.toUtilization,
    rationale: rec.rationale,
    demandImpact: rec.demandImpact,
    rank: rec.rank,
  };
}

// ===== PERSISTENCE =====

function getStorageKey(datasetId: string): string {
  return `${STORAGE_KEY_PREFIX}${datasetId}`;
}

/**
 * Load the full decision store from localStorage.
 */
export function loadDecisionStore(datasetId: string): RebalanceDecisionStore | null {
  try {
    const key = getStorageKey(datasetId);
    const data = localStorage.getItem(key);
    if (!data) return null;
    return JSON.parse(data) as RebalanceDecisionStore;
  } catch (e) {
    console.warn('Failed to load rebalance decision store:', e);
    return null;
  }
}

/**
 * Save (upsert) a single decision into the store.
 */
export function saveDecision(datasetId: string, decision: RebalanceDecision): void {
  try {
    const key = getStorageKey(datasetId);
    const store = loadDecisionStore(datasetId) || {
      weeks: {},
      last_updated: new Date().toISOString(),
    };

    if (!store.weeks[decision.week_key]) {
      store.weeks[decision.week_key] = {
        week_key: decision.week_key,
        decisions: {},
      };
    }

    store.weeks[decision.week_key].decisions[decision.decision_id] = decision;
    store.last_updated = new Date().toISOString();

    localStorage.setItem(key, JSON.stringify(store));
  } catch (e) {
    console.warn('Failed to save rebalance decision:', e);
  }
}

/**
 * Load all decisions for a specific week.
 */
export function loadWeekDecisions(datasetId: string, weekKey: string): RebalanceDecision[] {
  const store = loadDecisionStore(datasetId);
  if (!store || !store.weeks[weekKey]) return [];
  return Object.values(store.weeks[weekKey].decisions);
}

/**
 * Load all decisions across all weeks.
 */
export function loadAllDecisions(datasetId: string): RebalanceDecision[] {
  const store = loadDecisionStore(datasetId);
  if (!store) return [];
  const all: RebalanceDecision[] = [];
  for (const week of Object.values(store.weeks)) {
    all.push(...Object.values(week.decisions));
  }
  return all;
}

/**
 * Snapshot realized utilizations for a given week.
 * Called on data refresh to capture actual recruiter utilizations.
 */
export function snapshotRealizedUtilizations(
  datasetId: string,
  weekKey: string,
  utilizations: Record<string, number>
): void {
  try {
    const key = getStorageKey(datasetId);
    const store = loadDecisionStore(datasetId);
    if (!store || !store.weeks[weekKey]) return;

    store.weeks[weekKey].realized_utilizations = utilizations;
    store.last_updated = new Date().toISOString();

    localStorage.setItem(key, JSON.stringify(store));
  } catch (e) {
    console.warn('Failed to snapshot realized utilizations:', e);
  }
}

/**
 * Get realized utilizations for a specific week.
 */
export function getRealizedUtilizations(
  datasetId: string,
  weekKey: string
): Record<string, number> | null {
  const store = loadDecisionStore(datasetId);
  if (!store || !store.weeks[weekKey]) return null;
  return store.weeks[weekKey].realized_utilizations || null;
}

/**
 * Clear all decisions for a dataset.
 */
export function clearDecisionStore(datasetId: string): void {
  try {
    localStorage.removeItem(getStorageKey(datasetId));
  } catch (e) {
    console.warn('Failed to clear rebalance decision store:', e);
  }
}

// ===== UTILIZATION SPREAD =====

/**
 * Compute the population standard deviation and coefficient of variation
 * of recruiter utilizations. Returns null if fewer than 2 recruiters.
 */
export function computeUtilizationSpread(
  utils: Record<string, number>
): { stdDev: number; cv: number; count: number } | null {
  const values = Object.values(utils);
  if (values.length < 2) return null;

  const mean = values.reduce((s, v) => s + v, 0) / values.length;
  const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length;
  const stdDev = Math.sqrt(variance);
  const cv = mean !== 0 ? stdDev / mean : 0;

  return { stdDev, cv, count: values.length };
}

/**
 * Compute projected utilization spread after applying accepted decisions.
 * Uses additive deltas (projected − original per decision) so multiple
 * moves touching the same recruiter compose correctly.
 */
export function computeProjectedSpread(
  baselineUtils: Record<string, number>,
  acceptedDecisions: RebalanceDecision[]
): { stdDev: number; cv: number; count: number } | null {
  const projected = { ...baselineUtils };

  for (const d of acceptedDecisions) {
    if (!d.projected_utilizations) continue;
    const fromId = d.recommendation.fromRecruiterId;
    const toId = d.recommendation.toRecruiterId;

    // Compute delta from the recommendation's original util to projected util.
    // Additive deltas compose correctly when multiple moves touch the same recruiter.
    const fromDelta = d.projected_utilizations.from_recruiter_util_after - d.recommendation.fromUtilization;
    const toDelta = d.projected_utilizations.to_recruiter_util_after - d.recommendation.toUtilization;

    if (fromId in projected) {
      projected[fromId] = Math.max(0, projected[fromId] + fromDelta);
    }
    if (toId in projected) {
      projected[toId] = Math.max(0, projected[toId] + toDelta);
    }
  }

  return computeUtilizationSpread(projected);
}

// ===== METRICS =====

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Compute pilot metrics from a set of decisions.
 * Optional weekFilter restricts to a specific ISO week.
 * Optional currentSnapshot provides baseline utilizations for spread metrics.
 */
export function computeDecisionMetrics(
  allDecisions: RebalanceDecision[],
  realizedUtilsByWeek?: Record<string, Record<string, number>>,
  weekFilter?: string,
  currentSnapshot?: { recruiterUtilizations: Record<string, number> }
): RebalanceDecisionMetrics {
  const decisions = weekFilter
    ? allDecisions.filter(d => d.week_key === weekFilter)
    : allDecisions;

  const total_shown = decisions.length;
  const decided = decisions.filter(d => d.status === 'ACCEPTED' || d.status === 'REJECTED');
  const accepted = decisions.filter(d => d.status === 'ACCEPTED');

  // Metric 1: % decided
  const percent_decided = total_shown > 0
    ? Math.round((decided.length / total_shown) * 100)
    : null;

  // Metric 2: % accepted (of decided)
  const percent_accepted = decided.length > 0
    ? Math.round((accepted.length / decided.length) * 100)
    : null;

  // Metric 3: median time to decision (hours)
  const decisionTimes: number[] = [];
  for (const d of decided) {
    if (d.shown_at && d.decided_at) {
      const shown = new Date(d.shown_at).getTime();
      const decidedAt = new Date(d.decided_at).getTime();
      const hoursElapsed = (decidedAt - shown) / (1000 * 60 * 60);
      if (hoursElapsed >= 0) {
        decisionTimes.push(hoursElapsed);
      }
    }
  }
  const median_time_to_decision_hours = median(decisionTimes);

  // Metric 4: predicted vs realized load delta
  const deltas: number[] = [];
  for (const d of accepted) {
    if (!d.projected_utilizations) continue;
    const weekRealized = realizedUtilsByWeek?.[d.week_key];
    if (!weekRealized) continue;

    const fromActual = weekRealized[d.recommendation.fromRecruiterId];
    const toActual = weekRealized[d.recommendation.toRecruiterId];

    if (fromActual !== undefined) {
      deltas.push(Math.abs(d.projected_utilizations.from_recruiter_util_after - fromActual));
    }
    if (toActual !== undefined) {
      deltas.push(Math.abs(d.projected_utilizations.to_recruiter_util_after - toActual));
    }
  }
  const median_predicted_vs_realized_delta = median(deltas);

  // Metric 5 & 6: utilization spread (baseline vs projected)
  const baselineSpread = currentSnapshot?.recruiterUtilizations
    ? computeUtilizationSpread(currentSnapshot.recruiterUtilizations)
    : null;
  const projectedSpread = (currentSnapshot?.recruiterUtilizations && accepted.length > 0)
    ? computeProjectedSpread(currentSnapshot.recruiterUtilizations, accepted)
    : null;

  return {
    percent_decided,
    percent_accepted,
    median_time_to_decision_hours: median_time_to_decision_hours !== null
      ? Math.round(median_time_to_decision_hours * 10) / 10
      : null,
    median_predicted_vs_realized_delta: median_predicted_vs_realized_delta !== null
      ? Math.round(median_predicted_vs_realized_delta * 1000) / 1000
      : null,
    spread_baseline_stddev: baselineSpread
      ? Math.round(baselineSpread.stdDev * 1000) / 1000
      : null,
    spread_projected_stddev: projectedSpread
      ? Math.round(projectedSpread.stdDev * 1000) / 1000
      : null,
    sample_sizes: {
      total_shown,
      total_decided: decided.length,
      total_accepted: accepted.length,
      realized_pairs: deltas.length,
    },
  };
}

// ===== EXPORT: CSV =====

/**
 * Format decisions as CSV headers + rows for export.
 */
/** Stable "Recruiter 1..N" labels for anonymized exports. */
function makeNameLabeler(privacyMode: 'normal' | 'anonymized' | undefined): (name: string) => string {
  if (privacyMode !== 'anonymized') return (name) => name;
  const labels = new Map<string, string>();
  return (name) => {
    if (!labels.has(name)) labels.set(name, `Recruiter ${labels.size + 1}`);
    return labels.get(name)!;
  };
}

export function formatDecisionsForCSV(
  decisions: RebalanceDecision[],
  privacyMode?: 'normal' | 'anonymized'
): { headers: string[]; rows: (string | number | null)[][] } {
  const label = makeNameLabeler(privacyMode);
  const headers = [
    'Week',
    'Rank',
    'Req ID',
    'Req Title',
    'From Recruiter',
    'From Util %',
    'To Recruiter',
    'To Util %',
    'Decision',
    'Reason',
    'Decided At',
    'Demand Impact (hrs)',
    'Rationale',
    'Owner',
    'Due Date',
    'Follow-Through Status',
    'Follow-Through Note',
  ];

  const rows = decisions.map(d => [
    d.week_key,
    d.recommendation.rank,
    d.recommendation.reqId,
    d.recommendation.reqTitle,
    label(d.recommendation.fromRecruiterName),
    Math.round(d.recommendation.fromUtilization * 100),
    label(d.recommendation.toRecruiterName),
    Math.round(d.recommendation.toUtilization * 100),
    d.status,
    d.reason,
    d.decided_at,
    d.recommendation.demandImpact,
    d.recommendation.rationale,
    d.owner,
    d.due_date,
    d.follow_through_status,
    d.follow_through_note,
  ]);

  return { headers, rows };
}

/**
 * Export decisions as a CSV file download.
 */
export function exportDecisionsCSV(decisions: RebalanceDecision[], weekKey?: string, privacyMode?: 'normal' | 'anonymized'): void {
  const filtered = weekKey ? decisions.filter(d => d.week_key === weekKey) : decisions;
  // The caller's privacy mode has to reach the rows, or an anonymized export
  // still writes real recruiter names into the downloaded file.
  const { headers, rows } = formatDecisionsForCSV(filtered, privacyMode);
  const csv = arrayToCSV(headers, rows);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const dateStr = new Date().toISOString().split('T')[0];
  const suffix = weekKey ? `_${weekKey}` : '';
  saveAs(blob, `rebalance_decisions${suffix}_${dateStr}.csv`);
}

// ===== EXPORT: CLIPBOARD AGENDA =====

/**
 * Format decisions as a plain-text agenda for meeting notes / Slack / email.
 */
export function formatDecisionsForClipboard(
  decisions: RebalanceDecision[],
  weekKey: string,
  privacyMode?: 'normal' | 'anonymized'
): string {
  const nameOf = makeNameLabeler(privacyMode);
  const weekDecisions = decisions.filter(d => d.week_key === weekKey);

  const accepted = weekDecisions.filter(d => d.status === 'ACCEPTED');
  const rejected = weekDecisions.filter(d => d.status === 'REJECTED');
  const deferred = weekDecisions.filter(d => d.status === 'DEFERRED');
  const pending = weekDecisions.filter(d => d.status === 'PENDING');

  const dateStr = new Date().toLocaleDateString('en-US', {
    year: 'numeric', month: 'short', day: 'numeric',
  });

  const lines: string[] = [];
  lines.push(`REBALANCE DECISIONS - ${weekKey}`);
  lines.push(`Generated: ${dateStr}`);
  lines.push('');

  const formatSection = (label: string, items: RebalanceDecision[]) => {
    lines.push(`${label} (${items.length}):`);
    if (items.length === 0) {
      lines.push('  (none)');
    }
    for (const d of items) {
      const r = d.recommendation;
      lines.push(`  ${r.rank}. [${r.reqId}] ${r.reqTitle}`);
      lines.push(`     Move: ${nameOf(r.fromRecruiterName)} (${Math.round(r.fromUtilization * 100)}%) -> ${nameOf(r.toRecruiterName)} (${Math.round(r.toUtilization * 100)}%)`);
      if (d.status === 'ACCEPTED') {
        lines.push(`     Impact: ${r.demandImpact} hrs/week relief`);
        if (d.owner) lines.push(`     Owner: ${d.owner}`);
        if (d.due_date) lines.push(`     Due: ${d.due_date}`);
        if (d.follow_through_status) lines.push(`     Follow-through: ${d.follow_through_status}`);
        if (d.follow_through_note) lines.push(`     Note: ${d.follow_through_note}`);
      }
      if (d.reason) {
        lines.push(`     Reason: ${d.reason}`);
      }
      lines.push('');
    }
  };

  formatSection('ACCEPTED', accepted);
  formatSection('REJECTED', rejected);
  formatSection('DEFERRED', deferred);
  formatSection('PENDING', pending);

  // Summary line
  const totalDecided = accepted.length + rejected.length;
  const total = weekDecisions.length;
  const pctDecided = total > 0 ? `${Math.round((totalDecided / total) * 100)}%` : '—';
  const pctAccepted = totalDecided > 0 ? `${Math.round((accepted.length / totalDecided) * 100)}%` : '—';
  const totalRelief = accepted.reduce((sum, d) => sum + d.recommendation.demandImpact, 0);

  lines.push('SUMMARY:');
  lines.push(`  Decided: ${totalDecided}/${total} (${pctDecided}) | Accepted: ${accepted.length}/${totalDecided} (${pctAccepted}) | Projected relief: ${totalRelief} hrs/week`);

  // Signal: flag unresolved items that block execution
  if (pending.length > 0) {
    lines.push(`  → ${pending.length} pending — clear before end of week to unlock relief`);
  }
  if (deferred.length > 0) {
    lines.push(`  → ${deferred.length} deferred — revisit next cycle`);
  }

  return lines.join('\n');
}

// ===== EXPORT: MEETING PACK =====

export interface MeetingPackOptions {
  includeStatuses: RebalanceDecisionStatus[];
  privacyMode: 'normal' | 'anonymized';
  context?: {
    teamUtilizationPct?: number | null;
    totalReqs?: number | null;
    overloadCount?: number | null;
    availableCount?: number | null;
    metrics?: RebalanceDecisionMetrics | null;
  };
}

/**
 * Internal helper: build meeting pack as line array for testability.
 */
function buildMeetingPackLines(
  decisions: RebalanceDecision[],
  weekKey: string,
  options: MeetingPackOptions
): string[] {
  const { includeStatuses, privacyMode, context } = options;

  const weekDecisions = decisions.filter(d => d.week_key === weekKey);
  const filtered = weekDecisions.filter(d => includeStatuses.includes(d.status));

  const dateStr = new Date().toLocaleDateString('en-US', {
    year: 'numeric', month: 'short', day: 'numeric',
  });

  // Anonymized mode: one stable label per person ("Recruiter 1..N"), so a
  // reader can still follow the same recruiter across moves.
  const anonLabels = new Map<string, string>();
  const recruiterName = (name: string, _label: string) => {
    if (privacyMode !== 'anonymized') return name;
    if (!anonLabels.has(name)) anonLabels.set(name, `Recruiter ${anonLabels.size + 1}`);
    return anonLabels.get(name)!;
  };

  const lines: string[] = [];

  // Header
  lines.push(`# Meeting Pack — ${weekKey}`);
  lines.push(`Generated: ${dateStr}`);
  lines.push('');

  // Context section — comparative framing
  if (context) {
    lines.push('## Team Snapshot');
    if (context.teamUtilizationPct != null) {
      const util = Math.round(context.teamUtilizationPct);
      const utilStatus = util >= 100 ? ' — over capacity' : util >= 85 ? ' — near capacity' : '';
      lines.push(`- Team utilization: ${util}%${utilStatus}`);
    }
    if (context.totalReqs != null) {
      lines.push(`- Open reqs: ${context.totalReqs}`);
    }
    if (context.overloadCount != null && context.availableCount != null) {
      lines.push(`- Overloaded: ${context.overloadCount} | Available: ${context.availableCount}`);
    } else {
      if (context.overloadCount != null) {
        lines.push(`- Overloaded recruiters: ${context.overloadCount}`);
      }
      if (context.availableCount != null) {
        lines.push(`- Available recruiters: ${context.availableCount}`);
      }
    }
    lines.push('');
  }

  // Summary section
  const allFiltered = filtered;
  const accepted = allFiltered.filter(d => d.status === 'ACCEPTED');
  const rejected = allFiltered.filter(d => d.status === 'REJECTED');
  const deferred = allFiltered.filter(d => d.status === 'DEFERRED');
  const pending = allFiltered.filter(d => d.status === 'PENDING');

  const totalDecided = accepted.length + rejected.length;
  const total = allFiltered.length;
  const pctDecided = total > 0 ? `${Math.round((totalDecided / total) * 100)}%` : '—';
  const pctAccepted = totalDecided > 0 ? `${Math.round((accepted.length / totalDecided) * 100)}%` : '—';
  const totalRelief = accepted.reduce((sum, d) => sum + d.recommendation.demandImpact, 0);

  lines.push('## Summary');
  lines.push(`- Decided: ${totalDecided}/${total} (${pctDecided})`);
  lines.push(`- Accepted: ${accepted.length}/${totalDecided} (${pctAccepted})`);
  lines.push(`- Projected relief: ${totalRelief} hrs/week`);

  if (context?.metrics) {
    const m = context.metrics;
    if (m.spread_baseline_stddev != null && m.spread_projected_stddev != null) {
      const improvement = m.spread_baseline_stddev - m.spread_projected_stddev;
      if (m.spread_baseline_stddev > 0) {
        // Direction is stated in words. "Balance improvement: -14%" reads as
        // an improvement to a skimming reader when the plan makes the spread
        // worse.
        const pct = Math.round((improvement / m.spread_baseline_stddev) * 100);
        const spreadText = `(spread ${Math.round(m.spread_baseline_stddev * 100)}% → ${Math.round(m.spread_projected_stddev * 100)}%)`;
        if (pct > 0) {
          lines.push(`- Balance improves ${pct}% ${spreadText}`);
        } else if (pct < 0) {
          lines.push(`- Balance worsens ${Math.abs(pct)}% ${spreadText}`);
        } else {
          lines.push(`- Balance unchanged ${spreadText}`);
        }
      }
    }
  }
  lines.push('');

  // Decision sections by status bucket
  const buckets: [string, RebalanceDecision[]][] = [
    ['ACCEPTED', accepted],
    ['REJECTED', rejected],
    ['DEFERRED', deferred],
    ['PENDING', pending],
  ];

  // Only render buckets that are in includeStatuses
  for (const [label, items] of buckets) {
    if (!includeStatuses.includes(label as RebalanceDecisionStatus)) continue;

    lines.push(`## ${label} (${items.length})`);

    if (items.length === 0) {
      lines.push('_(none)_');
      lines.push('');
      continue;
    }

    // Sort by rank ascending within bucket
    const sorted = [...items].sort((a, b) => a.recommendation.rank - b.recommendation.rank);

    for (const d of sorted) {
      const r = d.recommendation;
      const from = recruiterName(r.fromRecruiterName, 'Recruiter A');
      const to = recruiterName(r.toRecruiterName, 'Recruiter B');

      lines.push(`${r.rank}. **[${r.reqId}] ${r.reqTitle}**`);
      lines.push(`   Move: ${from} (${Math.round(r.fromUtilization * 100)}%) → ${to} (${Math.round(r.toUtilization * 100)}%)`);

      if (d.status === 'ACCEPTED') {
        lines.push(`   Impact: ${r.demandImpact} hrs/week relief`);
        if (d.owner) lines.push(`   Owner: ${d.owner}`);
        if (d.due_date) lines.push(`   Due: ${d.due_date}`);
        if (d.follow_through_status) lines.push(`   Follow-through: ${d.follow_through_status}`);
        if (d.follow_through_note) lines.push(`   Note: ${d.follow_through_note}`);
      }
      if (d.reason) {
        lines.push(`   Reason: ${d.reason}`);
      }
      lines.push('');
    }
  }

  // Risks section — priority-labeled with timeframe
  const allWeekDecisions = weekDecisions; // use unfiltered for risks
  const overdueCount = allWeekDecisions.filter(d => {
    if (d.status !== 'ACCEPTED') return false;
    const status = d.follow_through_status || 'open';
    if (status === 'done') return false;
    const today = new Date().toISOString().split('T')[0];
    return d.due_date != null && d.due_date < today;
  }).length;
  const deferredUnresolved = allWeekDecisions.filter(d => d.status === 'DEFERRED').length;

  if (overdueCount > 0 || deferredUnresolved > 0) {
    lines.push('## Risks');
    if (overdueCount > 0) {
      lines.push(`- [P0] **Overdue follow-through: ${overdueCount}** (Immediate) — accepted moves without completion block relief`);
    }
    if (deferredUnresolved > 0) {
      lines.push(`- [P1] **Deferred decisions: ${deferredUnresolved}** (Near) — unresolved deferrals delay capacity relief`);
    }
    lines.push('');
  }

  // Empty state
  if (filtered.length === 0) {
    lines.push('_No decisions for selected filters._');
  }

  return lines;
}

/**
 * Format a meeting-ready pack. Same output for preview, clipboard, and .md download.
 */
export function formatMeetingPack(
  decisions: RebalanceDecision[],
  weekKey: string,
  options: MeetingPackOptions
): string {
  return buildMeetingPackLines(decisions, weekKey, options).join('\n');
}

/**
 * Download meeting pack as a .md file.
 */
export function exportMeetingPackMarkdown(text: string, weekKey: string): void {
  const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' });
  const dateStr = new Date().toISOString().split('T')[0];
  saveAs(blob, `meeting_pack_${weekKey}_${dateStr}.md`);
}

// ===== DECISION FACTORY =====

/**
 * Create a new PENDING decision from a recommendation.
 */
export function createPendingDecision(
  rec: RebalanceRecommendation,
  weekKey: string,
  capacityHoursFrom: number,
  capacityHoursTo: number
): RebalanceDecision {
  const decisionId = generateDecisionId(
    rec.reqId,
    weekKey,
    rec.fromRecruiterId,
    rec.toRecruiterId
  );

  // Project utilizations after the move
  const fromUtilAfter = capacityHoursFrom > 0
    ? rec.fromUtilization - (rec.demandImpact / capacityHoursFrom)
    : rec.fromUtilization;
  const toUtilAfter = capacityHoursTo > 0
    ? rec.toUtilization + (rec.demandImpact / capacityHoursTo)
    : rec.toUtilization;

  return {
    decision_id: decisionId,
    week_key: weekKey,
    recommendation: snapshotRecommendation(rec),
    status: 'PENDING',
    reason: null,
    shown_at: new Date().toISOString(),
    decided_at: null,
    projected_utilizations: {
      from_recruiter_util_after: Math.max(0, fromUtilAfter),
      to_recruiter_util_after: toUtilAfter,
    },
    owner: null,
    due_date: null,
    follow_through_status: null,
    follow_through_note: null,
  };
}

/**
 * Apply a decision (accept/reject/defer) to an existing decision record.
 */
export function applyDecision(
  decision: RebalanceDecision,
  status: RebalanceDecisionStatus,
  reason: string | null
): RebalanceDecision {
  return {
    ...decision,
    status,
    reason: reason || null,
    decided_at: new Date().toISOString(),
  };
}

// ===== FOLLOW-THROUGH =====

/**
 * Partial update of follow-through fields on a decision.
 * Persists on blur (owner, note) or change (date, status).
 */
export function updateFollowThrough(
  datasetId: string,
  decisionId: string,
  weekKey: string,
  update: Partial<Pick<RebalanceDecision, 'owner' | 'due_date' | 'follow_through_status' | 'follow_through_note'>>
): void {
  try {
    const key = getStorageKey(datasetId);
    const store = loadDecisionStore(datasetId);
    if (!store || !store.weeks[weekKey]) return;

    const decision = store.weeks[weekKey].decisions[decisionId];
    if (!decision) return;

    if ('owner' in update) decision.owner = update.owner ?? null;
    if ('due_date' in update) decision.due_date = update.due_date ?? null;
    if ('follow_through_status' in update) decision.follow_through_status = update.follow_through_status ?? null;
    if ('follow_through_note' in update) decision.follow_through_note = update.follow_through_note ?? null;

    store.last_updated = new Date().toISOString();
    localStorage.setItem(key, JSON.stringify(store));
  } catch (e) {
    console.warn('Failed to update follow-through:', e);
  }
}

/**
 * Count open/in_progress/done/overdue from accepted decisions, with the
 * decisions each count counted beside it.
 */
export function computeFollowThroughSummary(
  decisions: RebalanceDecision[],
  now: Date = new Date()
): FollowThroughSummary {
  const accepted = decisions.filter(d => d.status === 'ACCEPTED');
  const today = now.toISOString().split('T')[0];

  const decisionIds: FollowThroughSummary['decisionIds'] = { open: [], in_progress: [], done: [], overdue: [] };

  for (const d of accepted) {
    const status = d.follow_through_status || 'open';
    if (status === 'done') {
      decisionIds.done.push(d.decision_id);
    } else if (status === 'in_progress') {
      decisionIds.in_progress.push(d.decision_id);
      if (d.due_date && d.due_date < today) decisionIds.overdue.push(d.decision_id);
    } else {
      decisionIds.open.push(d.decision_id);
      if (d.due_date && d.due_date < today) decisionIds.overdue.push(d.decision_id);
    }
  }

  return {
    open: decisionIds.open.length,
    in_progress: decisionIds.in_progress.length,
    done: decisionIds.done.length,
    overdue: decisionIds.overdue.length,
    decisionIds,
  };
}

// ===== CAPACITY WEEK SNAPSHOT =====

const CAPACITY_SNAPSHOT_PREFIX = 'platovue_capacity_snapshots_';
/**
 * How workload hours are counted. Bumped when the method changes, so a week
 * is never compared with a snapshot counted the old way: v2 counts screens
 * held (unbooked ones too, at estimated lengths), docs/unbooked-interviews-2026-10-11.md.
 * Older keys share the prefix and are pruned on the next write.
 */
const CAPACITY_SNAPSHOT_METHOD = 'v2';

function getCapacitySnapshotKey(datasetId: string): string {
  return `${CAPACITY_SNAPSHOT_PREFIX}${CAPACITY_SNAPSHOT_METHOD}_${datasetId}`;
}

/**
 * Drop every capacity-snapshot key except the one being written.
 *
 * The dataset id changes whenever the org's rows change, and each id used to
 * leave its own key behind — a production browser held 11 of them, none of
 * them reachable: `getCapacitySnapshot` only ever reads the current id.
 */
export function pruneCapacitySnapshots(keepKey: string): void {
  try {
    const stale: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || key === keepKey) continue;
      if (key.startsWith(CAPACITY_SNAPSHOT_PREFIX)) stale.push(key);
    }
    stale.forEach(key => localStorage.removeItem(key));
  } catch (e) {
    console.warn('Failed to prune capacity snapshots:', e);
  }
}

/**
 * Store a weekly capacity snapshot. Skips if snapshot for this weekKey
 * already exists with the same import fingerprint. Overwrites if fingerprint
 * changed (re-import in same week).
 */
export function snapshotCapacityWeek(
  datasetId: string,
  weekKey: string,
  snapshot: Omit<CapacityWeekSnapshot, 'week_key' | 'dataset_id' | 'captured_at'>
): void {
  try {
    const storageKey = getCapacitySnapshotKey(datasetId);
    pruneCapacitySnapshots(storageKey);
    const raw = localStorage.getItem(storageKey);
    const store: Record<string, CapacityWeekSnapshot> = raw ? JSON.parse(raw) : {};

    const existing = store[weekKey];
    if (existing && existing.import_fingerprint === snapshot.import_fingerprint) {
      return; // same import, skip
    }

    store[weekKey] = {
      ...snapshot,
      week_key: weekKey,
      dataset_id: datasetId,
      captured_at: new Date().toISOString(),
    };

    localStorage.setItem(storageKey, JSON.stringify(store));
  } catch (e) {
    console.warn('Failed to snapshot capacity week:', e);
  }
}

/**
 * Retrieve a capacity snapshot for a specific week.
 */
export function getCapacitySnapshot(
  datasetId: string,
  weekKey: string
): CapacityWeekSnapshot | null {
  try {
    const storageKey = getCapacitySnapshotKey(datasetId);
    const raw = localStorage.getItem(storageKey);
    if (!raw) return null;
    const store: Record<string, CapacityWeekSnapshot> = JSON.parse(raw);
    return store[weekKey] || null;
  } catch (e) {
    console.warn('Failed to load capacity snapshot:', e);
    return null;
  }
}

/**
 * Get the previous ISO week key relative to a given week key.
 */
export function getPreviousWeekKey(weekKey: string): string {
  const match = weekKey.match(/^(\d{4})-W(\d{2})$/);
  if (!match) return '';
  const year = parseInt(match[1], 10);
  const week = parseInt(match[2], 10);
  if (week > 1) {
    return `${year}-W${String(week - 1).padStart(2, '0')}`;
  }
  // Week 1 → go to last week of previous year
  // ISO 8601: last week is 52 or 53 — use Dec 28 of prev year (always in last ISO week)
  const dec28 = new Date(Date.UTC(year - 1, 11, 28));
  return getCurrentWeekKey(dec28);
}
