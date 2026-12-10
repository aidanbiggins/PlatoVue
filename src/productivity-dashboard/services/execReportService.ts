/**
 * Executive Report Service
 * Builds the ExecReportFactPack and generates export formats
 * See docs/plans/EXEC_REPORT_COMMAND_CENTER_BRIEF.md
 */

import {
  ExecBriefOutreach,
  ExecReportFactPack,
  ExportMetadata,
  BlockedSectionInfo,
  LimitedSectionInfo,
  SECTION_TITLES,
  BLOCKED_SECTION_COPY,
} from '../types/execReportTypes';
import {
  CommandCenterFactPack,
  SectionId,
  SectionGateResult,
  KPIRow,
  Verdict,
  AttentionItem,
  DeltaItem,
  ScopeMeta,
  STALE_ACTION_DAYS,
  isScoredKPI,
} from '../types/commandCenterTypes';
import { PENDING_ACTION_SUGGESTIONS } from '../config/hmRules';
import { ConfidenceLevel } from '../types/capabilityTypes';
import { CoverageMetrics } from '../types/resilientImportTypes';
import type { RebalanceDecision } from '../types/rebalanceDecisionTypes';
import type { ConfidenceSummary } from '../types/enrichmentTypes';
import { briefOutreachLine, type WeeklyOutreachFacts } from './weeklyOutreachLine';

// Map exec-brief scoreboard KPI IDs to the metric IDs tracked by the
// enrichment confidence scorer (services/enrichment/confidenceScorer.ts).
// KPIs not in this map don't get a per-row confidence annotation.
//
// Why pipeline_gap (Open Reqs) is NOT mapped:
//   The Command Center builds pipeline_gap as a count of open requisitions
//   — its reliability depends on req.closed_at, not on event or applied_at
//   completeness. Mapping it to pipeline_velocity (which tracks events and
//   applied_at) would put an asterisk on a fully-reliable req count when
//   events are sparse, sending leaders toward the wrong data-quality
//   concern. The scorer doesn't track req.closed_at completeness today,
//   so Open Reqs stays unannotated rather than mis-annotated.
const KPI_ID_TO_SCORER_METRIC: Record<string, string> = {
  median_ttf: 'ttf',
  accept_rate: 'offer_acceptance_rate',
  // offer_volume uses absolute-count scoring — LOW only when captured
  // offer count is <3. Avoids false LOWs from normal funnel attrition.
  offers: 'offer_volume',
};

// Exported so the in-app RichBriefPreview can apply the same annotation
// logic as the markdown export — one source of truth for which KPIs are
// LOW-confidence and when the asterisk / footnote should appear.
export function getKpiConfidence(
  kpiId: string,
  summary?: ConfidenceSummary | null
): 'high' | 'medium' | 'low' | undefined {
  if (!summary) return undefined;
  const scorerId = KPI_ID_TO_SCORER_METRIC[kpiId];
  if (!scorerId) return undefined;
  return summary.metrics.find(m => m.metricId === scorerId)?.confidence;
}

// ============================================
// FACT PACK BUILDER
// ============================================

export interface ExecReportBuilderContext {
  commandCenterPack: CommandCenterFactPack;
  sectionGates: SectionGateResult[];
  coverage: CoverageMetrics | null;
  orgName: string;
  orgId: string;
  /** Dashboard filter range the KPIs were computed over. */
  dateRange?: { startDate: Date; endDate: Date };
  /** Hires inside that range (overview.totalHires). */
  hiresInWindow?: number | null;
  /**
   * Last week's Juicebox outreach as the brief carries it (execBriefOutreachOf):
   * a line under What changed when present. The app keys the brief's rebuild
   * on this block alone, so a reply landing never rebuilds the brief.
   */
  outreach?: ExecBriefOutreach | null;
}

/**
 * The calendar day the user picked, as YYYY-MM-DD. The filter range holds
 * local days (Sep 30 runs to 23:59 local time); `toISOString` reads them in
 * UTC, which put the end of the range on Oct 1 west of Greenwich.
 */
function localDay(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/**
 * Build the ExecReportFactPack from CommandCenterFactPack
 * Adds export metadata and handles blocked/limited sections
 */
export function buildExecReportFactPack(
  ctx: ExecReportBuilderContext
): ExecReportFactPack {
  const { commandCenterPack, sectionGates, coverage, orgName, orgId } = ctx;

  // Data window: the dashboard's filter range when known (the KPIs are
  // computed over it); the coverage window only as a fallback.
  const now = new Date();
  const dataWindow = ctx.dateRange
    ? {
        start_date: localDay(ctx.dateRange.startDate),
        end_date: localDay(ctx.dateRange.endDate),
        days: Math.max(1, Math.round((ctx.dateRange.endDate.getTime() - ctx.dateRange.startDate.getTime()) / 86_400_000)),
      }
    : computeDataWindow(coverage, now);

  // Compute sample sizes over the cohort the pack was actually built from
  const sampleSizes = computeSampleSizes(coverage, commandCenterPack.meta.scope, ctx.hiresInWindow);

  // Compute blocked and limited sections
  const blockedSections = computeBlockedSections(sectionGates);
  const limitedSections = computeLimitedSections(sectionGates);

  // Build export metadata
  const exportMeta: ExportMetadata = {
    org_name: orgName || 'Your Organization',
    org_id: orgId || 'unknown',
    data_window: dataWindow,
    sample_sizes: sampleSizes,
    blocked_sections: blockedSections,
    limited_sections: limitedSections,
    generated_at: now.toISOString(),
    format_version: '1.0',
  };

  return {
    hires_in_window: ctx.hiresInWindow ?? null,
    ...commandCenterPack,
    ...(ctx.outreach ? { outreach: ctx.outreach } : {}),
    export_meta: exportMeta,
    // ai_narration is optional and added separately if BYOK is enabled
  };
}

/** What the brief's outreach numbers are not, for the reader and the narration alike. */
const EXEC_BRIEF_OUTREACH_NOTE = 'Juicebox counts of people put into outreach; not linked to hires, requisitions or candidates.';

/**
 * The brief's outreach block: last week's team totals and the line "What
 * changed" prints. Null unless the facts are 'ok' (connected and healthy,
 * last week synced and final, no role or Source filter on).
 */
export function execBriefOutreachOf(facts: WeeklyOutreachFacts | null | undefined): ExecBriefOutreach | null {
  const line = briefOutreachLine(facts);
  if (!facts || !line || facts.weekOf === null || facts.contacted === null) return null;
  const change = facts.changePct;
  return {
    week_of: facts.weekOf,
    put_into_outreach: facts.contacted,
    prior_weeks_compared: facts.priorWeeksCompared,
    prior_average: facts.priorAvgContacted,
    change_direction: change === null ? null : change > 0 ? 'up' : change < 0 ? 'down' : 'level',
    change_pct: change === null ? null : Math.abs(change),
    agents_no_one_approving: facts.agentAuto ?? 0,
    agents_no_one_approving_pct: facts.agentAutoPct,
    may_be_incomplete: facts.mayBeIncomplete,
    line,
    note: EXEC_BRIEF_OUTREACH_NOTE,
  };
}

/** The arrow the brief's outreach line carries: its change against the weeks before, or none. */
function outreachChangeArrow(outreach: ExecBriefOutreach): '▲' | '▼' | '—' {
  return outreach.change_direction === 'up' ? '▲' : outreach.change_direction === 'down' ? '▼' : '—';
}

/**
 * Compute data window — defaults to last 7 days (weekly brief).
 * Override via windowDays parameter for custom ranges.
 */
function computeDataWindow(
  coverage: CoverageMetrics | null,
  now: Date,
  windowDays: number = 7
): ExportMetadata['data_window'] {
  const endDate = (coverage?.computedAt) || now;
  const startDate = new Date(endDate);
  startDate.setDate(startDate.getDate() - windowDays);

  return {
    start_date: startDate.toISOString().split('T')[0],
    end_date: endDate.toISOString().split('T')[0],
    days: windowDays,
  };
}

/**
 * Sample sizes for the brief header.
 *
 * These describe THIS brief, not the org: coverage metrics are computed over
 * everything ever imported, so a brief filtered to one hiring manager used to
 * open with the whole company's req and all-time hire totals. Reqs and
 * candidates come from the cohort the pack was built over; hires come from the
 * date window the KPIs were computed over, falling back to the cohort's
 * all-time hires and finally to coverage.
 */
function computeSampleSizes(
  coverage: CoverageMetrics | null,
  scope: ScopeMeta | undefined,
  hiresInWindow: number | null | undefined
): ExportMetadata['sample_sizes'] {
  return {
    total_reqs: scope?.req_count ?? coverage?.counts.requisitions ?? 0,
    total_candidates: scope?.candidate_count ?? coverage?.counts.candidates ?? 0,
    total_hires: hiresInWindow ?? scope?.hire_count ?? coverage?.sampleSizes.hires ?? 0,
    total_offers: scope?.offer_count ?? coverage?.sampleSizes.offers ?? 0,
  };
}

/**
 * Compute blocked sections with repair instructions
 */
function computeBlockedSections(
  gates: SectionGateResult[]
): BlockedSectionInfo[] {
  return gates
    .filter((g) => g.status === 'BLOCKED')
    .map((g) => {
      const copy = BLOCKED_SECTION_COPY[g.sectionId];
      return {
        section_id: g.sectionId,
        reason: g.blockedReason || copy.reason,
        repair_cta: copy.repair,
      };
    });
}

/**
 * Compute limited sections with limitation messages
 */
function computeLimitedSections(
  gates: SectionGateResult[]
): LimitedSectionInfo[] {
  return gates
    .filter((g) => g.status === 'LIMITED')
    .map((g) => ({
      section_id: g.sectionId,
      limitation: g.limitedReason || 'Partial data available',
    }));
}

/**
 * Compute export confidence based on enabled sections and sample sizes
 */
export function computeExportConfidence(
  pack: ExecReportFactPack
): ConfidenceLevel {
  const blockedCount = pack.export_meta.blocked_sections.length;
  // 5 sections in exec brief (What-if excluded)
  const enabledSections = 5 - blockedCount;

  // HIGH: All sections enabled, good sample sizes
  if (
    enabledSections === 5 &&
    pack.export_meta.sample_sizes.total_hires >= 10 &&
    pack.export_meta.sample_sizes.total_reqs >= 5
  ) {
    return 'HIGH';
  }

  // MED: Most sections enabled, or limited sample sizes
  if (enabledSections >= 3) {
    return 'MED';
  }

  // LOW: Many blocked sections or very limited data
  return 'LOW';
}

/** Sections the pack could not compute, from either place they are recorded. */
function blockedSectionIds(pack: ExecReportFactPack): Set<SectionId> {
  const ids = new Set<SectionId>(pack.meta?.blocked_sections ?? []);
  for (const b of pack.export_meta?.blocked_sections ?? []) ids.add(b.section_id);
  return ids;
}

// ============================================
// SCOPE LINE
// ============================================

/**
 * "Scope: HM Tilda Pham · 90d" — the filters the brief was generated under.
 * Returns null when nothing was filtered and no window is known, so an
 * unfiltered brief does not carry an empty line.
 */
export function scopeLine(pack: ExecReportFactPack): string | null {
  const label = pack.meta?.scope?.label;
  return label ? `Scope: ${label}` : null;
}

/**
 * Re-writes the person names inside a scope label through the masking
 * function, so privacy mode does not leak a hiring manager's name in the
 * header of an exported brief.
 */
export function maskScopeMeta(
  scope: ScopeMeta | undefined,
  maskName: (value: string) => string
): ScopeMeta | undefined {
  if (!scope || scope.person_names.length === 0) return scope;
  let label = scope.label;
  for (const name of scope.person_names) {
    label = label.split(name).join(maskName(name));
  }
  return { ...scope, label, person_names: scope.person_names.map(maskName) };
}

// ============================================
// DETERMINISTIC EXECUTIVE SUMMARY
// ============================================

/**
 * Generate a deterministic executive summary based on fact pack data
 * This runs WITHOUT AI and provides a useful TL;DR
 */
export function generateDeterministicSummary(pack: ExecReportFactPack): {
  headline: string;
  summary: string;
  decision_asks: string[];
} {
  const on_track = pack.on_track ?? { kpis: [], verdict: null, verdict_reason: '' };
  const attention = pack.attention ?? { p0_count: 0, p1_count: 0, stale_count: 0, items: [] };
  const risk = pack.risk ?? { total_at_risk: 0, items: [] };
  const bottleneck = pack.bottleneck ?? { diagnosis: 'UNKNOWN', recommendation: '' };

  // Determine overall status
  const verdict = on_track.verdict;
  const p0Count = attention.p0_count;
  const hiresInWindow = pack.hires_in_window ?? null;
  const atRiskCount = risk.total_at_risk;

  // Build headline: Direction + cause (context hierarchy)
  let headline: string;
  const redKpis = on_track.kpis.filter(k => k.status === 'red' && k.target > 0);
  const hiresText = hiresInWindow != null ? `${hiresInWindow} hire${hiresInWindow === 1 ? '' : 's'} this period` : null;
  if (verdict === 'OFF_TRACK') {
    headline = p0Count > 0
      ? `Off track — ${p0Count} P0 issue${p0Count > 1 ? 's' : ''} blocking execution`
      : `Off track — ${redKpis.length} KPI${redKpis.length === 1 ? '' : 's'} off target (${redKpis.map(k => k.label).join(', ')})`;
  } else if (verdict === 'AT_RISK') {
    // A KPI with no value prints '—' in the scoreboard below, so naming it in
    // the headline as needing attention contradicts the table on the same page.
    const kpisAtRisk = on_track.kpis.filter(k => (k.status === 'red' || k.status === 'amber') && isScoredKPI(k));
    const kpiNames = kpisAtRisk.slice(0, 2).map(k => k.label).join(' and ');
    if (kpiNames) {
      headline = atRiskCount > 0 ? `${kpiNames} need attention — ${atRiskCount} reqs at risk` : `${kpiNames} need attention`;
    } else if (p0Count > 0) {
      // No KPI is off target, so the P0 queue is what put this at risk.
      headline = `${p0Count} P0 action${p0Count > 1 ? 's' : ''} blocking execution — KPIs are within benchmarks`;
    } else {
      // Nothing nameable: say so rather than opening with a blank subject.
      headline = atRiskCount > 0
        ? `At risk — ${atRiskCount} req${atRiskCount === 1 ? '' : 's'} flagged`
        : 'At risk — not enough data to name the KPI driving it';
    }
  } else if (verdict == null) {
    headline = 'Insufficient data to assess — too few offers and hires in this window';
  } else if (p0Count > 0) {
    // "On track" cannot open a brief that goes on to list blocking work:
    // the signal and the decision have to agree.
    headline = `${p0Count} P0 action${p0Count > 1 ? 's' : ''} blocking execution — KPIs are within benchmarks`;
  } else {
    headline = hiresText ? `Healthy — ${hiresText}, all KPIs on target` : 'Healthy — all KPIs on target';
  }

  // Build summary: each sentence is Signal, Explanation, or Decision
  const summaryParts: string[] = [];

  // SIGNAL: KPI status vs target. Names the KPIs scored, so "2 of 2" under a
  // scoreboard of six rows is not read as six graded tiles.
  const scoredKpis = on_track.kpis.filter(isScoredKPI);
  const greenKpis = scoredKpis.filter(k => k.status === 'green');
  const totalKpis = scoredKpis.length;
  if (totalKpis > 0) {
    const names = scoredKpis.map(k => k.label).join(', ');
    summaryParts.push(`${greenKpis.length} of ${totalKpis} scored KPIs are on target (${names}).`);
  }

  // SIGNAL + EXPLANATION: Top concern with priority label and owner role
  if (p0Count > 0) {
    const topAction = attention.items[0];
    if (topAction) {
      // Name the req and the owner — a top priority a reader can't tie back to
      // a job and a person is not actionable.
      const ownerRole = topAction.owner_type === 'HIRING_MANAGER' ? 'HM' : 'Recruiter';
      const reqLabel = attentionReqLabel(topAction);
      const on = reqLabel ? ` on ${reqLabel}` : '';
      summaryParts.push(
        `Top priority: ${topAction.title}${on} — ${topAction.owner_name} (${ownerRole}), ${attentionCandidateText(topAction)}, ${formatDueText(topAction.due_in_days).toLowerCase()}.`
      );
    }
  } else if (atRiskCount > 0) {
    const topRisk = risk.items[0];
    if (topRisk) {
      summaryParts.push(`Top risk: ${topRisk.req_title} — ${topRisk.failure_mode_label}, ${daysOpenText(topRisk.days_open)}.`);
    }
  }

  // EXPLANATION: Bottleneck root cause. Only when the binding-constraint
  // section actually resolved one — a blocked section carries the default
  // 'HEALTHY' diagnosis and no evidence, and asserting a constraint the
  // brief itself says it cannot compute is not an explanation.
  const bottleneckResolved =
    !blockedSectionIds(pack).has('cc_bottleneck') && (bottleneck.evidence?.length ?? 0) > 0;
  if (bottleneckResolved && bottleneck.diagnosis === 'CAPACITY_BOUND') {
    summaryParts.push('Team capacity is the constraint — consider rebalancing.');
  } else if (bottleneckResolved && bottleneck.diagnosis === 'PIPELINE_BOUND') {
    summaryParts.push('Pipeline is the constraint — need more sourcing.');
  }

  const summary = summaryParts.join(' ');

  // Build decision asks: each answers "why now?"
  const asks: string[] = [];

  // DECISION: Blocking actions need immediate follow-up
  if (p0Count > 0 && attention.items.length > 0) {
    // Only items that are actually past due, described as what they are.
    const hmOverdue = attention.items.filter(a => a.owner_type === 'HIRING_MANAGER' && a.due_in_days < 0);
    if (hmOverdue.length > 0) {
      asks.push(`${hmOverdue.length} hiring manager action${hmOverdue.length > 1 ? 's' : ''} overdue — escalate this week?`);
    }
  }

  // DECISION: Risk triage with urgency
  if (atRiskCount > 2) {
    asks.push(`${atRiskCount} reqs at risk — triage before end of week?`);
  }

  // DECISION: Capacity constraint — same gate as the explanation above.
  if (bottleneckResolved && bottleneck.diagnosis === 'CAPACITY_BOUND') {
    asks.push('Capacity-bound — pause new reqs or rebalance workload?');
  }

  // Fallback: still frame as a decision
  if (asks.length === 0) {
    asks.push('No blocking issues — confirm priorities hold for next week?');
  }

  return { headline, summary, decision_asks: asks.slice(0, 3) };
}

// ============================================
// ACTION DEDUP + CAP
// ============================================

const MAX_ACTIONS = 5;

/**
 * Build a deterministic dedupe key for an attention item.
 * Rows are already grouped by (action_type, req_id, owner) upstream; the owner
 * name stays in the key so two managers on the same req keep their own rows.
 */
function actionDedupeKey(item: AttentionItem): string {
  return [
    item.action_type,
    item.req_id || '',
    item.owner_name,
  ].join('|');
}

// ============================================
// ATTENTION ROW GRAMMAR
// ============================================

/**
 * Company-facing label for the req behind a row: the ATS req number when the
 * source carried one, else the title. Null when neither is known — the row
 * then prints without a req rather than inventing one.
 */
export function attentionReqLabel(item: AttentionItem): string | null {
  return item.req_number || item.req_title || null;
}

/** "3 candidates" / "1 candidate". Candidate names never appear in the brief. */
export function attentionCandidateText(item: AttentionItem): string {
  const n = item.candidate_count;
  return `${n} candidate${n === 1 ? '' : 's'}`;
}

// The per-candidate suggestion the HM queue attaches to every pending action.
// Once rows are grouped it repeats the title back at the reader, so it is
// dropped; anything more specific still prints.
const GENERIC_ACTION_STEPS = new Set(
  Object.values(PENDING_ACTION_SUGGESTIONS).map(s => s.trim().toLowerCase())
);

/** Recommended action, or '' when it is the generic per-candidate default. */
export function attentionGuidance(item: AttentionItem): string {
  const step = (item.recommended_action || '').trim();
  if (!step || GENERIC_ACTION_STEPS.has(step.toLowerCase())) return '';
  return step;
}

/** Badge text for an action past the stale rule (isStaleAction: due_in_days <= -STALE_ACTION_DAYS, days past due). */
export const STALE_ATTENTION_LABEL = `stale · ${STALE_ACTION_DAYS}+ days overdue`;

/**
 * One sentence closing the Actions Needed list when stale rows exist.
 * Returns null when nothing is stale.
 */
export function staleAttentionNote(staleCount: number): string | null {
  if (staleCount <= 0) return null;
  return staleCount === 1
    ? `1 more pending action sits on a candidate idle ${STALE_ACTION_DAYS}+ days; review it in Data Health → Ghost candidates.`
    : `${staleCount} more pending actions sit on candidates idle ${STALE_ACTION_DAYS}+ days; review them in Data Health → Ghost candidates.`;
}

/**
 * Deduplicate and cap attention items
 */
export function dedupeAndCapActions(items: AttentionItem[], max: number = MAX_ACTIONS): {
  items: AttentionItem[];
  overflow: number;
} {
  const seen = new Set<string>();
  const deduped: AttentionItem[] = [];
  for (const item of items) {
    const key = actionDedupeKey(item);
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(item);
    }
  }
  const overflow = Math.max(0, deduped.length - max);
  return { items: deduped.slice(0, max), overflow };
}

// ============================================
// CHANGE SELECTION
// ============================================

/**
 * Select top N changes ranked by absolute delta magnitude.
 * Prefers material changes; only includes non-material if fewer than max qualify.
 */
export function selectTopChanges(deltas: DeltaItem[], max: number): DeltaItem[] {
  // Prefer material changes
  const material = deltas.filter(d => d.material && d.magnitude);
  const nonMaterial = deltas.filter(d => !d.material && d.magnitude);

  // Rank by absolute numeric magnitude extracted from the string
  const rank = (d: DeltaItem) => {
    const m = d.magnitude.match(/[\d.]+/);
    return m ? parseFloat(m[0]) : 0;
  };

  const sorted = [...material].sort((a, b) => rank(b) - rank(a));

  // Fill up to max with non-material if needed
  if (sorted.length < max) {
    const extra = [...nonMaterial].sort((a, b) => rank(b) - rank(a));
    sorted.push(...extra.slice(0, max - sorted.length));
  }

  return sorted.slice(0, max);
}

// ============================================
// MARKDOWN EXPORT
// ============================================

/**
 * Generate full markdown export of the executive brief (v2 structure).
 *
 * Section order:
 * 1) Data Trust — blocked sections + repair steps
 * 2) Top line — 2 deterministic bullets
 * 3) Scoreboard — KPI table with n
 * 4) What changed — up to 3 ranked bullets
 * 5) Risks — up to 5
 * 6) Actions needed — up to 5, deduped
 * 7) AI overlay — only when validated
 */
export function generateExecBriefMarkdown(
  pack: ExecReportFactPack,
  capacitySummary?: CapacityBriefSummary | null,
  confidenceSummary?: ConfidenceSummary | null,
): string {
  const lines: string[] = [];
  const blockedSet = new Set(pack.export_meta.blocked_sections.map((b) => b.section_id));
  const lowConfidenceKpiIds = new Set<string>();

  // ── Header ──────────────────────────────────
  lines.push(`# Weekly TA Brief — ${pack.export_meta.org_name}`);
  lines.push(`**Week ending:** ${pack.export_meta.data_window.end_date}`);
  lines.push(`**Window:** Last ${pack.export_meta.data_window.days} days | **Confidence:** ${pack.meta.confidence}`);
  // What this brief covers. Filtered briefs otherwise read as company-wide.
  const scope = scopeLine(pack);
  if (scope) lines.push(`**${scope}**`);
  lines.push(
    `**Cohort:** ${pack.export_meta.sample_sizes.total_reqs} reqs in scope | ${pack.export_meta.sample_sizes.total_hires} hires in window`
  );
  lines.push('');

  // ── 1. Data Trust ───────────────────────────
  if (pack.export_meta.blocked_sections.length > 0) {
    lines.push('### Data Trust');
    for (const blocked of pack.export_meta.blocked_sections) {
      lines.push(`- ${SECTION_TITLES[blocked.section_id]}: Unavailable — ${blocked.reason}. ${blocked.repair_cta}`);
    }
    lines.push('');
  }

  // ── 2. Top Line ─────────────────────────────
  lines.push('### Top Line');
  const { headline, summary } = generateDeterministicSummary(pack);
  lines.push(`- ${headline}`);
  if (summary) {
    lines.push(`- ${summary}`);
  }
  lines.push('');

  // ── 3. Scoreboard ───────────────────────────
  lines.push('### Scoreboard');
  if (blockedSet.has('cc_on_track')) {
    lines.push(renderBlockedSection('cc_on_track', pack));
  } else {
    lines.push('| KPI | Value | Target* | n | Status |');
    lines.push('|-----|-------|---------|---|--------|');
    for (const kpi of pack.on_track.kpis) {
      // No value or no benchmark → no status. A row with nothing to compare
      // against cannot be a ✓ or a ✗.
      const statusIcon = !isScoredKPI(kpi) ? '—'
        : kpi.status === 'green' ? '✓'
        : kpi.status === 'amber' ? '⚠'
        : '✗';
      const valueStr = kpi.value !== null ? formatKPIValue(kpi) : '—';
      const targetStr = kpi.target > 0 ? formatValue(kpi.target, kpi.unit) : '—';
      const nStr = kpi.n != null ? String(kpi.n) : '—';
      const kpiConfidence = getKpiConfidence(kpi.id, confidenceSummary);
      // Annotate LOW-confidence rows with a caveat marker; collect IDs for a
      // footnote below the table so the reader isn't left guessing what the
      // asterisk means.
      const labelWithCaveat = kpiConfidence === 'low'
        ? `${kpi.label} \\*`
        : kpi.label;
      if (kpiConfidence === 'low') lowConfidenceKpiIds.add(kpi.id);
      lines.push(`| ${labelWithCaveat} | ${valueStr} | ${targetStr} | ${nStr} | ${statusIcon} |`);
    }
    // The table header always carries the Target* marker, so its footnote has
    // to be emitted every time the scoreboard renders — not only when some KPI
    // happens to be low confidence.
    lines.push('');
    lines.push(`_*${targetsFootnote(pack)}_`);
    if (lowConfidenceKpiIds.size > 0) {
      lines.push(`_\\* Low confidence — the underlying fields are <50% complete in the source data. See Data Trust above._`);
    }

    if (pack.on_track.verdict) {
      lines.push('');
      const verdictIcon = pack.on_track.verdict === 'ON_TRACK' ? '✓' :
                          pack.on_track.verdict === 'AT_RISK' ? '⚠' : '✗';
      lines.push(`${verdictIcon} **Verdict: ${formatVerdict(pack.on_track.verdict)}**`);
      // Fix contradiction: verdict says "At Risk" but no reqs at risk
      if (pack.on_track.verdict === 'AT_RISK' && pack.risk.total_at_risk === 0) {
        lines.push('No reqs flagged. Risk is driven by KPI thresholds.');
      } else {
        if (pack.on_track.verdict_reason) lines.push(pack.on_track.verdict_reason);
      }
    }
  }
  lines.push('');

  // ── 4. What Changed ─────────────────────────
  lines.push('### What Changed');
  // With the outreach line below it, "no changes" would read as covering
  // outreach too: the empty state names the pipeline.
  const noChanges = pack.outreach ? '_No material pipeline changes this week._' : '_No material changes this week._';
  if (blockedSet.has('cc_changes')) {
    lines.push(renderBlockedSection('cc_changes', pack));
  } else if (!pack.changes.available || pack.changes.deltas.length === 0) {
    lines.push(noChanges);
  } else {
    const selected = selectTopChanges(pack.changes.deltas, 3);
    if (selected.length === 0) {
      lines.push(noChanges);
    } else {
      for (const delta of selected) {
        const arrow = delta.direction === 'up' ? '▲' : delta.direction === 'down' ? '▼' : '—';
        const magnitude = delta.magnitude ? ` ${delta.magnitude}` : '';
        const tag = delta.material ? '' : ' _(minor)_';
        lines.push(`- ${arrow} **${delta.label}**${magnitude}${tag}`);
      }
    }
  }
  // Juicebox outreach is not an ATS date, so it stands even when the
  // week-over-week deltas cannot be computed.
  if (pack.outreach) {
    lines.push(`- ${outreachChangeArrow(pack.outreach)} ${pack.outreach.line}`);
  }
  lines.push('');

  // ── 5. Risks ────────────────────────────────
  lines.push('### Risks');
  if (blockedSet.has('cc_risk')) {
    lines.push(renderBlockedSection('cc_risk', pack));
  } else if (pack.risk.items.length === 0) {
    lines.push('No high-risk requisitions identified.');
  } else {
    for (const item of pack.risk.items.slice(0, 5)) {
      const priority = item.severity === 'critical' ? 'P0' : item.severity === 'high' ? 'P1' : 'P2';
      const timeframe = riskTimeframe(item.severity);
      lines.push(`- [${priority}] **${item.req_title}** — ${item.failure_mode_label}, ${daysOpenText(item.days_open)} (${timeframe}). ${item.so_what}.${item.next_move ? ` Next: ${item.next_move}` : ''}`);
    }
    if (pack.risk.items.length > 5) {
      lines.push(`- _+${pack.risk.items.length - 5} more in app_`);
    }
  }
  lines.push('');

  // ── 6. Actions Needed ───────────────────────
  lines.push('### Actions Needed');
  if (blockedSet.has('cc_attention')) {
    lines.push(renderBlockedSection('cc_attention', pack));
  } else if (pack.attention.items.length === 0) {
    lines.push('No blocking actions this week.');
  } else {
    const { items: dedupedActions, overflow } = dedupeAndCapActions(pack.attention.items);
    for (const item of dedupedActions) {
      const dueText = formatDueText(item.due_in_days);
      const ownerRole = item.owner_type === 'HIRING_MANAGER' ? 'HM' : 'Recruiter';
      const reqLabel = attentionReqLabel(item);
      // Row grammar: title · req · owner · candidates, then the due text, so
      // every row ties back to a job and a person.
      const context = [
        reqLabel,
        `${item.owner_name} (${ownerRole})`,
        attentionCandidateText(item),
      ].filter(Boolean).join(' · ');
      const guidance = attentionGuidance(item);
      const staleTag = item.stale ? ` — _${STALE_ATTENTION_LABEL}_` : '';
      lines.push(`- [${item.priority}] **${item.title}** — ${context} · ${dueText}${staleTag}.${guidance ? ` ${guidance}` : ''}`);
    }
    if (overflow > 0) {
      lines.push(`- _+${overflow} more in app_`);
    }
    const staleNote = staleAttentionNote(pack.attention.stale_count);
    if (staleNote) {
      lines.push('');
      lines.push(`_${staleNote}_`);
    }
  }
  lines.push('');

  // ── 6b. Capacity Planning ────────────────────
  if (capacitySummary?.hasData) {
    lines.push('### Capacity Planning');
    lines.push(`- **Week:** ${capacitySummary.weekKey}`);
    lines.push(`- **Decided:** ${capacitySummary.decidedPct}% (${capacitySummary.decidedCount}/${capacitySummary.totalDecisions})`);
    lines.push(`- **Accepted:** ${capacitySummary.acceptedPct}% (${capacitySummary.acceptedCount}/${capacitySummary.totalDecisions})`);
    lines.push(`- **Projected relief:** ${capacitySummary.projectedReliefHrs} hrs/week`);
    if (capacitySummary.overdueFollowThrough > 0) {
      lines.push(`- **Overdue follow-through:** ${capacitySummary.overdueFollowThrough}`);
    }
    if (capacitySummary.topAccepted.length > 0) {
      lines.push('');
      lines.push('Top accepted moves:');
      for (const move of capacitySummary.topAccepted) {
        lines.push(`1. ${move.reqTitle}: ${move.fromName} → ${move.toName}`);
      }
    }
    lines.push('');
  }

  // ── 7. AI Overlay (only when valid) ─────────
  if (pack.ai_narration?.validated) {
    lines.push('### AI Insights');
    if (pack.ai_narration.headline) {
      lines.push(`**${pack.ai_narration.headline}**`);
    }
    if (pack.ai_narration.executive_summary) {
      lines.push(pack.ai_narration.executive_summary);
    }
    if (pack.ai_narration.key_asks && pack.ai_narration.key_asks.length > 0) {
      lines.push('');
      lines.push('**Decisions:**');
      for (const ask of pack.ai_narration.key_asks.slice(0, 3)) {
        lines.push(`- ${ask}`);
      }
    }
    if (pack.ai_narration.caveats && pack.ai_narration.caveats.length > 0) {
      lines.push('');
      lines.push(`_${pack.ai_narration.caveats.join(' ')}_`);
    }
    lines.push('');
  }

  // ── Footer ──────────────────────────────────
  lines.push('---');
  lines.push(
    `_Generated by PlatoVue | ${formatDate(pack.export_meta.generated_at)} | Confidence: ${pack.meta.confidence}_`
  );

  return lines.join('\n');
}

/**
 * Render a blocked section message
 */
function renderBlockedSection(sectionId: SectionId, pack: ExecReportFactPack): string {
  const blocked = pack.export_meta.blocked_sections.find((b) => b.section_id === sectionId);
  if (blocked) {
    return `_${BLOCKED_SECTION_COPY[sectionId].title} — ${blocked.reason}. ${blocked.repair_cta}_`;
  }
  return '_Unavailable — Import more data to enable._';
}

// ============================================
// CLIPBOARD EXPORT
// ============================================

/**
 * Generate plain-text clipboard summary
 */
export function generateExecBriefClipboard(pack: ExecReportFactPack): string {
  const lines: string[] = [];
  const { headline, decision_asks } = generateDeterministicSummary(pack);

  lines.push(`TA Brief — ${pack.export_meta.org_name}`);
  lines.push(`${formatDate(pack.export_meta.generated_at)}`);
  const scope = scopeLine(pack);
  if (scope) lines.push(scope);
  lines.push(
    `${pack.export_meta.sample_sizes.total_reqs} reqs in scope · ${pack.export_meta.sample_sizes.total_hires} hires in window`
  );
  lines.push('');

  // Headline
  lines.push(headline);
  lines.push('');

  // Verdict
  if (pack.on_track.verdict) {
    lines.push(`Status: ${formatVerdict(pack.on_track.verdict)}`);
  }
  lines.push('');

  // Top KPIs with vs-target context
  const computableKPIs = pack.on_track.kpis.filter((k) => k.value !== null);
  if (computableKPIs.length > 0) {
    lines.push('KPIs:');
    for (const kpi of computableKPIs.slice(0, 4)) {
      const icon = !isScoredKPI(kpi) ? '—'
        : kpi.status === 'green' ? '✓'
        : kpi.status === 'amber' ? '⚠'
        : '✗';
      const vsTarget = kpi.target > 0 && kpi.status !== 'green'
        ? ` (target: ${formatValue(kpi.target, kpi.unit)})`
        : '';
      lines.push(`  ${icon} ${kpi.label}: ${formatKPIValue(kpi)}${vsTarget}`);
    }
    lines.push('');
  }

  // Top action with urgency
  if (pack.attention.items.length > 0) {
    const top = pack.attention.items[0];
    const ownerRole = top.owner_type === 'HIRING_MANAGER' ? 'HM' : 'Recruiter';
    const dueText = formatDueText(top.due_in_days);
    const reqLabel = attentionReqLabel(top);
    const context = [
      reqLabel,
      `${top.owner_name} (${ownerRole})`,
      attentionCandidateText(top),
    ].filter(Boolean).join(' · ');
    lines.push(`Top action [${top.priority}]: ${top.title} — ${context} · ${dueText}${top.stale ? ` — ${STALE_ATTENTION_LABEL}` : ''}`);
    const guidance = attentionGuidance(top);
    if (guidance) lines.push(`  → ${guidance}`);
    const staleNote = staleAttentionNote(pack.attention.stale_count);
    if (staleNote) lines.push(`  ${staleNote}`);
    lines.push('');
  }

  // Top risk with priority and timeframe
  if (pack.risk.items.length > 0) {
    const topRisk = pack.risk.items[0];
    const priority = topRisk.severity === 'critical' ? 'P0' : topRisk.severity === 'high' ? 'P1' : 'P2';
    const timeframe = riskTimeframe(topRisk.severity);
    lines.push(`Top risk [${priority}]: ${topRisk.req_title} — ${topRisk.failure_mode_label}, ${daysOpenText(topRisk.days_open)} (${timeframe})`);
    lines.push(`  ${topRisk.so_what}`);
    if (topRisk.next_move) lines.push(`  → ${topRisk.next_move}`);
    lines.push('');
  }

  // Decision asks
  if (decision_asks.length > 0) {
    lines.push('Questions:');
    for (const ask of decision_asks) {
      lines.push(`  • ${ask}`);
    }
  }

  return lines.join('\n');
}

// ============================================
// HELPER FUNCTIONS
// ============================================

/**
 * Format ISO date string for display
 */
function formatDate(isoString: string): string {
  const date = new Date(isoString);
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}

/**
 * Format a value with proper spacing
 */
function formatValue(value: number, unit: string): string {
  // Add space between number and unit for readability
  const unitDisplay = unit.startsWith('%') ? unit : ` ${unit}`;
  return `${value}${unitDisplay}`;
}

/**
 * Format a KPI value with fraction for rate KPIs
 */
export function formatKPIValue(kpi: KPIRow): string {
  if (kpi.value === null) return '—';
  const base = formatValue(kpi.value, kpi.unit);
  // Show fraction for rate KPIs that have numerator/denominator. The accept
  // rate's denominator is decided offers (accepted + declined), not offers
  // extended, and the fraction says so: "100% (69/69 decided)".
  if (kpi.numerator != null && kpi.denominator != null) {
    const of = kpi.id === 'accept_rate' ? ' decided' : '';
    return `${base} (${kpi.numerator}/${kpi.denominator}${of})`;
  }
  return base;
}

/**
 * The scoreboard's Target* footnote, for the preview and every export. Time
 * to fill is graded against this org's configured target (the brief reads it
 * off the TTF row); only the accept-rate target is a PlatoVue default.
 */
export function targetsFootnote(pack: Pick<ExecReportFactPack, 'on_track'>): string {
  const ttf = pack.on_track.kpis.find(k => k.id === 'median_ttf');
  const accept = pack.on_track.kpis.find(k => k.id === 'accept_rate');
  const parts: string[] = [];
  if (ttf && ttf.target > 0) parts.push(`Time to fill is graded against this org's configured target (${ttf.target} days).`);
  if (accept && accept.target > 0) parts.push(`The ${accept.target}% accept-rate target is a PlatoVue default, not this org's goal.`);
  if (parts.length === 0) parts.push('Time to fill is graded against this org\'s configured target; the accept-rate target is a PlatoVue default, not this org\'s goal.');
  return parts.join(' ');
}

/** Time to impact from severity, never from how long the req has been open. */
/** "42d open", or "open date unknown" when the req has no opened date. */
export function daysOpenText(days: number | null): string {
  return days === null ? 'open date unknown' : `${days}d open`;
}

function riskTimeframe(severity: 'critical' | 'high' | 'medium' | string): string {
  return severity === 'critical' ? 'Immediate' : severity === 'high' ? 'Near' : 'Strategic';
}

/**
 * Format due text — avoids "0d overdue"
 */
export function formatDueText(dueInDays: number): string {
  if (dueInDays < 0) return `Overdue by ${Math.abs(dueInDays)}d`;
  if (dueInDays === 0) return 'Due today';
  return `Due in ${dueInDays}d`;
}

/**
 * Format verdict for display
 */
function formatVerdict(verdict: Verdict | null): string {
  if (!verdict) return 'Unknown';
  switch (verdict) {
    case 'ON_TRACK': return 'On Track';
    case 'AT_RISK': return 'At Risk';
    case 'OFF_TRACK': return 'Off Track';
    default: return String(verdict).replace('_', ' ');
  }
}

// ============================================
// CAPACITY BRIEF SUMMARY
// ============================================

export interface CapacityBriefSummary {
  weekKey: string;
  totalDecisions: number;
  decidedCount: number;
  decidedPct: number;
  acceptedCount: number;
  acceptedPct: number;
  projectedReliefHrs: number;
  overdueFollowThrough: number;
  topAccepted: Array<{
    reqTitle: string;
    fromName: string;
    toName: string;
  }>;
  hasData: boolean;
}

/**
 * Build a capacity planning summary for the executive brief.
 * Pure function — reads only from the decisions array.
 */
export function buildCapacitySummary(
  decisions: RebalanceDecision[],
  weekKey: string
): CapacityBriefSummary {
  if (decisions.length === 0) {
    return {
      weekKey,
      totalDecisions: 0,
      decidedCount: 0,
      decidedPct: 0,
      acceptedCount: 0,
      acceptedPct: 0,
      projectedReliefHrs: 0,
      overdueFollowThrough: 0,
      topAccepted: [],
      hasData: false,
    };
  }

  const total = decisions.length;
  const decided = decisions.filter(d => d.status !== 'PENDING');
  const accepted = decisions.filter(d => d.status === 'ACCEPTED');
  const overdue = accepted.filter(d => d.follow_through_status === 'open');
  const reliefHrs = accepted.reduce((sum, d) => sum + (d.recommendation.demandImpact ?? 0), 0);

  const topAccepted = accepted
    .sort((a, b) => (a.recommendation.rank ?? 999) - (b.recommendation.rank ?? 999))
    .slice(0, 3)
    .map(d => ({
      reqTitle: d.recommendation.reqTitle,
      fromName: d.recommendation.fromRecruiterName,
      toName: d.recommendation.toRecruiterName,
    }));

  return {
    weekKey,
    totalDecisions: total,
    decidedCount: decided.length,
    decidedPct: total > 0 ? Math.round((decided.length / total) * 100) : 0,
    acceptedCount: accepted.length,
    acceptedPct: total > 0 ? Math.round((accepted.length / total) * 100) : 0,
    projectedReliefHrs: Math.round(reliefHrs),
    overdueFollowThrough: overdue.length,
    topAccepted,
    hasData: true,
  };
}

// ============================================
// VALID CITATION KEYS FOR AI
// ============================================

/**
 * Generate list of valid citation keys from fact pack
 */
export function getValidCitationKeys(pack: ExecReportFactPack): string[] {
  const keys: string[] = [
    'meta.confidence',
    'meta.computed_at',
    'export_meta.data_window',
    'export_meta.sample_sizes',
  ];

  // Attention section
  keys.push('attention.p0_count', 'attention.p1_count', 'attention.stale_count');
  pack.attention.items.forEach((_, i) => {
    keys.push(`attention.items[${i}]`);
  });

  // On Track section
  pack.on_track.kpis.forEach((kpi) => {
    keys.push(`on_track.kpis.${kpi.id}`);
  });
  keys.push('on_track.verdict', 'on_track.verdict_reason');

  // Risk section
  keys.push('risk.total_at_risk', 'risk.by_failure_mode');
  pack.risk.items.forEach((_, i) => {
    keys.push(`risk.items[${i}]`);
  });

  // Changes section
  pack.changes.deltas.forEach((_, i) => {
    keys.push(`changes.deltas[${i}]`);
  });

  // What-if section
  pack.whatif.scenario_previews.forEach((_, i) => {
    keys.push(`whatif.scenario_previews[${i}]`);
  });

  // Bottleneck section
  keys.push('bottleneck.diagnosis', 'bottleneck.recommendation');
  pack.bottleneck.evidence.forEach((_, i) => {
    keys.push(`bottleneck.evidence[${i}]`);
  });

  // Outreach (Juicebox), only when the brief carries its line
  if (pack.outreach) {
    keys.push('outreach.put_into_outreach', 'outreach.prior_average', 'outreach.change_pct', 'outreach.agents_no_one_approving_pct');
  }

  return keys;
}
